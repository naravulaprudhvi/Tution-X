const crypto = require("node:crypto");
const config = require("../config");
const {
  AppError,
  authenticateRequest,
  hashIdentifier,
  isPlainObject,
  parseClassId,
  parseDateStr,
  requireActiveTeacher,
  sendUserNotifications,
  writeAuditLog
} = require("../common");
const {getSupabaseAdmin} = require("../supabaseAdmin");

const getIstDateStr = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);

const makeReceiptNumber = (feeId, dateStr, paymentId = "") => {
  const paySuffix = paymentId
    ? `-${String(paymentId).replace(/[^A-Za-z0-9]/g, "").slice(-4).toUpperCase()}`
    : "";
  return `TX-${dateStr.replace(/-/g, "")}-${feeId.slice(0, 6).toUpperCase()}${paySuffix}`;
};

const timingSafeHexEqual = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a.trim().toLowerCase(), "utf8");
  const bufB = Buffer.from(b.trim().toLowerCase(), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

async function authenticateFeePayer(req, fee) {
  const ctx = await authenticateRequest(req, ["student", "parent"]);
  if (ctx.profile.role === "student") {
    if (fee.student_uid !== ctx.uid) {
      throw new AppError(403, "permission-denied", "You can only access your own fee records.");
    }
    return ctx;
  }

  // Linked parent authorization via server-side parent_children relation
  const {data: link} = await ctx.supabase
    .from("parent_children")
    .select("student_id")
    .eq("parent_id", ctx.uid)
    .eq("student_id", fee.student_uid)
    .maybeSingle();

  if (!link) {
    throw new AppError(403, "permission-denied", "You are not linked as an authorized parent for this student.");
  }
  return ctx;
}

async function getAuthoritativeBalance(supabase, fee) {
  const totalPaise = Number(fee.amount_paise || 0);
  const {data: payments} = await supabase
    .from("fee_payments")
    .select("id, amount_paise, refunded_paise, status")
    .eq("fee_id", fee.id)
    .in("status", ["captured", "recorded"]);

  let sumNetPaid = 0;
  for (const p of payments || []) {
    const net = Math.max(0, Number(p.amount_paise || 0) - Number(p.refunded_paise || 0));
    sumNetPaid += net;
  }

  const recordPaid = Number(fee.paid_paise || 0);
  const paidPaise = Math.min(totalPaise, Math.max(recordPaid, sumNetPaid));
  const outstandingPaise = fee.status === "paid" || fee.status === "refunded" ? 0 : Math.max(0, totalPaise - paidPaise);

  return {totalPaise, paidPaise, outstandingPaise};
}

function validateRequestedPaymentPaise(rawAmountPaise, outstandingPaise) {
  if (outstandingPaise <= 0) {
    throw new AppError(409, "already-exists", "This fee has already been paid in full.");
  }
  if (outstandingPaise < 100) {
    throw new AppError(400, "failed-precondition", "Fee amount must be at least Rs 1 (100 paise) for online payment.");
  }
  if (rawAmountPaise === undefined || rawAmountPaise === null || rawAmountPaise === "") {
    return outstandingPaise;
  }
  const num = Number(rawAmountPaise);
  if (!Number.isInteger(num) || num < 100) {
    throw new AppError(400, "invalid-argument", "Payment amount must be a whole number of at least Rs 1 (100 paise).");
  }
  if (num > outstandingPaise) {
    throw new AppError(
      400,
      "invalid-argument",
      `Payment amount cannot exceed the remaining balance of Rs ${(outstandingPaise / 100).toLocaleString("en-IN")}.`
    );
  }
  return num;
}

async function markFeePaidFromRazorpay({
  feeId,
  razorpayOrderId,
  razorpayPaymentId,
  source,
  actorUid,
  expectedAmountPaise = null,
  expectedCurrency = null
}) {
  const supabase = getSupabaseAdmin();
  const todayStr = getIstDateStr();

  if (expectedCurrency && String(expectedCurrency).toUpperCase() !== "INR") {
    throw new AppError(400, "failed-precondition", "Unsupported payment currency.");
  }

  let payAmountPaise = expectedAmountPaise !== null ? Number(expectedAmountPaise) : null;
  if (payAmountPaise === null) {
    const {data: fee} = await supabase.from("fee_records").select("*").eq("id", feeId).maybeSingle();
    if (!fee) throw new AppError(404, "not-found", "Fee record not found.");
    const bal = await getAuthoritativeBalance(supabase, fee);
    payAmountPaise = bal.outstandingPaise;
  }

  if (!Number.isInteger(payAmountPaise) || payAmountPaise < 100) {
    throw new AppError(400, "failed-precondition", "Invalid captured payment amount.");
  }

  const receiptNumber = makeReceiptNumber(feeId, todayStr, razorpayPaymentId);
  const nowIso = new Date().toISOString();

  const {data: rpcData, error: rpcErr} = await supabase.rpc("settle_fee_payment", {
    p_fee_id: feeId,
    p_payment_id: razorpayPaymentId,
    p_amount_paise: payAmountPaise,
    p_method: "razorpay",
    p_status: "captured",
    p_receipt_number: receiptNumber,
    p_paid_date: todayStr,
    p_paid_at: nowIso,
    p_razorpay_order_id: razorpayOrderId,
    p_razorpay_payment_id: razorpayPaymentId,
    p_reference: null,
    p_source: source,
    p_recorded_by: null,
    p_currency: expectedCurrency || "INR"
  });

  if (rpcErr) {
    throw new AppError(
      500,
      "internal",
      rpcErr.code === "42883"
        ? "Database migration 005_atomic_payment_rpc.sql must be applied before settling payments."
        : "Could not save verified payment record."
    );
  }
  if (!rpcData || !rpcData.ok) {
    throw new AppError(
      Number(rpcData?.http_status || 409),
      rpcData?.code || "failed-precondition",
      rpcData?.error || "Could not settle fee payment."
    );
  }

  if (!rpcData.already_paid) {
    await writeAuditLog("paymentVerified", actorUid || source, rpcData.student_uid, {
      feeId,
      paymentId: razorpayPaymentId,
      amountPaise: rpcData.amount_paise,
      newPaidPaise: rpcData.paid_paise,
      remainingPaise: rpcData.remaining_paise,
      nextStatus: rpcData.fee_status,
      source
    });

    if (rpcData.student_uid) {
      const paidRs = Math.round(rpcData.amount_paise / 100).toLocaleString("en-IN");
      const remRs = Math.round(rpcData.remaining_paise / 100).toLocaleString("en-IN");
      await sendUserNotifications({
        uids: [rpcData.student_uid],
        type: "payment_success",
        title:
          rpcData.remaining_paise === 0
            ? `Fee paid in full: ${rpcData.title}`
            : `Partial payment received: ${rpcData.title}`,
        body:
          rpcData.remaining_paise === 0
            ? `Rs ${paidRs} paid. Receipt ${rpcData.receipt_number}.`
            : `Rs ${paidRs} paid (Remaining balance: Rs ${remRs}). Receipt ${rpcData.receipt_number}.`,
        linkHash: "#family",
        eventKey: `pay_ok_${razorpayPaymentId}`
      });
    }
  }

  return {
    ok: true,
    alreadyPaid: Boolean(rpcData.already_paid),
    paymentId: rpcData.payment_id,
    receiptNumber: rpcData.receipt_number,
    studentUid: rpcData.student_uid,
    title: rpcData.title,
    amountPaise: rpcData.amount_paise,
    paidPaise: rpcData.paid_paise,
    remainingPaise: rpcData.remaining_paise,
    feeStatus: rpcData.fee_status
  };
}

async function createFeeRecords(req, body) {
  const {uid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid request payload.");

  const {mode, studentUid, classId, title, amountPaise, dueDate} = body;
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (cleanTitle.length < 2 || cleanTitle.length > 120) {
    throw new AppError(400, "invalid-argument", "Fee description must be 2-120 characters.");
  }

  const amount = Number(amountPaise);
  if (!Number.isInteger(amount) || amount < 100 || amount > 100000000) {
    throw new AppError(400, "invalid-argument", "Amount in paise must be an integer >= 100.");
  }

  const cleanDue = parseDateStr(dueDate);
  if (!cleanDue) throw new AppError(400, "invalid-argument", "Due date must be YYYY-MM-DD.");

  const supabase = getSupabaseAdmin();
  let targets = [];
  if (mode === "class") {
    const c = parseClassId(classId);
    if (c === null) throw new AppError(400, "invalid-argument", "Class must be 1-10.");
    const {data} = await supabase
      .from("profiles")
      .select("id, name, class_id")
      .eq("role", "student")
      .eq("class_id", c)
      .eq("active", true);
    targets = data || [];
    if (targets.length === 0) throw new AppError(404, "not-found", `No active students found in Class ${c}.`);
  } else {
    if (typeof studentUid !== "string" || !studentUid.trim()) {
      throw new AppError(400, "invalid-argument", "Select a student.");
    }
    const {data: stu} = await supabase
      .from("profiles")
      .select("id, name, class_id, role")
      .eq("id", studentUid.trim())
      .maybeSingle();
    if (!stu || stu.role !== "student") throw new AppError(404, "not-found", "Student not found.");
    targets = [stu];
  }

  const createdIds = [];
  const rows = targets.map((stu) => {
    const id = crypto.randomBytes(12).toString("hex");
    createdIds.push(id);
    return {
      id,
      student_uid: stu.id,
      student_name: stu.name || "",
      class_id: stu.class_id,
      title: cleanTitle,
      amount_paise: amount,
      paid_paise: 0,
      due_date: cleanDue,
      status: "pending",
      created_by: uid
    };
  });

  const {error} = await supabase.from("fee_records").insert(rows);
  if (error) throw new AppError(500, "internal", "Could not create fee records.");

  for (const r of rows) {
    await writeAuditLog("createFeeRecord", uid, r.student_uid, {feeId: r.id, amountPaise: amount, dueDate: cleanDue});
  }

  await sendUserNotifications({
    uids: targets.map((s) => s.id),
    type: "fee_due",
    title: `New fee due: ${cleanTitle}`,
    body: `Rs ${Math.round(amount / 100).toLocaleString("en-IN")} due by ${cleanDue}.`,
    linkHash: "#family"
  });

  return {ok: true, createdCount: createdIds.length, feeIds: createdIds};
}

async function recordOfflinePayment(req, body) {
  const {uid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid request payload.");

  const {feeId, method, reference, paidDate, amountPaise} = body;
  if (typeof feeId !== "string" || !feeId.trim()) throw new AppError(400, "invalid-argument", "Valid feeId required.");
  const allowedMethods = new Set(["cash", "upi", "bank_transfer", "cheque"]);
  if (!allowedMethods.has(method)) {
    throw new AppError(400, "invalid-argument", "Method must be cash, upi, bank_transfer, or cheque.");
  }

  const cleanDate = paidDate ? parseDateStr(paidDate) : getIstDateStr();
  if (!cleanDate) throw new AppError(400, "invalid-argument", "Paid date must be YYYY-MM-DD.");

  const supabase = getSupabaseAdmin();
  const {data: fee} = await supabase.from("fee_records").select("*").eq("id", feeId.trim()).maybeSingle();
  if (!fee) throw new AppError(404, "not-found", "Fee record not found.");
  if (fee.status === "paid" || fee.status === "refunded") {
    throw new AppError(409, "already-exists", "This fee record is already settled.");
  }

  const bal = await getAuthoritativeBalance(supabase, fee);
  const payPaise = validateRequestedPaymentPaise(amountPaise, bal.outstandingPaise);

  const paymentId = `offline_${fee.id}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`;
  const receiptNumber = makeReceiptNumber(fee.id, cleanDate, paymentId);
  const nowIso = new Date().toISOString();
  const cleanRef = typeof reference === "string" ? reference.trim().slice(0, 80) : null;

  const {data: rpcData, error: rpcErr} = await supabase.rpc("settle_fee_payment", {
    p_fee_id: fee.id,
    p_payment_id: paymentId,
    p_amount_paise: payPaise,
    p_method: method,
    p_status: "recorded",
    p_receipt_number: receiptNumber,
    p_paid_date: cleanDate,
    p_paid_at: nowIso,
    p_razorpay_order_id: null,
    p_razorpay_payment_id: null,
    p_reference: cleanRef,
    p_source: "recordOfflinePayment",
    p_recorded_by: uid,
    p_currency: "INR"
  });

  if (rpcErr) {
    throw new AppError(
      500,
      "internal",
      rpcErr.code === "42883"
        ? "Database migration 005_atomic_payment_rpc.sql must be applied before recording payments."
        : "Could not record offline payment."
    );
  }
  if (!rpcData || !rpcData.ok) {
    throw new AppError(
      Number(rpcData?.http_status || 409),
      rpcData?.code || "failed-precondition",
      rpcData?.error || "Could not record offline payment."
    );
  }

  await writeAuditLog("offlinePayment", uid, rpcData.student_uid, {
    feeId: fee.id,
    paymentId: rpcData.payment_id,
    amountPaise: rpcData.amount_paise,
    newPaidPaise: rpcData.paid_paise,
    remainingPaise: rpcData.remaining_paise,
    method
  });

  await sendUserNotifications({
    uids: [rpcData.student_uid],
    type: "payment_success",
    title:
      rpcData.remaining_paise === 0
        ? `Payment recorded: ${rpcData.title}`
        : `Partial payment recorded: ${rpcData.title}`,
    body: `Rs ${Math.round(rpcData.amount_paise / 100).toLocaleString("en-IN")} (${method}). Receipt ${rpcData.receipt_number}.`,
    linkHash: "#family"
  });

  return {
    ok: true,
    paymentId: rpcData.payment_id,
    receiptNumber: rpcData.receipt_number,
    paidPaise: rpcData.paid_paise,
    remainingPaise: rpcData.remaining_paise
  };
}

async function createPaymentOrder(req, body) {
  const feeId = body && typeof body.feeId === "string" ? body.feeId.trim() : "";
  if (!feeId) throw new AppError(400, "invalid-argument", "Valid feeId is required.");

  if (!config.RAZORPAY_KEY_ID || !config.RAZORPAY_KEY_SECRET) {
    throw new AppError(412, "failed-precondition", "Razorpay test keys are not configured on the server.");
  }

  const supabase = getSupabaseAdmin();
  const {data: fee} = await supabase.from("fee_records").select("*").eq("id", feeId).maybeSingle();
  if (!fee) throw new AppError(404, "not-found", "Fee record not found.");

  const {uid} = await authenticateFeePayer(req, fee);
  if (fee.status === "paid") throw new AppError(409, "already-exists", "This fee is already paid.");
  if (fee.status === "refunded") throw new AppError(409, "failed-precondition", "This fee has already been refunded.");

  const bal = await getAuthoritativeBalance(supabase, fee);
  const amountPaise = validateRequestedPaymentPaise(body?.amountPaise, bal.outstandingPaise);

  const authHeader = "Basic " + Buffer.from(`${config.RAZORPAY_KEY_ID}:${config.RAZORPAY_KEY_SECRET}`).toString("base64");
  const uniqueReceipt = `tx_${feeId.slice(0, 18)}_${Date.now().toString(36)}`;
  const resp = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {"Authorization": authHeader, "Content-Type": "application/json"},
    body: JSON.stringify({
      amount: amountPaise,
      currency: "INR",
      receipt: uniqueReceipt,
      notes: {
        feeId,
        studentUid: fee.student_uid,
        payerUid: uid,
        requestedAmountPaise: String(amountPaise)
      }
    })
  });
  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    console.error("Razorpay order creation failed:", resp.status, errBody?.error?.code || "");
    throw new AppError(502, "upstream-error", errBody?.error?.description || "Could not initiate Razorpay order.");
  }

  const order = await resp.json();
  await supabase.from("fee_records").update({razorpay_order_id: order.id}).eq("id", feeId);

  return {
    ok: true,
    orderId: order.id,
    amountPaise,
    totalFeePaise: bal.totalPaise,
    paidPaise: bal.paidPaise,
    remainingPaise: bal.outstandingPaise,
    currency: "INR",
    keyId: config.RAZORPAY_KEY_ID,
    feeTitle: fee.title || "Tuition Fee"
  };
}

