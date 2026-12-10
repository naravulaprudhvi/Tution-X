const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const {createMemorySupabase} = require("./mockSupabase");

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_ANON_KEY = "anon-public-test-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret-test-key-never-expose";
process.env.RAZORPAY_KEY_ID = "rzp_test_unit_key";
process.env.RAZORPAY_KEY_SECRET = "rzp_unit_secret_123";
process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_unit_secret_123";
process.env.CRON_SECRET = "cron_secret_token_32chars_min";

const TEACHER_UID = "30000000-0000-4000-a000-000000000001";
const STU1_UID = "30000000-0000-4000-a000-000000000002";
const STU2_UID = "30000000-0000-4000-a000-000000000003";
const PARENT1_UID = "30000000-0000-4000-a000-000000000004";
const PARENT2_UID = "30000000-0000-4000-a000-000000000005";

const mem = createMemorySupabase(
  {
    profiles: [
      {id: TEACHER_UID, role: "teacher", name: "Teacher", email: "t@test.com", active: true},
      {id: STU1_UID, role: "student", name: "Stu 1", email: "s1@test.com", class_id: 5, active: true},
      {id: STU2_UID, role: "student", name: "Stu 2", email: "s2@test.com", class_id: 8, active: true},
      {id: PARENT1_UID, role: "parent", name: "Linked Parent", email: "p1@test.com", active: true},
      {id: PARENT2_UID, role: "parent", name: "Unlinked Parent", email: "p2@test.com", active: true}
    ],
    parent_children: [
      {parent_id: PARENT1_UID, student_id: STU1_UID}
    ],
    fee_records: [
      {
        id: "fee_s1_pending",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "April Tuition",
        amount_paise: 250000,
        paid_paise: 0,
        due_date: "2026-12-20",
        status: "pending"
      },
      {
        id: "fee_s1_invalid_amt",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "Zero Fee",
        amount_paise: 50,
        paid_paise: 0,
        due_date: "2026-12-20",
        status: "pending"
      },
      {
        id: "fee_s1_fail",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "May Tuition",
        amount_paise: 120000,
        paid_paise: 0,
        due_date: "2026-12-25",
        status: "pending",
        razorpay_order_id: "order_fail_case"
      },
      {
        id: "fee_s2_pending",
        student_uid: STU2_UID,
        student_name: "Stu 2",
        class_id: 8,
        title: "Class 8 Fee",
        amount_paise: 300000,
        paid_paise: 0,
        due_date: "2026-12-20",
        status: "pending"
      },
      {
        id: "fee_s1_qr",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "Science Lab QR Fee",
        amount_paise: 180000,
        paid_paise: 0,
        due_date: "2026-12-28",
        status: "pending"
      },
      {
        id: "fee_s1_qr_wh",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "Library QR Fee",
        amount_paise: 90000,
        paid_paise: 0,
        due_date: "2026-12-29",
        status: "pending"
      },
      {
        id: "fee_s1_partial",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "Annual Tuition Fee",
        amount_paise: 1000000,
        paid_paise: 0,
        due_date: new Date().toISOString().slice(0, 10),
        status: "pending"
      },
      {
        id: "fee_s1_race",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "Concurrent Fee",
        amount_paise: 1000000,
        paid_paise: 0,
        due_date: "2026-12-30",
        status: "pending"
      },
      {
        id: "fee_s1_cross_race",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "Cross-Instance Race Fee",
        amount_paise: 1000000,
        paid_paise: 0,
        due_date: "2026-12-30",
        status: "pending"
      },
      {
        id: "fee_s1_offline_race",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "Offline vs QR Race Fee",
        amount_paise: 500000,
        paid_paise: 0,
        due_date: "2026-12-30",
        status: "pending"
      },
      {
        id: "fee_s1_qr_race",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "QR Webhook + Poll Race Fee",
        amount_paise: 1000000,
        paid_paise: 0,
        due_date: "2026-12-30",
        status: "pending"
      },
      {
        id: "fee_s1_one_rupee",
        student_uid: STU1_UID,
        student_name: "Stu 1",
        class_id: 5,
        title: "Minimum Re 1 Fee",
        amount_paise: 50000,
        paid_paise: 0,
        due_date: "2026-12-30",
        status: "pending"
      }
    ]
  },
  {
    "tok-s1": {id: STU1_UID, email: "s1@test.com", app_metadata: {role: "student", classId: 5}},
    "tok-s2": {id: STU2_UID, email: "s2@test.com", app_metadata: {role: "student", classId: 8}},
    "tok-p1": {id: PARENT1_UID, email: "p1@test.com", app_metadata: {role: "parent"}},
    "tok-p2": {id: PARENT2_UID, email: "p2@test.com", app_metadata: {role: "parent"}},
    "tok-t": {id: TEACHER_UID, email: "t@test.com", app_metadata: {role: "teacher"}}
  }
);

const supaAdminPath = require.resolve("../../backend/server/supabaseAdmin");
require.cache[supaAdminPath] = {
  id: supaAdminPath,
  filename: supaAdminPath,
  loaded: true,
  exports: {getSupabaseAdmin: () => mem}
};

const {handleRequest} = require("../../backend/server/app");
const vercelIndex = require("../../api/index");
const vercelHealth = require("../../api/health");
const vercelPublicConfig = require("../../api/public-config");
const vercelCron = require("../../api/cron/fee-reminders");
const vercelWebhook = require("../../api/webhooks/razorpay");

