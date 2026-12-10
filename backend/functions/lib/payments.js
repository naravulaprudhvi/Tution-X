const crypto = require("node:crypto");
const {onCall, onRequest} = require("firebase-functions/v2/https");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const {defineSecret} = require("firebase-functions/params");
const {
  db,
  logger,
  HttpsError,
  opts,
  serverTimestamp,
  isPlainObject,
  hashIdentifier,
  parseClassId,
  parseDateStr,
  requireActiveUser,
  sendUserNotifications
} = require("./common");

const RAZORPAY_KEY_ID_SECRET = defineSecret("RAZORPAY_KEY_ID");
const RAZORPAY_KEY_SECRET_SECRET = defineSecret("RAZORPAY_KEY_SECRET");
const RAZORPAY_WEBHOOK_SECRET_SECRET = defineSecret("RAZORPAY_WEBHOOK_SECRET");

function readSecret(secretParam, envName) {
  const fromEnv = process.env[envName];
  if (typeof fromEnv === "string" && fromEnv.trim()) {
    return fromEnv.trim();
  }
  try {
    const fromSecret = secretParam.value();
    if (typeof fromSecret === "string" && fromSecret.trim()) {
      return fromSecret.trim();
    }
  } catch {
    // Secret Manager parameter not bound in local emulator process
  }
  return "";
}

const getIstDateStr = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);

const makeReceiptNumber = (feeId, dateStr) =>
  `TX-${dateStr.replace(/-/g, "")}-${feeId.slice(0, 6).toUpperCase()}`;

