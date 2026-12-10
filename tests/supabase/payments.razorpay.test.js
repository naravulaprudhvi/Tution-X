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

const mem = createMemorySupabase(
  {
    profiles: [
      {id: TEACHER_UID, role: "teacher", name: "Teacher", email: "t@test.com", active: true},
      {id: STU1_UID, role: "student", name: "Stu 1", email: "s1@test.com", class_id: 5, active: true},
      {id: STU2_UID, role: "student", name: "Stu 2", email: "s2@test.com", class_id: 8, active: true}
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
      }
    ]
  },
  {
    "tok-s1": {id: STU1_UID, email: "s1@test.com", app_metadata: {role: "student", classId: 5}},
    "tok-s2": {id: STU2_UID, email: "s2@test.com", app_metadata: {role: "student", classId: 8}},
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
    // Student passes spoofed amountPaise: 100 — backend MUST use 250000 from Supabase
    const ok = await postRpc("createPaymentOrder", {feeId: "fee_s1_pending", amountPaise: 100}, "tok-s1");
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
    // Ignores spoofed client amountPaise and enforces 180000 paise from fee_records
    const res = await postRpc("createPaymentQr", {feeId: "fee_s1_qr", amountPaise: 100}, "tok-s1");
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