let server;
let baseUrl;

test.before(async () => {
  server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function postRpc(fnName, data, token = "") {
  const headers = {"Content-Type": "application/json"};
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(`${baseUrl}/api/rpc/${fnName}`, {
    method: "POST",
    headers,
    body: JSON.stringify({data})
  });
  return {status: resp.status, json: await resp.json()};
}

test("Vercel handlers disable bodyParser and handle all rewritten routes + direct webhook entrypoint", async () => {
  assert.equal(vercelIndex.config?.api?.bodyParser, false);
  assert.equal(vercelWebhook.config?.api?.bodyParser, false);

  const h = await fetch(`${baseUrl}/api/index?__tx_path=health`);
  assert.equal(h.status, 200);
  assert.equal((await h.json()).ok, true);

  const pub = await fetch(`${baseUrl}/api/index?__tx_path=public-config`);
  assert.equal(pub.status, 200);
  const pubJson = await pub.json();
  assert.equal(pubJson.supabaseUrl, "https://example.supabase.co");

  const rwUnauth = await fetch(`${baseUrl}/api/index?__tx_path=rpc/createPaymentOrder`, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({data: {feeId: "fee_s1_pending"}})
  });
  assert.equal(rwUnauth.status, 401);

  const cronUnauth = await fetch(`${baseUrl}/api/index?__tx_path=cron/fee-reminders`, {method: "POST"});
  assert.equal(cronUnauth.status, 401);

  // Also execute the exported Vercel handlers directly over real HTTP streams
  const runHandler = async (handler, urlPath, init = {}) => {
    const s = http.createServer((req, res) => handler(req, res));
    await new Promise((r) => s.listen(0, "127.0.0.1", r));
    try {
      const p = s.address().port;
      return await fetch(`http://127.0.0.1:${p}${urlPath}`, init);
    } finally {
      await new Promise((r) => s.close(r));
    }
  };

  const rHealth = await runHandler(vercelHealth, "/api/health");
  assert.equal(rHealth.status, 200);
  assert.equal((await rHealth.json()).ok, true);

  const rCfg = await runHandler(vercelPublicConfig, "/api/public-config");
  assert.equal(rCfg.status, 200);
  assert.equal((await rCfg.json()).supabaseUrl, "https://example.supabase.co");

  const rCron = await runHandler(vercelCron, "/api/cron/fee-reminders", {method: "POST"});
  assert.equal(rCron.status, 401);

  const rIdx = await runHandler(vercelIndex, "/api/index?__tx_path=rpc/createPaymentOrder", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({data: {feeId: "fee_s1_pending"}})
  });
  assert.equal(rIdx.status, 401);

  const whBody = JSON.stringify({event: "payment.failed", payload: {payment: {entity: {id: "pay_x", order_id: "order_fail_case"}}}});
  const badWh = await runHandler(vercelWebhook, "/api/webhooks/razorpay", {
    method: "POST",
    headers: {"Content-Type": "application/json", "X-Razorpay-Signature": "bad"},
    body: whBody
  });
  assert.equal(badWh.status, 400);
});

test("createPaymentOrder validates auth, ownership, and DB amount (ignores browser amount)", async () => {
  const unauth = await postRpc("createPaymentOrder", {feeId: "fee_s1_pending"});
  assert.equal(unauth.status, 401);

  const otherStu = await postRpc("createPaymentOrder", {feeId: "fee_s2_pending"}, "tok-s1");
  assert.equal(otherStu.status, 403);

  const badAmt = await postRpc("createPaymentOrder", {feeId: "fee_s1_invalid_amt"}, "tok-s1");
  assert.equal(badAmt.status, 400);

  const origFetch = global.fetch;
  let rzpOrderPayload = null;
  global.fetch = async (url, opts) => {
    if (String(url).startsWith("https://api.razorpay.com/v1/orders")) {
      rzpOrderPayload = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        async json() {
          return {id: "order_rzp_live_1", amount: rzpOrderPayload.amount, currency: "INR"};
        }
      };
    }
    return origFetch(url, opts);
  };

  try {
    // Excessive amount > outstanding balance must be rejected
    const tooHigh = await postRpc("createPaymentOrder", {feeId: "fee_s1_pending", amountPaise: 300000}, "tok-s1");
    assert.equal(tooHigh.status, 400);

    // Below Rs 1 minimum (99 paise) must be rejected
    const tooLow = await postRpc("createPaymentOrder", {feeId: "fee_s1_pending", amountPaise: 99}, "tok-s1");
    assert.equal(tooLow.status, 400);

    // Omitting amountPaise defaults cleanly to full outstanding balance (250000)
    const ok = await postRpc("createPaymentOrder", {feeId: "fee_s1_pending"}, "tok-s1");
    assert.equal(ok.status, 200);
    assert.equal(ok.json.data.orderId, "order_rzp_live_1");
    assert.equal(ok.json.data.amountPaise, 250000);
    assert.equal(rzpOrderPayload.amount, 250000);
  } finally {
    global.fetch = origFetch;
  }
});