const timingSafeHexEqual = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a.trim().toLowerCase(), "utf8");
  const bufB = Buffer.from(b.trim().toLowerCase(), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

async function markFeePaidFromRazorpay({
  feeId,
  razorpayOrderId,
  razorpayPaymentId,
  source,
  actorUid,
  expectedAmountPaise = null,
  expectedCurrency = null
}) {
  const feeRef = db.doc(`fee_records/${feeId}`);
  const payRef = db.doc(`payments/${razorpayPaymentId}`);
  const todayStr = getIstDateStr();

  const txResult = await db.runTransaction(async (t) => {
    const [feeSnap, paySnap] = await Promise.all([t.get(feeRef), t.get(payRef)]);
    if (!feeSnap.exists) {
      throw new HttpsError("not-found", "Fee record not found.");
    }
    const fee = feeSnap.data();

    if (paySnap.exists || fee.status === "paid" || fee.status === "refunded") {
      return {
        ok: true,
        alreadyPaid: true,
        paymentId: fee.paymentId || razorpayPaymentId,
        receiptNumber: fee.receiptNumber || makeReceiptNumber(feeId, todayStr),
        studentUid: fee.studentUid,
        title: fee.title,
        amountPaise: fee.amountPaise
      };
    }

    if (expectedAmountPaise !== null && Number(expectedAmountPaise) !== Number(fee.amountPaise)) {
      throw new HttpsError("failed-precondition", "Payment amount does not match fee record.");
    }
    if (expectedCurrency && String(expectedCurrency).toUpperCase() !== "INR") {
      throw new HttpsError("failed-precondition", "Unsupported payment currency.");
    }

    if (fee.razorpayOrderId && fee.razorpayOrderId !== razorpayOrderId) {
      throw new HttpsError("failed-precondition", "Order ID mismatch for this fee record.");
    }

    const receiptNumber = makeReceiptNumber(feeId, todayStr);
    const nowTs = serverTimestamp();

    t.update(feeRef, {
      status: "paid",
      paidPaise: fee.amountPaise,
      razorpayOrderId,
      paymentId: razorpayPaymentId,
      paymentMethod: "razorpay",
      receiptNumber,
      paidAt: nowTs,
      updatedAt: nowTs
    });

    t.set(payRef, {
      feeId,
      studentUid: fee.studentUid,
      studentName: fee.studentName || "",
      classId: fee.classId || null,
      title: fee.title || "",
      amountPaise: fee.amountPaise,
      currency: "INR",
      method: "razorpay",
      razorpayOrderId,
      razorpayPaymentId,
      receiptNumber,
      status: "captured",
      source,
      paidAt: nowTs,
      createdAt: nowTs
    });

    t.set(db.collection("audit_logs").doc(), {
      action: "paymentVerified",
      by: actorUid || source,
      target: fee.studentUid,
      feeId,
      paymentId: razorpayPaymentId,
      amountPaise: fee.amountPaise,
      source,
      at: nowTs
    });

    return {
      ok: true,
      alreadyPaid: false,
      paymentId: razorpayPaymentId,
      receiptNumber,
      studentUid: fee.studentUid,
      title: fee.title,
      amountPaise: fee.amountPaise
    };
  });

  if (!txResult.alreadyPaid && txResult.studentUid) {
    await sendUserNotifications({
      uids: [txResult.studentUid],
      type: "payment_success",
      title: `Payment received: ${txResult.title}`,
      body: `Rs ${Math.round(txResult.amountPaise / 100).toLocaleString("en-IN")} paid. Receipt ${txResult.receiptNumber}.`,
      linkHash: "#fees"
    });
  }

  return txResult;
}

exports.createFeeRecords = onCall(opts, async (req) => {
  const {uid} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {mode, studentUid, classId, title, amountPaise, dueDate} = req.data;
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (cleanTitle.length < 2 || cleanTitle.length > 120) {
    throw new HttpsError("invalid-argument", "Fee description must be 2-120 characters.");
  }

  const amount = Number(amountPaise);
  if (!Number.isInteger(amount) || amount < 100 || amount > 100000000) {
    throw new HttpsError("invalid-argument", "Amount in paise must be an integer >= 100 (Rs 1).");
  }

  const cleanDue = parseDateStr(dueDate);
  if (!cleanDue) {
    throw new HttpsError("invalid-argument", "Due date must be YYYY-MM-DD.");
  }

  let targets = [];
  if (mode === "class") {
    const c = parseClassId(classId);
    if (c === null) throw new HttpsError("invalid-argument", "Class must be 1-10.");
    const snap = await db
      .collection("users")
      .where("role", "==", "student")
      .where("classId", "==", c)
      .where("active", "==", true)
      .get();
    targets = snap.docs.map((d) => ({uid: d.id, ...d.data()}));
    if (targets.length === 0) {
      throw new HttpsError("not-found", `No active students found in Class ${c}.`);
    }
  } else {
    if (typeof studentUid !== "string" || !studentUid.trim()) {
      throw new HttpsError("invalid-argument", "Select a student.");
    }
    const stuSnap = await db.doc(`users/${studentUid.trim()}`).get();
    if (!stuSnap.exists || stuSnap.data().role !== "student") {
      throw new HttpsError("not-found", "Student not found.");
    }
    targets = [{uid: stuSnap.id, ...stuSnap.data()}];
  }

  const batch = db.batch();
  const createdIds = [];
  for (const stu of targets) {
    const ref = db.collection("fee_records").doc();
    createdIds.push(ref.id);
    batch.set(ref, {
      studentUid: stu.uid,
      studentName: stu.name || "",
      classId: stu.classId,
      title: cleanTitle,
      amountPaise: amount,
      paidPaise: 0,
      dueDate: cleanDue,
      status: "pending",
      createdBy: uid,
      createdAt: serverTimestamp()
    });
    batch.set(db.collection("audit_logs").doc(), {
      action: "createFeeRecord",
      by: uid,
      target: stu.uid,
      feeId: ref.id,
      amountPaise: amount,
      dueDate: cleanDue,
      at: serverTimestamp()
    });
  }
  await batch.commit();

  await sendUserNotifications({
    uids: targets.map((s) => s.uid),
    type: "fee_due",
    title: `New fee due: ${cleanTitle}`,
    body: `Rs ${Math.round(amount / 100).toLocaleString("en-IN")} due by ${cleanDue}.`,
    linkHash: "#fees"
  });

  return {ok: true, createdCount: createdIds.length, feeIds: createdIds};
});

exports.recordOfflinePayment = onCall(opts, async (req) => {
  const {uid} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {feeId, method, reference, paidDate} = req.data;
  if (typeof feeId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(feeId)) {
    throw new HttpsError("invalid-argument", "Valid feeId required.");
  }
  const allowedMethods = new Set(["cash", "upi", "bank_transfer", "cheque"]);
  if (!allowedMethods.has(method)) {
    throw new HttpsError("invalid-argument", "Method must be cash, upi, bank_transfer, or cheque.");
  }
  const cleanDate = paidDate ? parseDateStr(paidDate) : getIstDateStr();
  if (!cleanDate) throw new HttpsError("invalid-argument", "Paid date must be YYYY-MM-DD.");
  const cleanRef = typeof reference === "string" ? reference.trim().slice(0, 80) : "";

  const feeRef = db.doc(`fee_records/${feeId}`);
  const payRef = db.doc(`payments/offline_${feeId}`);
  const receiptNumber = makeReceiptNumber(feeId, cleanDate);

  let feeData = null;
  await db.runTransaction(async (t) => {
    const feeSnap = await t.get(feeRef);
    if (!feeSnap.exists) throw new HttpsError("not-found", "Fee record not found.");
    const fee = feeSnap.data();
    if (fee.status === "paid") {
      throw new HttpsError("already-exists", "This fee record is already marked paid.");
    }
    feeData = fee;
    const nowTs = serverTimestamp();

    t.update(feeRef, {
      status: "paid",
      paidPaise: fee.amountPaise,
      paymentId: payRef.id,
      paymentMethod: method,
      receiptNumber,
      paidDate: cleanDate,
      paidAt: nowTs,
      updatedAt: nowTs
    });

    t.set(payRef, {
      feeId,
      studentUid: fee.studentUid,
      studentName: fee.studentName || "",
      classId: fee.classId || null,
      title: fee.title || "",
      amountPaise: fee.amountPaise,
      currency: "INR",
      method,
      reference: cleanRef || null,
      receiptNumber,
      status: "recorded",
      recordedBy: uid,
      paidDate: cleanDate,
      paidAt: nowTs,
      createdAt: nowTs
    });

    t.set(db.collection("audit_logs").doc(), {
      action: "offlinePayment",
      by: uid,
      target: fee.studentUid,
      feeId,
      paymentId: payRef.id,
      amountPaise: fee.amountPaise,
      method,
      at: nowTs
    });
  });

  if (feeData && feeData.studentUid) {
    await sendUserNotifications({
      uids: [feeData.studentUid],
      type: "payment_success",
      title: `Payment recorded: ${feeData.title}`,
      body: `Rs ${Math.round(feeData.amountPaise / 100).toLocaleString("en-IN")} (${method}). Receipt ${receiptNumber}.`,
      linkHash: "#fees"
    });
  }

  return {ok: true, paymentId: payRef.id, receiptNumber};
});

exports.createPaymentOrder = onCall(
  {...opts, secrets: [RAZORPAY_KEY_ID_SECRET, RAZORPAY_KEY_SECRET_SECRET]},
  async (req) => {
    const {uid} = await requireActiveUser(req, "student");
    if (!isPlainObject(req.data) || typeof req.data.feeId !== "string") {
      throw new HttpsError("invalid-argument", "Valid feeId is required.");
    }

    const feeId = req.data.feeId.trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(feeId)) {
      throw new HttpsError("invalid-argument", "Invalid feeId.");
    }

    const keyId = readSecret(RAZORPAY_KEY_ID_SECRET, "RAZORPAY_KEY_ID");
    const keySecret = readSecret(RAZORPAY_KEY_SECRET_SECRET, "RAZORPAY_KEY_SECRET");
    if (!keyId || !keySecret) {
      throw new HttpsError(
        "failed-precondition",
        "Razorpay test keys are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET."
      );
    }

    const feeRef = db.doc(`fee_records/${feeId}`);
    const feeSnap = await feeRef.get();
    if (!feeSnap.exists) throw new HttpsError("not-found", "Fee record not found.");
    const fee = feeSnap.data();

    if (fee.studentUid !== uid) {
      throw new HttpsError("permission-denied", "You can only pay your own fee records.");
    }
    if (fee.status === "paid") {
      throw new HttpsError("already-exists", "This fee is already paid.");
    }

    const amountPaise = Number(fee.amountPaise);
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      throw new HttpsError("failed-precondition", "Invalid fee amount.");
    }

    const authHeader = "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const resp = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        "Authorization": authHeader,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: "INR",
        receipt: `tx_${feeId.slice(0, 32)}`,
        notes: {feeId, studentUid: uid}
      })
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      logger.error("Razorpay order creation failed", {status: resp.status, body: errText.slice(0, 300)});
      throw new HttpsError("internal", "Could not initiate payment order with Razorpay.");
    }

    const order = await resp.json();
    await feeRef.update({
      razorpayOrderId: order.id,
      updatedAt: serverTimestamp()
    });

    return {
      ok: true,
      orderId: order.id,
      amountPaise,
      currency: "INR",
      keyId,
      feeTitle: fee.title || "Tuition Fee"
    };
  }
);