async function fetchQrImageAsDataUrl(imageUrl, authHeader) {
  if (!imageUrl || typeof imageUrl !== "string") return "";
  try {
    const res = await fetch(imageUrl, {headers: {Authorization: authHeader}});
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && ct.startsWith("image/")) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 0 && buf.length <= 2 * 1024 * 1024) {
        return `data:${ct.split(";")[0]};base64,${buf.toString("base64")}`;
      }
    }
  } catch {
    // Fall back to direct URL if inline image fetch fails
  }
  return imageUrl;
}

async function createPaymentQr(req, body) {
  const feeId = body && typeof body.feeId === "string" ? body.feeId.trim() : "";
  if (!feeId) throw new AppError(400, "invalid-argument", "Valid feeId is required.");

  if (!config.RAZORPAY_KEY_ID || !config.RAZORPAY_KEY_SECRET) {
    throw new AppError(412, "failed-precondition", "Razorpay API keys are not configured on the server.");
  }

  const supabase = getSupabaseAdmin();
  const {data: fee} = await supabase.from("fee_records").select("*").eq("id", feeId).maybeSingle();
  if (!fee) throw new AppError(404, "not-found", "Fee record not found.");

  const {uid, profile} = await authenticateFeePayer(req, fee);
  if (fee.status === "paid") throw new AppError(409, "already-exists", "This fee is already paid.");
  if (fee.status === "refunded") throw new AppError(409, "failed-precondition", "This fee has already been refunded.");

  const bal = await getAuthoritativeBalance(supabase, fee);
  const amountPaise = validateRequestedPaymentPaise(body?.amountPaise, bal.outstandingPaise);

  const closeBy = Math.floor(Date.now() / 1000) + 15 * 60;
  const authHeader = "Basic " + Buffer.from(`${config.RAZORPAY_KEY_ID}:${config.RAZORPAY_KEY_SECRET}`).toString("base64");
  const resp = await fetch("https://api.razorpay.com/v1/payments/qr_codes", {
    method: "POST",
    headers: {Authorization: authHeader, "Content-Type": "application/json"},
    body: JSON.stringify({
      type: "upi_qr",
      name: `Tution X - ${String(fee.student_name || profile.name || "Student").slice(0, 40)}`,
      usage: "single_use",
      fixed_amount: true,
      payment_amount: amountPaise,
      description: String(fee.title || "Tuition Fee").slice(0, 120),
      close_by: closeBy,
      notes: {
        feeId,
        studentUid: fee.student_uid,
        payerUid: uid,
        requestedAmountPaise: String(amountPaise)
      }
    })
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    console.error("Razorpay QR creation failed:", resp.status, errBody?.error?.code || "");
    throw new AppError(502, "upstream-error", errBody?.error?.description || "Could not create Razorpay UPI QR code.");
  }

  const qr = await resp.json();
  if (!qr || !qr.id || !qr.image_url) {
    throw new AppError(502, "upstream-error", "Razorpay returned an incomplete QR payload.");
  }

  const imageUrl = await fetchQrImageAsDataUrl(qr.image_url, authHeader);
  await writeAuditLog("createPaymentQr", uid, feeId, {
    qrId: qr.id,
    amountPaise,
    closeBy: Number(qr.close_by || closeBy)
  });

  return {
    ok: true,
    qrId: qr.id,
    imageUrl,
    fallbackUrl: qr.image_url,
    amountPaise,
    totalFeePaise: bal.totalPaise,
    paidPaise: bal.paidPaise,
    remainingPaise: bal.outstandingPaise,
    currency: "INR",
    feeTitle: fee.title || "Tuition Fee",
    studentName: fee.student_name || profile.name || "Student",
    dueDate: fee.due_date || "",
    closeBy: Number(qr.close_by || closeBy),
    isTestMode: config.RAZORPAY_KEY_ID.startsWith("rzp_test_")
  };
}

async function checkPaymentQrStatus(req, body) {
  const feeId = body && typeof body.feeId === "string" ? body.feeId.trim() : "";
  const qrId = body && typeof body.qrId === "string" ? body.qrId.trim() : "";
  if (!feeId || !qrId) throw new AppError(400, "invalid-argument", "Valid feeId and qrId are required.");

  if (!config.RAZORPAY_KEY_ID || !config.RAZORPAY_KEY_SECRET) {
    throw new AppError(412, "failed-precondition", "Razorpay API keys are not configured on the server.");
  }

  const supabase = getSupabaseAdmin();
  const {data: fee} = await supabase.from("fee_records").select("*").eq("id", feeId).maybeSingle();
  if (!fee) throw new AppError(404, "not-found", "Fee record not found.");

  const {uid} = await authenticateFeePayer(req, fee);

  if (fee.status === "paid") {
    return {
      ok: true,
      status: "paid",
      alreadyPaid: true,
      paymentId: fee.payment_id || null,
      receiptNumber: fee.receipt_number || null,
      paidPaise: Number(fee.paid_paise || fee.amount_paise),
      remainingPaise: 0
    };
  }

  const authHeader = "Basic " + Buffer.from(`${config.RAZORPAY_KEY_ID}:${config.RAZORPAY_KEY_SECRET}`).toString("base64");
  const qrResp = await fetch(`https://api.razorpay.com/v1/payments/qr_codes/${encodeURIComponent(qrId)}`, {
    method: "GET",
    headers: {Authorization: authHeader}
  });
  if (!qrResp.ok) {
    throw new AppError(502, "upstream-error", "Could not fetch QR code status from Razorpay.");
  }
  const qr = await qrResp.json();
  if (qr.notes?.feeId !== feeId || qr.notes?.studentUid !== fee.student_uid) {
    throw new AppError(403, "permission-denied", "QR code does not belong to this fee record.");
  }

  const payListResp = await fetch(`https://api.razorpay.com/v1/payments/qr_codes/${encodeURIComponent(qrId)}/payments`, {
    method: "GET",
    headers: {Authorization: authHeader}
  });
  let hasAuthorizedOnly = false;
  if (payListResp.ok) {
    const payData = await payListResp.json();
    const items = Array.isArray(payData?.items) ? payData.items : [];
    const capturedPay = items.find(
      (p) =>
        String(p.status || "").toLowerCase() === "captured" &&
        Number.isInteger(Number(p.amount)) &&
        Number(p.amount) >= 100 &&
        String(p.currency || "").toUpperCase() === "INR"
    );
    if (capturedPay) {
      const marked = await markFeePaidFromRazorpay({
        feeId: fee.id,
        razorpayOrderId: capturedPay.order_id || qr.id,
        razorpayPaymentId: capturedPay.id,
        source: "checkPaymentQrStatus",
        actorUid: uid,
        expectedAmountPaise: Number(capturedPay.amount),
        expectedCurrency: capturedPay.currency
      });
      return {
        ok: true,
        status: marked.remainingPaise === 0 ? "paid" : "partially_paid",
        alreadyPaid: marked.alreadyPaid,
        paymentId: marked.paymentId,
        receiptNumber: marked.receiptNumber,
        amountPaise: marked.amountPaise,
        paidPaise: marked.paidPaise,
        remainingPaise: marked.remainingPaise
      };
    }
    hasAuthorizedOnly = items.some((p) => String(p.status || "").toLowerCase() === "authorized");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (qr.status === "closed" || (qr.close_by && nowSec > Number(qr.close_by))) {
    return {
      ok: true,
      status: "expired",
      closeReason: qr.close_reason || "expired",
      hasAuthorizedOnly
    };
  }

  return {
    ok: true,
    status: "active",
    closeBy: Number(qr.close_by || 0),
    hasAuthorizedOnly
  };
}

async function verifyPayment(req, body) {
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid verification payload.");

  const {feeId, razorpayOrderId, razorpayPaymentId, razorpaySignature} = body;
  if (!feeId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    throw new AppError(400, "invalid-argument", "Missing Razorpay payment verification fields.");
  }
  if (!config.RAZORPAY_KEY_SECRET) {
    throw new AppError(412, "failed-precondition", "Razorpay key secret is not configured.");
  }

  const supabase = getSupabaseAdmin();
  const {data: fee} = await supabase.from("fee_records").select("*").eq("id", String(feeId).trim()).maybeSingle();
  if (!fee) throw new AppError(404, "not-found", "Fee record not found.");

  const {uid} = await authenticateFeePayer(req, fee);

  const cleanOrderId = String(razorpayOrderId).trim();
  const cleanPaymentId = String(razorpayPaymentId).trim();

  const expectedSig = crypto
    .createHmac("sha256", config.RAZORPAY_KEY_SECRET)
    .update(`${cleanOrderId}|${cleanPaymentId}`)
    .digest("hex");

  if (!timingSafeHexEqual(razorpaySignature, expectedSig)) {
    throw new AppError(403, "permission-denied", "Payment signature verification failed.");
  }

  let expectedAmountPaise = null;
  let expectedCurrency = null;
  if (config.RAZORPAY_KEY_ID) {
    const authHeader = "Basic " + Buffer.from(`${config.RAZORPAY_KEY_ID}:${config.RAZORPAY_KEY_SECRET}`).toString("base64");
    const payResp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(cleanPaymentId)}`, {
      method: "GET",
      headers: {Authorization: authHeader}
    });
    if (!payResp.ok) {
      throw new AppError(502, "upstream-error", "Could not confirm payment status with Razorpay.");
    }
    const rzpPay = await payResp.json();
    if (rzpPay.order_id && rzpPay.order_id !== cleanOrderId) {
      throw new AppError(400, "failed-precondition", "Payment order mismatch detected.");
    }
    if (rzpPay.notes?.feeId && rzpPay.notes.feeId !== fee.id) {
      throw new AppError(403, "permission-denied", "Payment fee reference mismatch detected.");
    }
    if (String(rzpPay.status || "").toLowerCase() !== "captured") {
      throw new AppError(
        400,
        "failed-precondition",
        `Payment status is ${rzpPay.status || "incomplete"}. Only captured payments can mark fees as paid.`
      );
    }
    expectedAmountPaise = Number(rzpPay.amount);
    expectedCurrency = rzpPay.currency;
  }

  return markFeePaidFromRazorpay({
    feeId: fee.id,
    razorpayOrderId: cleanOrderId,
    razorpayPaymentId: cleanPaymentId,
    source: "verifyPayment",
    actorUid: uid,
    expectedAmountPaise,
    expectedCurrency
  });
}

async function razorpayWebhookHandler(req, res) {
  if (req.method !== "POST") {
    res.writeHead(405, {"Content-Type": "application/json"});
    res.end(JSON.stringify({ok: false, error: "Method not allowed"}));
    return;
  }
  if (!config.RAZORPAY_WEBHOOK_SECRET) {
    res.writeHead(503, {"Content-Type": "application/json"});
    res.end(JSON.stringify({ok: false, error: "Webhook secret not configured"}));
    return;
  }
  if (!Buffer.isBuffer(req.rawBody) || req.rawBody.length === 0) {
    res.writeHead(400, {"Content-Type": "application/json"});
    res.end(JSON.stringify({ok: false, error: "Raw request body required"}));
    return;
  }

  const sig = String(req.headers["x-razorpay-signature"] || "");
  const expected = crypto.createHmac("sha256", config.RAZORPAY_WEBHOOK_SECRET).update(req.rawBody).digest("hex");
  if (!timingSafeHexEqual(sig, expected)) {
    res.writeHead(400, {"Content-Type": "application/json"});
    res.end(JSON.stringify({ok: false, error: "Invalid webhook signature"}));
    return;
  }

  let event;
  try {
    event = JSON.parse(req.rawBody.toString("utf8"));
  } catch {
    res.writeHead(400, {"Content-Type": "application/json"});
    res.end(JSON.stringify({ok: false, error: "Malformed JSON"}));
    return;
  }

  const eventName = typeof event.event === "string" ? event.event : "";
  const supported = new Set([
    "payment.captured",
    "order.paid",
    "payment.failed",
    "refund.created",
    "refund.processed",
    "refund.failed",
    "qr_code.credited",
    "qr_code.closed"
  ]);
  if (!supported.has(eventName)) {
    res.writeHead(200, {"Content-Type": "application/json"});
    res.end(JSON.stringify({ok: true, ignored: true, event: eventName}));
    return;
  }

  const supabase = getSupabaseAdmin();
  const rawEventId = String(req.headers["x-razorpay-event-id"] || "").trim();
  const eventDocId = rawEventId ? hashIdentifier(rawEventId) : null;

  if (eventDocId) {
    const {error: claimErr} = await supabase.from("razorpay_events").insert({
      id: eventDocId,
      event_id: rawEventId,
      event_name: eventName,
      status: "processing"
    });
    if (claimErr) {
      const {data: existingEvt} = await supabase.from("razorpay_events").select("*").eq("id", eventDocId).maybeSingle();
      if (existingEvt && existingEvt.status === "processed") {
        res.writeHead(200, {"Content-Type": "application/json"});
        res.end(JSON.stringify({ok: true, duplicateEvent: true, ...(existingEvt.outcome || {})}));
        return;
      }
      if (existingEvt && existingEvt.status === "error") {
        await supabase
          .from("razorpay_events")
          .update({status: "processing", error_message: null})
          .eq("id", eventDocId);
      }
    }
  }

  try {
    const paymentEntity = event.payload?.payment?.entity;
    const orderEntity = event.payload?.order?.entity;
    const refundEntity = event.payload?.refund?.entity;
    const qrEntity = event.payload?.qr_code?.entity;

    let out = {ok: true};

    if (eventName === "qr_code.closed") {
      out = {ok: true, event: "qr_code.closed", qrId: qrEntity?.id || null, status: qrEntity?.status || "closed"};
    } else if (eventName.startsWith("refund.")) {
      const refundId = refundEntity?.id;
      const payId = refundEntity?.payment_id || paymentEntity?.id;
      if (!refundId || !payId) {
        res.writeHead(400, {"Content-Type": "application/json"});
        res.end(JSON.stringify({ok: false, error: "Missing refund identifiers"}));
        return;
      }
      const {data: pay} = await supabase.from("fee_payments").select("*").eq("id", payId).maybeSingle();
      if (!pay) {
        res.writeHead(404, {"Content-Type": "application/json"});
        res.end(JSON.stringify({ok: false, error: "Payment not found"}));
        return;
      }
      const {data: curRef} = await supabase.from("fee_refunds").select("*").eq("id", refundId).maybeSingle();
      const refundAmt = Number(refundEntity.amount || pay.amount_paise);

      if (eventName === "refund.created") {
        if (!curRef) {
          await supabase.from("fee_refunds").insert({
            id: refundId,
            payment_id: payId,
            fee_id: pay.fee_id,
            student_uid: pay.student_uid,
            student_name: pay.student_name,
            class_id: pay.class_id,
            amount_paise: refundAmt,
            status: "created"
          });
        }
        out = {ok: true, refundStatus: curRef ? curRef.status : "created", alreadyProcessed: Boolean(curRef)};
      } else if (eventName === "refund.processed") {
        const {data: refRpc, error: refErr} = await supabase.rpc("apply_fee_refund", {
          p_refund_id: refundId,
          p_payment_id: payId,
          p_amount_paise: refundAmt,
          p_processed_at: new Date().toISOString()
        });
        if (refErr) {
          throw new AppError(
            500,
            "internal",
            refErr.code === "42883"
              ? "Database migration 005_atomic_payment_rpc.sql must be applied before processing refunds."
              : "Could not apply payment refund."
          );
        }
        if (!refRpc || !refRpc.ok) {
          throw new AppError(
            Number(refRpc?.http_status || 400),
            refRpc?.code || "failed-precondition",
            refRpc?.error || "Could not process refund."
          );
        }
        if (!refRpc.already_processed && refRpc.student_uid) {
          await sendUserNotifications({
            uids: [refRpc.student_uid],
            type: "refund_processed",
            title: `Refund processed: ${refRpc.title}`,
            body: `Rs ${Math.round(refRpc.refund_amount_paise / 100).toLocaleString("en-IN")} refund has been processed.`,
            linkHash: "#family"
          });
        }
        out = {
          ok: true,
          refundStatus: "processed",
          alreadyProcessed: Boolean(refRpc.already_processed)
        };
      } else {
        if (!curRef || curRef.status !== "processed") {
          await supabase.from("fee_refunds").upsert({
            id: refundId,
            payment_id: payId,
            fee_id: pay.fee_id,
            student_uid: pay.student_uid,
            student_name: pay.student_name,
            class_id: pay.class_id,
            amount_paise: refundAmt,
            status: "failed",
            failure_reason: String(refundEntity.error_description || "Refund failed").slice(0, 200)
          });
        }
        out = {ok: true, refundStatus: "failed"};
      }
    } else {
      const payId = paymentEntity?.id;
      const orderId = paymentEntity?.order_id || orderEntity?.id || qrEntity?.id;
      let feeId = paymentEntity?.notes?.feeId || orderEntity?.notes?.feeId || qrEntity?.notes?.feeId;
      if (!feeId && orderId) {
        const {data: found} = await supabase.from("fee_records").select("id").eq("razorpay_order_id", orderId).limit(1).maybeSingle();
        if (found) feeId = found.id;
      }
      if (!payId || !orderId || !feeId) {
        res.writeHead(400, {"Content-Type": "application/json"});
        res.end(JSON.stringify({ok: false, error: "Missing fee/payment/order identifiers"}));
        return;
      }

      if (eventName === "payment.failed") {
        const {data: fee} = await supabase.from("fee_records").select("*").eq("id", feeId).maybeSingle();
        if (fee && fee.status !== "paid" && fee.status !== "refunded") {
          await supabase.from("payment_failures").upsert({
            id: payId,
            fee_id: feeId,
            student_uid: fee.student_uid,
            razorpay_order_id: orderId,
            razorpay_payment_id: payId,
            error_code: String(paymentEntity.error_code || "PAYMENT_FAILED").slice(0, 80),
            error_description: String(paymentEntity.error_description || "Payment failed").slice(0, 240)
          });
          await sendUserNotifications({
            uids: [fee.student_uid],
            type: "payment_failed",
            title: `Payment failed: ${fee.title}`,
            body: "Your payment did not complete. You can retry safely from Family Information.",
            linkHash: "#family",
            eventKey: `pay_fail_${payId}`
          });
        }
        out = {ok: true, event: "payment.failed"};
      } else {
        if (paymentEntity?.status && String(paymentEntity.status).toLowerCase() !== "captured") {
          res.writeHead(400, {"Content-Type": "application/json"});
          res.end(JSON.stringify({ok: false, error: `Only captured payments mark fees paid (got ${paymentEntity.status}).`}));
          return;
        }
        const paidAmt =
          typeof paymentEntity?.amount === "number"
            ? paymentEntity.amount
            : typeof orderEntity?.amount_paid === "number"
              ? orderEntity.amount_paid
              : null;
        const result = await markFeePaidFromRazorpay({
          feeId,
          razorpayOrderId: orderId,
          razorpayPaymentId: payId,
          source: eventName === "qr_code.credited" ? "razorpayQrWebhook" : "razorpayWebhook",
          actorUid: "razorpayWebhook",
          expectedAmountPaise: paidAmt,
          expectedCurrency: paymentEntity?.currency || orderEntity?.currency || null
        });
        out = {
          ok: true,
          alreadyPaid: result.alreadyPaid,
          receiptNumber: result.receiptNumber,
          paidPaise: result.paidPaise,
          remainingPaise: result.remainingPaise
        };
      }
    }

    if (eventDocId) {
      await supabase.from("razorpay_events").update({
        status: "processed",
        outcome: out,
        processed_at: new Date().toISOString()
      }).eq("id", eventDocId);
    }

    res.writeHead(200, {"Content-Type": "application/json"});
    res.end(JSON.stringify(out));
  } catch (err) {
    if (eventDocId) {
      try {
        await supabase.from("razorpay_events").update({
          status: "error",
          error_message: String(err?.message || "failed").slice(0, 200)
        }).eq("id", eventDocId);
      } catch {
        // Ignore logging update failure during error response
      }
    }
    res.writeHead(err instanceof AppError ? err.statusCode : 500, {"Content-Type": "application/json"});
    res.end(JSON.stringify({ok: false, error: err?.message || "Webhook failed"}));
  }
}

async function runFeeReminders(todayStr = getIstDateStr(), actorUid = "scheduler") {
  const supabase = getSupabaseAdmin();
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);

  const {data: fees} = await supabase
    .from("fee_records")
    .select("*")
    .in("status", ["pending", "partially_paid", "overdue"]);

  let sent = 0;
  let skipped = 0;
  let markedOverdue = 0;

  for (const fee of fees || []) {
    const remainingPaise = Math.max(0, Number(fee.amount_paise || 0) - Number(fee.paid_paise || 0));
    if (remainingPaise <= 0) continue;

    const dueStr = parseDateStr(fee.due_date);
    if (!dueStr) continue;
    const dueMs = Date.parse(`${dueStr}T00:00:00Z`);
    const diffDays = Math.round((dueMs - todayMs) / 86400000);

    if (diffDays < 0 && fee.status === "pending") {
      await supabase.from("fee_records").update({status: "overdue"}).eq("id", fee.id);
      markedOverdue += 1;
    }

    let reminderType = null;
    if (diffDays === 3) reminderType = "upcoming_3d";
    else if (diffDays === 0) reminderType = "due_today";
    else if (diffDays < 0 && Math.abs(diffDays) % 3 === 0) reminderType = "overdue_3d";
    if (!reminderType) continue;

    const remId = `${fee.id}_${reminderType}_${todayStr}`;
    const {data: existing} = await supabase.from("fee_reminders").select("id").eq("id", remId).maybeSingle();
    if (existing) {
      skipped += 1;
      continue;
    }

    const {error: insErr} = await supabase.from("fee_reminders").insert({
      id: remId,
      fee_id: fee.id,
      student_uid: fee.student_uid,
      student_name: fee.student_name || "",
      title: fee.title || "",
      amount_paise: remainingPaise,
      due_date: dueStr,
      type: reminderType,
      date: todayStr,
      triggered_by: actorUid
    });
    if (insErr) {
      skipped += 1;
      continue;
    }

    const rupees = Math.round(remainingPaise / 100).toLocaleString("en-IN");
    const msg =
      reminderType === "upcoming_3d"
        ? `Reminder: ${fee.title} (Remaining Rs ${rupees}) is due in 3 days (${dueStr}).`
        : reminderType === "due_today"
          ? `Due today: ${fee.title} (Remaining Rs ${rupees}) is due today (${dueStr}).`
          : `Overdue: ${fee.title} (Remaining Rs ${rupees}) was due on ${dueStr}. Please pay soon.`;

    await sendUserNotifications({
      uids: [fee.student_uid],
      type: "fee_reminder",
      title: reminderType === "overdue_3d" ? `Overdue fee: ${fee.title}` : `Fee due: ${fee.title}`,
      body: msg,
      linkHash: "#family",
      eventKey: remId
    });
    sent += 1;
  }

  return {ok: true, date: todayStr, sent, skipped, markedOverdue};
}

async function triggerFeeReminders(req, body) {
  const {uid} = await requireActiveTeacher(req);
  const dateOverride = body && parseDateStr(body.date);
  return runFeeReminders(dateOverride || getIstDateStr(), uid);
}

module.exports = {
  createFeeRecords,
  recordOfflinePayment,
  createPaymentOrder,
  createPaymentQr,
  checkPaymentQrStatus,
  verifyPayment,
  razorpayWebhookHandler,
  runFeeReminders,
  triggerFeeReminders
};