test("verifyPayment verifies HMAC signature, fetches Razorpay payment status, prevents duplicate records, and webhook handles failure/refunds", async () => {
  const orderId = "order_rzp_live_1";
  const payId = "pay_rzp_live_1";
  const validSig = crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${payId}`)
    .digest("hex");

  // Reject invalid signature
  const badSig = await postRpc(
    "verifyPayment",
    {feeId: "fee_s1_pending", razorpayOrderId: orderId, razorpayPaymentId: payId, razorpaySignature: "invalid"},
    "tok-s1"
  );
  assert.equal(badSig.status, 403);

  const origFetch = global.fetch;
  let mockRzpStatus = "authorized";
  global.fetch = async (url, opts) => {
    if (String(url).startsWith("https://api.razorpay.com/v1/payments/")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {id: payId, order_id: orderId, amount: 250000, currency: "INR", status: mockRzpStatus};
        }
      };
    }
    return origFetch(url, opts);
  };

  try {
    // Authorized (not yet captured) MUST be rejected and NEVER mark fee as paid
    const authOnlyVer = await postRpc(
      "verifyPayment",
      {feeId: "fee_s1_pending", razorpayOrderId: orderId, razorpayPaymentId: payId, razorpaySignature: validSig},
      "tok-s1"
    );
    assert.equal(authOnlyVer.status, 400);
    assert.equal(mem.tables.get("fee_records").find((f) => f.id === "fee_s1_pending").status, "pending");

    mockRzpStatus = "captured";
    const okVer = await postRpc(
      "verifyPayment",
      {feeId: "fee_s1_pending", razorpayOrderId: orderId, razorpayPaymentId: payId, razorpaySignature: validSig},
      "tok-s1"
    );
    assert.equal(okVer.status, 200);
    assert.equal(okVer.json.data.paymentId, payId);
    assert.equal(okVer.json.data.alreadyPaid, false);

    // Duplicate callback does NOT create second payment record
    const dupVer = await postRpc(
      "verifyPayment",
      {feeId: "fee_s1_pending", razorpayOrderId: orderId, razorpayPaymentId: payId, razorpaySignature: validSig},
      "tok-s1"
    );
    assert.equal(dupVer.status, 200);
    assert.equal(dupVer.json.data.alreadyPaid, true);
    assert.equal(mem.tables.get("fee_payments").filter((p) => p.id === payId).length, 1);
  } finally {
    global.fetch = origFetch;
  }

  // Webhook: payment.failed MUST NOT mark fee as paid
  const failBody = JSON.stringify({
    event: "payment.failed",
    payload: {
      payment: {
        entity: {
          id: "pay_failed_1",
          order_id: "order_fail_case",
          error_code: "BAD_REQUEST_ERROR",
          error_description: "Payment cancelled",
          notes: {feeId: "fee_s1_fail"}
        }
      }
    }
  });
  const failSig = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(failBody).digest("hex");
  const failResp = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Razorpay-Signature": failSig,
      "X-Razorpay-Event-Id": "evt_fail_1"
    },
    body: failBody
  });
  assert.equal(failResp.status, 200);
  const failedFee = mem.tables.get("fee_records").find((f) => f.id === "fee_s1_fail");
  assert.equal(failedFee.status, "pending");
  assert.equal(mem.tables.get("payment_failures").length, 1);

  // Webhook: refund.processed updates refund status without deleting payment history
  const refBody = JSON.stringify({
    event: "refund.processed",
    payload: {
      refund: {
        entity: {
          id: "rfnd_1",
          payment_id: payId,
          amount: 250000
        }
      }
    }
  });
  const refSig = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(refBody).digest("hex");
  const refResp = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Razorpay-Signature": refSig,
      "X-Razorpay-Event-Id": "evt_ref_1"
    },
    body: refBody
  });
  assert.equal(refResp.status, 200);
  const refundedFee = mem.tables.get("fee_records").find((f) => f.id === "fee_s1_pending");
  const origPaymentRow = mem.tables.get("fee_payments").find((p) => p.id === payId);
  assert.equal(refundedFee.status, "refunded");
  assert.equal(origPaymentRow.refund_status, "full");
  assert.equal(origPaymentRow.amount_paise, 250000);
});

test("createPaymentQr, checkPaymentQrStatus, and qr_code.credited webhook handle expiry, ownership, authorized-only, and captured settlement", async () => {
  const unauthQr = await postRpc("createPaymentQr", {feeId: "fee_s1_qr"});
  assert.equal(unauthQr.status, 401);

  const otherQr = await postRpc("createPaymentQr", {feeId: "fee_s2_pending"}, "tok-s1");
  assert.equal(otherQr.status, 403);

  const origFetch = global.fetch;
  let createdQrPayload = null;
  let mockQrState = "active";
  let mockQrCloseBy = Math.floor(Date.now() / 1000) + 900;
  let mockQrNotes = {feeId: "fee_s1_qr", studentUid: STU1_UID};
  let mockQrPayments = [];

  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u === "https://api.razorpay.com/v1/payments/qr_codes") {
      createdQrPayload = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            id: "qr_test_101",
            status: "active",
            type: "upi_qr",
            image_url: "https://rzp.io/i/mock_qr_png",
            payment_amount: createdQrPayload.payment_amount,
            close_by: createdQrPayload.close_by
          };
        }
      };
    }
    if (u === "https://rzp.io/i/mock_qr_png") {
      return {
        ok: true,
        status: 200,
        headers: {get: (k) => (k.toLowerCase() === "content-type" ? "image/png" : null)},
        async arrayBuffer() {
          return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]).buffer;
        }
      };
    }
    if (u === "https://api.razorpay.com/v1/payments/qr_codes/qr_test_101") {
      return {
        ok: true,
        status: 200,
        async json() {
          return {id: "qr_test_101", status: mockQrState, close_by: mockQrCloseBy, notes: mockQrNotes};
        }
      };
    }
    if (u === "https://api.razorpay.com/v1/payments/qr_codes/qr_test_101/payments") {
      return {
        ok: true,
        status: 200,
        async json() {
          return {items: mockQrPayments};
        }
      };
    }
    return origFetch(url, opts);
  };

  try {
    // Rejects amounts below Rs 1 (100 paise) or above outstanding balance (180000 paise)
    const tooSmallQr = await postRpc("createPaymentQr", {feeId: "fee_s1_qr", amountPaise: 50}, "tok-s1");
    assert.equal(tooSmallQr.status, 400);
    const tooLargeQr = await postRpc("createPaymentQr", {feeId: "fee_s1_qr", amountPaise: 500000}, "tok-s1");
    assert.equal(tooLargeQr.status, 400);

    // Defaults to remaining outstanding balance (180000 paise from fee_records) when omitted
    const res = await postRpc("createPaymentQr", {feeId: "fee_s1_qr"}, "tok-s1");
    assert.equal(res.status, 200);
    assert.equal(res.json.data.qrId, "qr_test_101");
    assert.equal(res.json.data.amountPaise, 180000);
    assert.equal(res.json.data.isTestMode, true);
    assert.match(res.json.data.imageUrl, /^data:image\/png;base64,/);
    assert.equal(createdQrPayload.type, "upi_qr");
    assert.equal(createdQrPayload.usage, "single_use");
    assert.equal(createdQrPayload.fixed_amount, true);
    assert.equal(createdQrPayload.payment_amount, 180000);

    // Mismatched QR notes cannot unlock another student's/fee's payment
    mockQrNotes = {feeId: "fee_s2_pending", studentUid: STU2_UID};
    const mismatch = await postRpc("checkPaymentQrStatus", {feeId: "fee_s1_qr", qrId: "qr_test_101"}, "tok-s1");
    assert.equal(mismatch.status, 403);
    mockQrNotes = {feeId: "fee_s1_qr", studentUid: STU1_UID};

    // Authorized-only payment must NOT mark fee paid
    mockQrPayments = [{id: "pay_qr_auth", order_id: "order_qr_1", amount: 180000, currency: "INR", status: "authorized"}];
    const authRes = await postRpc("checkPaymentQrStatus", {feeId: "fee_s1_qr", qrId: "qr_test_101"}, "tok-s1");
    assert.equal(authRes.status, 200);
    assert.equal(authRes.json.data.status, "active");
    assert.equal(authRes.json.data.hasAuthorizedOnly, true);
    assert.equal(mem.tables.get("fee_records").find((f) => f.id === "fee_s1_qr").status, "pending");

    // Expired QR reports expired cleanly
    mockQrPayments = [];
    mockQrState = "closed";
    const expRes = await postRpc("checkPaymentQrStatus", {feeId: "fee_s1_qr", qrId: "qr_test_101"}, "tok-s1");
    assert.equal(expRes.status, 200);
    assert.equal(expRes.json.data.status, "expired");

    // Captured payment settles fee and creates 1 payment row idempotently
    mockQrState = "closed";
    mockQrPayments = [{id: "pay_qr_cap_1", order_id: "order_qr_cap_1", amount: 180000, currency: "INR", status: "captured"}];
    const paidRes = await postRpc("checkPaymentQrStatus", {feeId: "fee_s1_qr", qrId: "qr_test_101"}, "tok-s1");
    assert.equal(paidRes.status, 200);
    assert.equal(paidRes.json.data.status, "paid");
    assert.equal(paidRes.json.data.paymentId, "pay_qr_cap_1");
    assert.equal(mem.tables.get("fee_records").find((f) => f.id === "fee_s1_qr").status, "paid");

    // Repeat poll returns paid without duplicating payment row
    const dupPoll = await postRpc("checkPaymentQrStatus", {feeId: "fee_s1_qr", qrId: "qr_test_101"}, "tok-s1");
    assert.equal(dupPoll.status, 200);
    assert.equal(dupPoll.json.data.alreadyPaid, true);
    assert.equal(mem.tables.get("fee_payments").filter((p) => p.id === "pay_qr_cap_1").length, 1);
  } finally {
    global.fetch = origFetch;
  }

  // Webhook: qr_code.credited (authorized rejected, captured settles fee idempotently)
  const uncapturedQrEvt = JSON.stringify({
    event: "qr_code.credited",
    payload: {
      qr_code: {entity: {id: "qr_wh_1", notes: {feeId: "fee_s1_qr_wh"}}},
      payment: {entity: {id: "pay_qr_wh_auth", order_id: "order_qr_wh_1", amount: 90000, currency: "INR", status: "authorized"}}
    }
  });
  const uncapSig = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(uncapturedQrEvt).digest("hex");
  const uncapResp = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
    method: "POST",
    headers: {"Content-Type": "application/json", "X-Razorpay-Signature": uncapSig, "X-Razorpay-Event-Id": "evt_qr_auth"},
    body: uncapturedQrEvt
  });
  assert.equal(uncapResp.status, 400);
  assert.equal(mem.tables.get("fee_records").find((f) => f.id === "fee_s1_qr_wh").status, "pending");

  const capQrEvt = JSON.stringify({
    event: "qr_code.credited",
    payload: {
      qr_code: {entity: {id: "qr_wh_1", notes: {feeId: "fee_s1_qr_wh"}}},
      payment: {entity: {id: "pay_qr_wh_cap", order_id: "order_qr_wh_1", amount: 90000, currency: "INR", status: "captured"}}
    }
  });
  const capSig = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(capQrEvt).digest("hex");
  const capResp = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
    method: "POST",
    headers: {"Content-Type": "application/json", "X-Razorpay-Signature": capSig, "X-Razorpay-Event-Id": "evt_qr_cap"},
    body: capQrEvt
  });
  assert.equal(capResp.status, 200);
  assert.equal(mem.tables.get("fee_records").find((f) => f.id === "fee_s1_qr_wh").status, "paid");
});

test("Flexible partial payments, parent authorization, QR custom amounts, concurrency guard, and reminders", async () => {
  const {runFeeReminders} = require("../../backend/server/handlers/paymentsHandlers");

  // Unlinked parent cannot access or create orders for Stu 1
  const unlinkedRes = await postRpc("createPaymentOrder", {feeId: "fee_s1_partial", amountPaise: 200000}, "tok-p2");
  assert.equal(unlinkedRes.status, 403);

  // Over-balance custom amount rejected on both Checkout and QR
  const overOrder = await postRpc("createPaymentOrder", {feeId: "fee_s1_partial", amountPaise: 1000100}, "tok-p1");
  assert.equal(overOrder.status, 400);
  const overQr = await postRpc("createPaymentQr", {feeId: "fee_s1_partial", amountPaise: 1000100}, "tok-p1");
  assert.equal(overQr.status, 400);

  const origFetch = global.fetch;
  let mockOrderSeq = 0;
  const paymentLookupMap = new Map();
  let lastCreatedQrAmount = 0;
  let mockQrPayments = [];

  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u === "https://api.razorpay.com/v1/orders") {
      const b = JSON.parse(opts.body);
      const oid = `order_part_${++mockOrderSeq}`;
      return {ok: true, status: 200, async json() { return {id: oid, amount: b.amount, currency: "INR"}; }};
    }
    if (u.startsWith("https://api.razorpay.com/v1/payments/") && !u.includes("qr_codes")) {
      const pid = u.split("/").pop();
      const rec = paymentLookupMap.get(pid);
      return rec
        ? {ok: true, status: 200, async json() { return rec; }}
        : {ok: false, status: 404, async json() { return {}; }};
    }
    if (u === "https://api.razorpay.com/v1/payments/qr_codes") {
      const b = JSON.parse(opts.body);
      lastCreatedQrAmount = b.payment_amount;
      return {
        ok: true,
        status: 200,
        async json() { return {id: "qr_part_1", status: "active", type: "upi_qr", image_url: "https://rzp.io/i/part_png", close_by: b.close_by}; }
      };
    }
    if (u === "https://rzp.io/i/part_png") {
      return {
        ok: true,
        status: 200,
        headers: {get: (k) => (k.toLowerCase() === "content-type" ? "image/png" : null)},
        async arrayBuffer() { return Uint8Array.from([137, 80, 78, 71]).buffer; }
      };
    }
    if (u === "https://api.razorpay.com/v1/payments/qr_codes/qr_part_1") {
      return {ok: true, status: 200, async json() { return {id: "qr_part_1", status: "active", close_by: Math.floor(Date.now() / 1000) + 900, notes: {feeId: "fee_s1_partial", studentUid: STU1_UID}}; }};
    }
    if (u === "https://api.razorpay.com/v1/payments/qr_codes/qr_part_1/payments") {
      return {ok: true, status: 200, async json() { return {items: mockQrPayments}; }};
    }
    return origFetch(url, opts);
  };

  try {
    // 1. Linked Parent pays custom Rs 2,000 (200000 paise) via Checkout
    const o1 = await postRpc("createPaymentOrder", {feeId: "fee_s1_partial", amountPaise: 200000}, "tok-p1");
    assert.equal(o1.status, 200);
    assert.equal(o1.json.data.amountPaise, 200000);
    assert.equal(o1.json.data.remainingPaise, 1000000);

    const pid1 = "pay_part_1";
    paymentLookupMap.set(pid1, {id: pid1, order_id: o1.json.data.orderId, amount: 200000, currency: "INR", status: "captured", notes: {feeId: "fee_s1_partial"}});
    const sig1 = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${o1.json.data.orderId}|${pid1}`).digest("hex");
    const v1 = await postRpc("verifyPayment", {feeId: "fee_s1_partial", razorpayOrderId: o1.json.data.orderId, razorpayPaymentId: pid1, razorpaySignature: sig1}, "tok-p1");
    assert.equal(v1.status, 200);
    assert.equal(v1.json.data.paidPaise, 200000);
    assert.equal(v1.json.data.remainingPaise, 800000);
    assert.equal(mem.tables.get("fee_records").find((f) => f.id === "fee_s1_partial").status, "partially_paid");

    // 2. Student pays custom Rs 3,000 (300000 paise) via Scan UPI QR
    const qrRes = await postRpc("createPaymentQr", {feeId: "fee_s1_partial", amountPaise: 300000}, "tok-s1");
    assert.equal(qrRes.status, 200);
    assert.equal(lastCreatedQrAmount, 300000);
    assert.equal(qrRes.json.data.amountPaise, 300000);
    assert.equal(qrRes.json.data.paidPaise, 200000);
    assert.equal(qrRes.json.data.remainingPaise, 800000);

    mockQrPayments = [{id: "pay_part_qr_2", order_id: "order_qr_2", amount: 300000, currency: "INR", status: "captured"}];
    const qrCheck = await postRpc("checkPaymentQrStatus", {feeId: "fee_s1_partial", qrId: "qr_part_1"}, "tok-s1");
    assert.equal(qrCheck.status, 200);
    assert.equal(qrCheck.json.data.status, "partially_paid");
    assert.equal(qrCheck.json.data.paidPaise, 500000);
    assert.equal(qrCheck.json.data.remainingPaise, 500000);

    // Fee reminder sent while partially_paid notifies ONLY remaining Rs 5,000 (500000 paise)
    const todayStr = new Date().toISOString().slice(0, 10);
    await runFeeReminders(todayStr, "test");
    const rem = mem.tables.get("fee_reminders").find((r) => r.fee_id === "fee_s1_partial");
    assert.ok(rem);
    assert.equal(rem.amount_paise, 500000);

    // 3. Final Rs 5,000 (max remaining balance) settles fee to "paid" while preserving all 3 rows in fee_payments
    const o3 = await postRpc("createPaymentOrder", {feeId: "fee_s1_partial", amountPaise: 500000}, "tok-s1");
    assert.equal(o3.status, 200);
    const pid3 = "pay_part_3";
    paymentLookupMap.set(pid3, {id: pid3, order_id: o3.json.data.orderId, amount: 500000, currency: "INR", status: "captured", notes: {feeId: "fee_s1_partial"}});
    const sig3 = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${o3.json.data.orderId}|${pid3}`).digest("hex");
    const v3 = await postRpc("verifyPayment", {feeId: "fee_s1_partial", razorpayOrderId: o3.json.data.orderId, razorpayPaymentId: pid3, razorpaySignature: sig3}, "tok-s1");
    assert.equal(v3.status, 200);
    assert.equal(v3.json.data.paidPaise, 1000000);
    assert.equal(v3.json.data.remainingPaise, 0);
    assert.equal(v3.json.data.feeStatus, "paid");
    assert.equal(mem.tables.get("fee_payments").filter((p) => p.fee_id === "fee_s1_partial").length, 3);

    // Further payments on settled fee must be rejected cleanly
    const extraOrder = await postRpc("createPaymentOrder", {feeId: "fee_s1_partial", amountPaise: 100}, "tok-s1");
    assert.equal(extraOrder.status, 409);

    // 4. Concurrent overpayment protection: two simultaneous Rs 6,000 payments on a Rs 10,000 fee
    const raceOrd = await postRpc("createPaymentOrder", {feeId: "fee_s1_race", amountPaise: 600000}, "tok-s1");
    assert.equal(raceOrd.status, 200);
    const oidR = raceOrd.json.data.orderId;
    const pidR1 = "pay_race_a";
    const pidR2 = "pay_race_b";
    paymentLookupMap.set(pidR1, {id: pidR1, order_id: oidR, amount: 600000, currency: "INR", status: "captured", notes: {feeId: "fee_s1_race"}});
    paymentLookupMap.set(pidR2, {id: pidR2, order_id: oidR, amount: 600000, currency: "INR", status: "captured", notes: {feeId: "fee_s1_race"}});
    const sigR1 = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${oidR}|${pidR1}`).digest("hex");
    const sigR2 = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${oidR}|${pidR2}`).digest("hex");

    const [raceRes1, raceRes2] = await Promise.all([
      postRpc("verifyPayment", {feeId: "fee_s1_race", razorpayOrderId: oidR, razorpayPaymentId: pidR1, razorpaySignature: sigR1}, "tok-s1"),
      postRpc("verifyPayment", {feeId: "fee_s1_race", razorpayOrderId: oidR, razorpayPaymentId: pidR2, razorpaySignature: sigR2}, "tok-s1")
    ]);
    const statuses = [raceRes1.status, raceRes2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
    const raceFee = mem.tables.get("fee_records").find((f) => f.id === "fee_s1_race");
    assert.equal(raceFee.paid_paise, 600000);
    assert.equal(raceFee.status, "partially_paid");
  } finally {
    global.fetch = origFetch;
  }
});

test("Atomic DB settlement serializes simultaneous payments across separate handler instances and prevents duplicates/overpayments", async () => {
  // Spawn a completely separate isolated backend handler module instance (simulating 2 Vercel serverless instances)
  const modIds = [
    "../../backend/server/app",
    "../../backend/server/handlers/paymentsHandlers",
    "../../backend/server/common"
  ].map((p) => require.resolve(p));
  const origPaymentsMod = require("../../backend/server/handlers/paymentsHandlers");
  for (const id of modIds) delete require.cache[id];
  const {handleRequest: handleRequestInstanceB} = require("../../backend/server/app");
  assert.notEqual(require("../../backend/server/handlers/paymentsHandlers"), origPaymentsMod);

  const serverB = http.createServer((req, res) => handleRequestInstanceB(req, res));
  await new Promise((resolve) => serverB.listen(0, "127.0.0.1", resolve));
  const baseUrlB = `http://127.0.0.1:${serverB.address().port}`;

  const postTo = async (targetBase, fnName, data, token = "") => {
    const headers = {"Content-Type": "application/json"};
    if (token) headers.Authorization = `Bearer ${token}`;
    const resp = await fetch(`${targetBase}/api/rpc/${fnName}`, {
      method: "POST",
      headers,
      body: JSON.stringify({data})
    });
    return {status: resp.status, json: await resp.json()};
  };

  const origFetch = global.fetch;
  const payMap = new Map();
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith("https://api.razorpay.com/v1/orders")) {
      const b = JSON.parse(opts.body);
      return {ok: true, status: 200, async json() { return {id: `order_${b.amount}`, amount: b.amount, currency: "INR"}; }};
    }
    if (u.startsWith("https://api.razorpay.com/v1/payments/qr_codes/qr_race_1/payments")) {
      return {ok: true, status: 200, async json() { return {items: [{id: "pay_qr_partial_first", order_id: "order_qr_race_1", amount: 700000, currency: "INR", status: "captured"}]}; }};
    }
    if (u.startsWith("https://api.razorpay.com/v1/payments/qr_codes/qr_race_1")) {
      return {ok: true, status: 200, async json() { return {id: "qr_race_1", status: "active", close_by: Math.floor(Date.now() / 1000) + 900, notes: {feeId: "fee_s1_qr_race", studentUid: STU1_UID}}; }};
    }
    if (u.startsWith("https://api.razorpay.com/v1/payments/qr_codes/qr_off_1/payments")) {
      return {ok: true, status: 200, async json() { return {items: [{id: "pay_qr_off_race", order_id: "order_qr_off_1", amount: 300000, currency: "INR", status: "captured"}]}; }};
    }
    if (u.startsWith("https://api.razorpay.com/v1/payments/qr_codes/qr_off_1")) {
      return {ok: true, status: 200, async json() { return {id: "qr_off_1", status: "active", close_by: Math.floor(Date.now() / 1000) + 900, notes: {feeId: "fee_s1_offline_race", studentUid: STU1_UID}}; }};
    }
    if (u.startsWith("https://api.razorpay.com/v1/payments/")) {
      const pid = decodeURIComponent(u.split("/").pop());
      const item = payMap.get(pid);
      if (item) return {ok: true, status: 200, async json() { return item; }};
    }
    return origFetch(url, opts);
  };

  try {
    // 1. Checkout verifyPayment on Instance A vs Webhook payment.captured on Instance B (two Rs 6,000 payments on Rs 10,000 fee)
    const payA = "pay_cross_1";
    const ordA = "order_cross_1";
    payMap.set(payA, {id: payA, order_id: ordA, amount: 600000, currency: "INR", status: "captured", notes: {feeId: "fee_s1_cross_race"}});
    const sigA = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${ordA}|${payA}`).digest("hex");

    const whBBody = JSON.stringify({
      event: "payment.captured",
      payload: {payment: {entity: {id: "pay_cross_2", order_id: "order_cross_2", amount: 600000, currency: "INR", status: "captured", notes: {feeId: "fee_s1_cross_race"}}}}
    });
    const whBSig = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(whBBody).digest("hex");

    const [resA, resB] = await Promise.all([
      postTo(baseUrl, "verifyPayment", {feeId: "fee_s1_cross_race", razorpayOrderId: ordA, razorpayPaymentId: payA, razorpaySignature: sigA}, "tok-s1"),
      fetch(`${baseUrlB}/api/webhooks/razorpay`, {
        method: "POST",
        headers: {"Content-Type": "application/json", "X-Razorpay-Signature": whBSig, "X-Razorpay-Event-Id": "evt_cross_b"},
        body: whBBody
      }).then(async (r) => ({status: r.status, json: await r.json()}))
    ]);

    assert.deepEqual([resA.status, resB.status].sort((a, b) => a - b), [200, 409]);
    const crossFeeAfter1 = mem.tables.get("fee_records").find((f) => f.id === "fee_s1_cross_race");
    assert.equal(crossFeeAfter1.paid_paise, 600000);
    assert.equal(crossFeeAfter1.status, "partially_paid");
    assert.equal(mem.tables.get("fee_payments").filter((p) => p.fee_id === "fee_s1_cross_race").length, 1);

    // 2. Simultaneous duplicate delivery for the SAME remaining Rs 4,000 payment (verifyPayment on A + payment.captured + order.paid on B)
    const payDup = "pay_cross_dup";
    const ordDup = "order_cross_dup";
    payMap.set(payDup, {id: payDup, order_id: ordDup, amount: 400000, currency: "INR", status: "captured", notes: {feeId: "fee_s1_cross_race"}});
    const sigDup = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${ordDup}|${payDup}`).digest("hex");
    const makeWh = (eventName, eventId) => {
      const body = JSON.stringify({
        event: eventName,
        payload: {
          payment: {entity: {id: payDup, order_id: ordDup, amount: 400000, currency: "INR", status: "captured", notes: {feeId: "fee_s1_cross_race"}}}
        }
      });
      const sig = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest("hex");
      return fetch(`${baseUrlB}/api/webhooks/razorpay`, {
        method: "POST",
        headers: {"Content-Type": "application/json", "X-Razorpay-Signature": sig, "X-Razorpay-Event-Id": eventId},
        body
      }).then(async (r) => ({status: r.status, json: await r.json()}));
    };

    const dupBurst = await Promise.all([
      postTo(baseUrl, "verifyPayment", {feeId: "fee_s1_cross_race", razorpayOrderId: ordDup, razorpayPaymentId: payDup, razorpaySignature: sigDup}, "tok-s1"),
      makeWh("payment.captured", "evt_dup_cap_b"),
      makeWh("order.paid", "evt_dup_ord_b")
    ]);
    assert.deepEqual(dupBurst.map((r) => r.status), [200, 200, 200]);
    const crossFeeAfter2 = mem.tables.get("fee_records").find((f) => f.id === "fee_s1_cross_race");
    assert.equal(crossFeeAfter2.paid_paise, 1000000);
    assert.equal(crossFeeAfter2.status, "paid");
    assert.equal(mem.tables.get("fee_payments").filter((p) => p.id === payDup).length, 1);
    assert.equal(mem.tables.get("fee_payments").filter((p) => p.fee_id === "fee_s1_cross_race").length, 2);

    // 3. Partial refund of the first installment (Rs 6,000) restores status to partially_paid (Rs 4,000 still paid)
    const firstCrossPay = mem.tables.get("fee_payments").find((p) => p.fee_id === "fee_s1_cross_race" && p.id !== payDup);
    const refBody = JSON.stringify({
      event: "refund.processed",
      payload: {refund: {entity: {id: "rfnd_cross_1", payment_id: firstCrossPay.id, amount: 600000}}}
    });
    const refSig = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(refBody).digest("hex");
    const refResp = await fetch(`${baseUrlB}/api/webhooks/razorpay`, {
      method: "POST",
      headers: {"Content-Type": "application/json", "X-Razorpay-Signature": refSig, "X-Razorpay-Event-Id": "evt_ref_cross_1"},
      body: refBody
    });
    assert.equal(refResp.status, 200);
    const crossFeeAfterRef = mem.tables.get("fee_records").find((f) => f.id === "fee_s1_cross_race");
    assert.equal(crossFeeAfterRef.paid_paise, 400000);
    assert.equal(crossFeeAfterRef.status, "partially_paid");

    // 4. Simultaneous Offline Teacher payment (Instance A) vs UPI QR capture poll (Instance B) on Rs 5,000 fee
    const [offRes, qrPollRes] = await Promise.all([
      postTo(baseUrl, "recordOfflinePayment", {feeId: "fee_s1_offline_race", method: "cash", amountPaise: 300000, reference: "CASH-1"}, "tok-t"),
      postTo(baseUrlB, "checkPaymentQrStatus", {feeId: "fee_s1_offline_race", qrId: "qr_off_1"}, "tok-s1")
    ]);
    assert.deepEqual([offRes.status, qrPollRes.status].sort((a, b) => a - b), [200, 409]);
    const offFee = mem.tables.get("fee_records").find((f) => f.id === "fee_s1_offline_race");
    assert.equal(offFee.paid_paise, 300000);
    assert.equal(offFee.status, "partially_paid");

    // 5. QR Webhook settles Rs 7,000 on Rs 10,000 fee (leaving Rs 3,000), then checkPaymentQrStatus poll still resolves idempotently
    const qrWhBody = JSON.stringify({
      event: "qr_code.credited",
      payload: {
        qr_code: {entity: {id: "qr_race_1", notes: {feeId: "fee_s1_qr_race"}}},
        payment: {entity: {id: "pay_qr_partial_first", order_id: "order_qr_race_1", amount: 700000, currency: "INR", status: "captured"}}
      }
    });
    const qrWhSig = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(qrWhBody).digest("hex");
    const qrWhResp = await fetch(`${baseUrlB}/api/webhooks/razorpay`, {
      method: "POST",
      headers: {"Content-Type": "application/json", "X-Razorpay-Signature": qrWhSig, "X-Razorpay-Event-Id": "evt_qr_race_1"},
      body: qrWhBody
    });
    assert.equal(qrWhResp.status, 200);
    const qrPollDup = await postTo(baseUrl, "checkPaymentQrStatus", {feeId: "fee_s1_qr_race", qrId: "qr_race_1"}, "tok-s1");
    assert.equal(qrPollDup.status, 200);
    assert.equal(qrPollDup.json.data.status, "partially_paid");
    assert.equal(qrPollDup.json.data.alreadyPaid, true);
    assert.equal(qrPollDup.json.data.paidPaise, 700000);
    assert.equal(qrPollDup.json.data.remainingPaise, 300000);
    assert.equal(mem.tables.get("fee_payments").filter((p) => p.id === "pay_qr_partial_first").length, 1);

    // 6. Minimum Re 1 (100 paise) payment remains valid for both online order creation and offline settlement
    const minOrder = await postTo(baseUrl, "createPaymentOrder", {feeId: "fee_s1_one_rupee", amountPaise: 100}, "tok-s1");
    assert.equal(minOrder.status, 200);
    assert.equal(minOrder.json.data.amountPaise, 100);
    const minOff = await postTo(baseUrlB, "recordOfflinePayment", {feeId: "fee_s1_one_rupee", method: "upi", amountPaise: 100}, "tok-t");
    assert.equal(minOff.status, 200);
    assert.equal(minOff.json.data.paidPaise, 100);
    assert.equal(minOff.json.data.remainingPaise, 49900);
  } finally {
    global.fetch = origFetch;
    serverB.closeAllConnections?.();
    await new Promise((resolve) => serverB.close(resolve));
  }
});