exports.verifyPayment = onCall(
  {...opts, secrets: [RAZORPAY_KEY_SECRET_SECRET]},
  async (req) => {
    const {uid} = await requireActiveUser(req, "student");
    if (!isPlainObject(req.data)) {
      throw new HttpsError("invalid-argument", "Invalid verification payload.");
    }

    const {feeId, razorpayOrderId, razorpayPaymentId, razorpaySignature} = req.data;
    if (
      typeof feeId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(feeId) ||
      typeof razorpayOrderId !== "string" || !razorpayOrderId.trim() ||
      typeof razorpayPaymentId !== "string" || !/^[A-Za-z0-9_-]{4,128}$/.test(razorpayPaymentId) ||
      typeof razorpaySignature !== "string" || !razorpaySignature.trim()
    ) {
      throw new HttpsError("invalid-argument", "Missing Razorpay payment verification fields.");
    }

    const keySecret = readSecret(RAZORPAY_KEY_SECRET_SECRET, "RAZORPAY_KEY_SECRET");
    if (!keySecret) {
      throw new HttpsError(
        "failed-precondition",
        "Razorpay key secret is not configured."
      );
    }

    const feeSnap = await db.doc(`fee_records/${feeId}`).get();
    if (!feeSnap.exists) throw new HttpsError("not-found", "Fee record not found.");
    if (feeSnap.data().studentUid !== uid) {
      throw new HttpsError("permission-denied", "You can only verify your own fee records.");
    }

    const expectedSig = crypto
      .createHmac("sha256", keySecret)
      .update(`${razorpayOrderId.trim()}|${razorpayPaymentId.trim()}`)
      .digest("hex");

    if (!timingSafeHexEqual(razorpaySignature, expectedSig)) {
      throw new HttpsError("permission-denied", "Payment signature verification failed.");
    }

    return markFeePaidFromRazorpay({
      feeId,
      razorpayOrderId: razorpayOrderId.trim(),
      razorpayPaymentId: razorpayPaymentId.trim(),
      source: "verifyPayment",
      actorUid: uid
    });
  }
);

async function resolveFeeIdForWebhook({noteFeeId, razorpayOrderId, razorpayPaymentId}) {
  if (typeof noteFeeId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(noteFeeId.trim())) {
    return noteFeeId.trim();
  }
  if (razorpayOrderId) {
    const qSnap = await db
      .collection("fee_records")
      .where("razorpayOrderId", "==", razorpayOrderId)
      .limit(1)
      .get();
    if (!qSnap.empty) return qSnap.docs[0].id;
  }
  if (razorpayPaymentId) {
    const paySnap = await db.doc(`payments/${razorpayPaymentId}`).get();
    if (paySnap.exists && paySnap.data().feeId) {
      return paySnap.data().feeId;
    }
  }
  return "";
}

async function handlePaymentFailedWebhook({feeId, razorpayOrderId, razorpayPaymentId, paymentEntity}) {
  const feeRef = db.doc(`fee_records/${feeId}`);
  const failRef = db.doc(`payment_failures/${razorpayPaymentId}`);

  const txResult = await db.runTransaction(async (t) => {
    const [feeSnap, failSnap] = await Promise.all([t.get(feeRef), t.get(failRef)]);
    if (!feeSnap.exists) {
      throw new HttpsError("not-found", "Fee record not found.");
    }
    const fee = feeSnap.data();
    if (fee.status === "paid" || fee.status === "refunded") {
      return {ignored: true, reason: "already_paid"};
    }
    if (failSnap.exists) {
      return {alreadyRecorded: true};
    }

    const nowTs = serverTimestamp();
    const errorCode = String(paymentEntity.error_code || "PAYMENT_FAILED").slice(0, 80);
    const errorDescription = String(
      paymentEntity.error_description || paymentEntity.error_reason || "Payment failed."
    ).slice(0, 240);

    t.set(failRef, {
      feeId,
      studentUid: fee.studentUid,
      razorpayOrderId: razorpayOrderId || null,
      razorpayPaymentId,
      errorCode,
      errorDescription,
      createdAt: nowTs
    });

    t.update(feeRef, {
      lastPaymentFailure: {
        paymentId: razorpayPaymentId,
        code: errorCode,
        description: errorDescription,
        at: nowTs
      },
      updatedAt: nowTs
    });

    t.set(db.collection("audit_logs").doc(), {
      action: "paymentFailed",
      by: "razorpayWebhook",
      target: fee.studentUid,
      feeId,
      paymentId: razorpayPaymentId,
      errorCode,
      at: nowTs
    });

    return {
      recorded: true,
      studentUid: fee.studentUid,
      title: fee.title || "Tuition Fee",
      errorDescription
    };
  });

  if (txResult.recorded && txResult.studentUid) {
    await sendUserNotifications({
      uids: [txResult.studentUid],
      type: "payment_failed",
      title: `Payment failed: ${txResult.title}`,
      body: `${txResult.errorDescription} You can retry payment safely from Family Information.`,
      linkHash: "#family"
    });
  }

  return txResult;
}

async function handleRefundWebhook({eventName, refundEntity, paymentEntity}) {
  const refundId = refundEntity && typeof refundEntity.id === "string" ? refundEntity.id.trim() : "";
  const razorpayPaymentId =
    (refundEntity && typeof refundEntity.payment_id === "string" && refundEntity.payment_id.trim()) ||
    (paymentEntity && typeof paymentEntity.id === "string" && paymentEntity.id.trim()) ||
    "";

  if (!refundId || !/^[A-Za-z0-9_-]{4,128}$/.test(refundId) || !razorpayPaymentId) {
    return {statusCode: 400, body: {ok: false, error: "Missing refund or payment identifier"}};
  }

  const payRef = db.doc(`payments/${razorpayPaymentId}`);
  const payPreSnap = await payRef.get();
  if (!payPreSnap.exists) {
    return {statusCode: 404, body: {ok: false, error: "Matching payment record not found"}};
  }
  const prePay = payPreSnap.data();
  const feeId = prePay.feeId;
  const feeRef = feeId ? db.doc(`fee_records/${feeId}`) : null;
  const refundRef = db.doc(`refunds/${refundId}`);

  const rawAmount = Number(refundEntity.amount || 0);
  const refundAmountPaise =
    Number.isInteger(rawAmount) && rawAmount > 0 ? rawAmount : Number(prePay.amountPaise || 0);

  const txResult = await db.runTransaction(async (t) => {
    const reads = [t.get(refundRef), t.get(payRef)];
    if (feeRef) reads.push(t.get(feeRef));
    const snaps = await Promise.all(reads);
    const refundSnap = snaps[0];
    const paySnap = snaps[1];
    const feeSnap = feeRef ? snaps[2] : null;

    if (!paySnap.exists) {
      throw new HttpsError("not-found", "Payment record not found.");
    }
    const pay = paySnap.data();
    const existingRefund = refundSnap.exists ? refundSnap.data() : null;
    const nowTs = serverTimestamp();

    if (eventName === "refund.created") {
      if (existingRefund && (existingRefund.status === "processed" || existingRefund.status === "failed" || existingRefund.status === "created")) {
        return {alreadyProcessed: true, status: existingRefund.status};
      }
      t.set(refundRef, {
        refundId,
        paymentId: razorpayPaymentId,
        feeId: pay.feeId || null,
        studentUid: pay.studentUid || "",
        studentName: pay.studentName || "",
        classId: pay.classId || null,
        amountPaise: refundAmountPaise,
        currency: "INR",
        status: "created",
        appliedToTotals: false,
        createdAt: nowTs,
        updatedAt: nowTs
      });
      if (!pay.refundStatus) {
        t.update(payRef, {refundStatus: "created", latestRefundId: refundId, updatedAt: nowTs});
      }
      if (feeSnap && feeSnap.exists && !feeSnap.data().refundStatus) {
        t.update(feeRef, {refundStatus: "created", updatedAt: nowTs});
      }
      t.set(db.collection("audit_logs").doc(), {
        action: "refundCreated",
        by: "razorpayWebhook",
        target: pay.studentUid || "",
        feeId: pay.feeId || null,
        paymentId: razorpayPaymentId,
        refundId,
        amountPaise: refundAmountPaise,
        at: nowTs
      });
      return {status: "created", alreadyProcessed: false};
    }

    if (eventName === "refund.processed") {
      if (existingRefund && existingRefund.appliedToTotals === true) {
        return {alreadyProcessed: true, status: "processed"};
      }
      const totalPaid = Number(pay.amountPaise || refundAmountPaise);
      const prevRefunded = Number(pay.refundedPaise || 0);
      const newRefunded = Math.min(totalPaid, prevRefunded + refundAmountPaise);
      const nextRefundStatus = newRefunded >= totalPaid ? "full" : "partial";

      t.set(
        refundRef,
        {
          refundId,
          paymentId: razorpayPaymentId,
          feeId: pay.feeId || null,
          studentUid: pay.studentUid || "",
          studentName: pay.studentName || "",
          classId: pay.classId || null,
          amountPaise: refundAmountPaise,
          currency: "INR",
          status: "processed",
          appliedToTotals: true,
          processedAt: nowTs,
          updatedAt: nowTs
        },
        {merge: true}
      );

      t.update(payRef, {
        refundStatus: nextRefundStatus,
        refundedPaise: newRefunded,
        latestRefundId: refundId,
        updatedAt: nowTs
      });

      if (feeSnap && feeSnap.exists) {
        const fee = feeSnap.data();
        const feeUpdate = {
          refundStatus: nextRefundStatus,
          refundedPaise: newRefunded,
          updatedAt: nowTs
        };
        if (newRefunded >= Number(fee.amountPaise || 0)) {
          feeUpdate.status = "refunded";
        }
        t.update(feeRef, feeUpdate);
      }

      t.set(db.collection("audit_logs").doc(), {
        action: "refundProcessed",
        by: "razorpayWebhook",
        target: pay.studentUid || "",
        feeId: pay.feeId || null,
        paymentId: razorpayPaymentId,
        refundId,
        amountPaise: refundAmountPaise,
        at: nowTs
      });

      return {
        status: "processed",
        alreadyProcessed: false,
        studentUid: pay.studentUid || "",
        title: pay.title || "Tuition Fee",
        amountPaise: refundAmountPaise
      };
    }

    // refund.failed
    if (existingRefund && (existingRefund.status === "processed" || existingRefund.status === "failed")) {
      return {alreadyProcessed: true, status: existingRefund.status};
    }

    const reason = String(refundEntity.error_description || refundEntity.status || "Refund failed").slice(0, 200);
    t.set(
      refundRef,
      {
        refundId,
        paymentId: razorpayPaymentId,
        feeId: pay.feeId || null,
        studentUid: pay.studentUid || "",
        studentName: pay.studentName || "",
        classId: pay.classId || null,
        amountPaise: refundAmountPaise,
        currency: "INR",
        status: "failed",
        appliedToTotals: existingRefund ? Boolean(existingRefund.appliedToTotals) : false,
        failureReason: reason,
        updatedAt: nowTs
      },
      {merge: true}
    );

    if (pay.refundStatus !== "full" && pay.refundStatus !== "partial") {
      t.update(payRef, {refundStatus: "failed", latestRefundId: refundId, updatedAt: nowTs});
    }
    if (feeSnap && feeSnap.exists && feeSnap.data().refundStatus !== "full" && feeSnap.data().refundStatus !== "partial") {
      t.update(feeRef, {refundStatus: "failed", updatedAt: nowTs});
    }
    t.set(db.collection("audit_logs").doc(), {
      action: "refundFailed",
      by: "razorpayWebhook",
      target: pay.studentUid || "",
      feeId: pay.feeId || null,
      paymentId: razorpayPaymentId,
      refundId,
      reason,
      at: nowTs
    });

    return {
      status: "failed",
      alreadyProcessed: false,
      studentUid: pay.studentUid || "",
      title: pay.title || "Tuition Fee"
    };
  });

  if (!txResult.alreadyProcessed && txResult.studentUid) {
    if (txResult.status === "processed") {
      await sendUserNotifications({
        uids: [txResult.studentUid],
        type: "refund_processed",
        title: `Refund processed: ${txResult.title}`,
        body: `Rs ${Math.round(txResult.amountPaise / 100).toLocaleString("en-IN")} refund has been processed.`,
        linkHash: "#family"
      });
    } else if (txResult.status === "failed") {
      await sendUserNotifications({
        uids: [txResult.studentUid],
        type: "refund_failed",
        title: `Refund failed: ${txResult.title}`,
        body: "Your fee refund attempt did not complete. Contact your centre teacher for assistance.",
        linkHash: "#family"
      });
    }
  }

  return {statusCode: 200, body: {ok: true, refundStatus: txResult.status, alreadyProcessed: txResult.alreadyProcessed}};
}

const SUPPORTED_WEBHOOK_EVENTS = new Set([
  "payment.captured",
  "order.paid",
  "payment.failed",
  "refund.created",
  "refund.processed",
  "refund.failed"
]);

exports.razorpayWebhook = onRequest(
  {...opts, secrets: [RAZORPAY_WEBHOOK_SECRET_SECRET]},
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).json({ok: false, error: "Method not allowed"});
      return;
    }

    const webhookSecret = readSecret(RAZORPAY_WEBHOOK_SECRET_SECRET, "RAZORPAY_WEBHOOK_SECRET");
    if (!webhookSecret) {
      res.status(503).json({ok: false, error: "Webhook secret not configured"});
      return;
    }

    if (!Buffer.isBuffer(req.rawBody) || req.rawBody.length === 0) {
      res.status(400).json({ok: false, error: "Raw request body is required"});
      return;
    }

    const sig = req.get("x-razorpay-signature") || "";
    const expectedSig = crypto
      .createHmac("sha256", webhookSecret)
      .update(req.rawBody)
      .digest("hex");

    if (!timingSafeHexEqual(sig, expectedSig)) {
      res.status(400).json({ok: false, error: "Invalid webhook signature"});
      return;
    }

    let event;
    try {
      event = isPlainObject(req.body) ? req.body : JSON.parse(req.rawBody.toString("utf8"));
    } catch {
      res.status(400).json({ok: false, error: "Malformed JSON webhook body"});
      return;
    }

    const eventName = typeof event.event === "string" ? event.event : "";
    if (!SUPPORTED_WEBHOOK_EVENTS.has(eventName)) {
      res.status(200).json({ok: true, ignored: true, event: eventName});
      return;
    }

    const rawEventId = (req.get("x-razorpay-event-id") || "").trim();
    const eventDocId = rawEventId
      ? (/^[A-Za-z0-9_.-]{1,128}$/.test(rawEventId) ? rawEventId : `evt_${hashIdentifier(rawEventId)}`)
      : null;
    const eventRef = eventDocId ? db.doc(`razorpay_events/${eventDocId}`) : null;

    if (eventRef) {
      const claim = await db.runTransaction(async (t) => {
        const snap = await t.get(eventRef);
        if (snap.exists) {
          const data = snap.data();
          if (data.status === "processed") {
            return {duplicate: true, outcome: data.outcome || null};
          }
          const updMs = data.updatedAt && typeof data.updatedAt.toMillis === "function" ? data.updatedAt.toMillis() : 0;
          if (data.status === "processing" && Date.now() - updMs < 30_000) {
            return {duplicate: true, outcome: data.outcome || null};
          }
        }
        t.set(eventRef, {
          eventId: rawEventId,
          event: eventName,
          status: "processing",
          updatedAt: serverTimestamp()
        });
        return {duplicate: false};
      });

      if (claim.duplicate) {
        res.status(200).json({
          ok: true,
          duplicateEvent: true,
          alreadyPaid: claim.outcome ? Boolean(claim.outcome.alreadyPaid) : undefined,
          receiptNumber: claim.outcome ? claim.outcome.receiptNumber : undefined
        });
        return;
      }
    }

    const markEventDone = async (outcome) => {
      if (!eventRef) return;
      await eventRef.set(
        {
          eventId: rawEventId,
          event: eventName,
          status: "processed",
          outcome,
          processedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        },
        {merge: true}
      );
    };

    const markEventError = async (msg) => {
      if (!eventRef) return;
      await eventRef
        .set(
          {
            status: "error",
            errorMessage: String(msg || "failed").slice(0, 200),
            updatedAt: serverTimestamp()
          },
          {merge: true}
        )
        .catch(() => {});
    };

    try {
      const paymentEntity = event.payload && event.payload.payment && event.payload.payment.entity;
      const orderEntity = event.payload && event.payload.order && event.payload.order.entity;
      const refundEntity = event.payload && event.payload.refund && event.payload.refund.entity;

      if (eventName === "refund.created" || eventName === "refund.processed" || eventName === "refund.failed") {
        const refOut = await handleRefundWebhook({eventName, refundEntity, paymentEntity});
        if (refOut.statusCode >= 500) {
          await markEventError(refOut.body && refOut.body.error);
        } else {
          await markEventDone(refOut.body);
        }
        res.status(refOut.statusCode).json(refOut.body);
        return;
      }

      const razorpayPaymentId = paymentEntity && typeof paymentEntity.id === "string" ? paymentEntity.id.trim() : "";
      const razorpayOrderId =
        (paymentEntity && typeof paymentEntity.order_id === "string" && paymentEntity.order_id.trim()) ||
        (orderEntity && typeof orderEntity.id === "string" && orderEntity.id.trim()) ||
        "";
      const noteFeeId =
        (paymentEntity && paymentEntity.notes && paymentEntity.notes.feeId) ||
        (orderEntity && orderEntity.notes && orderEntity.notes.feeId);

      if (!razorpayPaymentId || !razorpayOrderId) {
        const errBody = {ok: false, error: "Missing payment/order identifiers"};
        await markEventDone(errBody);
        res.status(400).json(errBody);
        return;
      }

      const feeId = await resolveFeeIdForWebhook({noteFeeId, razorpayOrderId, razorpayPaymentId});
      if (!feeId) {
        const errBody = {ok: false, error: "Matching fee record not found"};
        await markEventDone(errBody);
        res.status(404).json(errBody);
        return;
      }

      if (eventName === "payment.failed") {
        const failRes = await handlePaymentFailedWebhook({
          feeId,
          razorpayOrderId,
          razorpayPaymentId,
          paymentEntity: paymentEntity || {}
        });
        const body = {ok: true, event: eventName, ...failRes};
        await markEventDone(body);
        res.status(200).json(body);
        return;
      }

      // payment.captured or order.paid
      const capturedAmount =
        paymentEntity && typeof paymentEntity.amount === "number" ? paymentEntity.amount : null;
      const capturedCurrency =
        paymentEntity && typeof paymentEntity.currency === "string" ? paymentEntity.currency : null;

      const result = await markFeePaidFromRazorpay({
        feeId,
        razorpayOrderId,
        razorpayPaymentId,
        source: "razorpayWebhook",
        actorUid: "razorpayWebhook",
        expectedAmountPaise: capturedAmount,
        expectedCurrency: capturedCurrency
      });

      const okBody = {
        ok: true,
        alreadyPaid: result.alreadyPaid,
        receiptNumber: result.receiptNumber
      };
      await markEventDone(okBody);
      res.status(200).json(okBody);
    } catch (err) {
      if (err instanceof HttpsError && err.code === "failed-precondition") {
        const body = {ok: false, error: err.message};
        await markEventDone(body);
        res.status(400).json(body);
        return;
      }
      await markEventError(err && err.message);
      logger.error("razorpayWebhook error", {message: err && err.message, eventName});
      res.status(500).json({ok: false, error: "Webhook processing failed"});
    }
  }
);

async function runFeeReminders(todayStr, actorUid = "scheduler") {
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const snap = await db
    .collection("fee_records")
    .where("status", "in", ["pending", "overdue"])
    .get();

  let sent = 0;
  let skipped = 0;
  let markedOverdue = 0;

  for (const docSnap of snap.docs) {
    const fee = docSnap.data();
    const dueStr = parseDateStr(fee.dueDate);
    if (!dueStr) continue;
    const dueMs = Date.parse(`${dueStr}T00:00:00Z`);
    const diffDays = Math.round((dueMs - todayMs) / 86400000);

    if (diffDays < 0 && fee.status === "pending") {
      await docSnap.ref.update({status: "overdue", updatedAt: serverTimestamp()});
      markedOverdue += 1;
    }

    let reminderType = null;
    if (diffDays === 3) reminderType = "upcoming_3d";
    else if (diffDays === 0) reminderType = "due_today";
    else if (diffDays < 0 && Math.abs(diffDays) % 3 === 0) reminderType = "overdue_3d";

    if (!reminderType) continue;

    const remId = `${docSnap.id}_${reminderType}_${todayStr}`;
    const remRef = db.doc(`fee_reminders/${remId}`);

    const created = await db.runTransaction(async (t) => {
      const existing = await t.get(remRef);
      if (existing.exists) return false;
      t.set(remRef, {
        feeId: docSnap.id,
        studentUid: fee.studentUid,
        studentName: fee.studentName || "",
        title: fee.title || "",
        amountPaise: fee.amountPaise,
        dueDate: dueStr,
        type: reminderType,
        date: todayStr,
        triggeredBy: actorUid,
        sentAt: serverTimestamp()
      });
      return true;
    });

    if (!created) {
      skipped += 1;
      continue;
    }

    const rupees = Math.round(Number(fee.amountPaise || 0) / 100).toLocaleString("en-IN");
    const msg =
      reminderType === "upcoming_3d"
        ? `Reminder: ${fee.title} (Rs ${rupees}) is due in 3 days (${dueStr}).`
        : reminderType === "due_today"
          ? `Due today: ${fee.title} (Rs ${rupees}) is due today (${dueStr}).`
          : `Overdue: ${fee.title} (Rs ${rupees}) was due on ${dueStr}. Please pay soon.`;

    await sendUserNotifications({
      uids: [fee.studentUid],
      type: "fee_reminder",
      title: reminderType === "overdue_3d" ? `Overdue fee: ${fee.title}` : `Fee due: ${fee.title}`,
      body: msg,
      linkHash: "#fees"
    });
    sent += 1;
  }

  return {ok: true, date: todayStr, sent, skipped, markedOverdue};
}

exports.sendFeeReminders = onSchedule(
  {
    region: "asia-south1",
    schedule: "0 9 * * *",
    timeZone: "Asia/Kolkata"
  },
  async () => {
    const todayStr = getIstDateStr();
    const res = await runFeeReminders(todayStr, "scheduler");
    logger.info("Daily fee reminders complete", res);
  }
);

exports.triggerFeeReminders = onCall(opts, async (req) => {
  const {uid} = await requireActiveUser(req, "teacher");
  const dateOverride = req.data && parseDateStr(req.data.date);
  const todayStr = dateOverride || getIstDateStr();
  return runFeeReminders(todayStr, uid);
});
