process.env.NO_PROXY = process.env.NO_PROXY ? `${process.env.NO_PROXY},127.0.0.1,localhost` : "127.0.0.1,localhost";
process.env.no_proxy = process.env.NO_PROXY;
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-tution-x";

const WEBHOOK_SECRET = "test_wh_secret_9876543210";
const KEY_SECRET = "test_key_secret_9876543210";
process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;

const crypto = require("node:crypto");
const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const admin = require("firebase-admin");
const payments = require("../../backend/functions/lib/payments");

if (!admin.apps.length) {
  admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
}
const db = admin.firestore();

function signRaw(rawBuf, secret = WEBHOOK_SECRET) {
  return crypto.createHmac("sha256", secret).update(rawBuf).digest("hex");
}

async function invokeWebhook({ method = "POST", rawBody, body, headers = {} }) {
  const normalizedHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    normalizedHeaders[k.toLowerCase()] = v;
  }
  const req = {
    method,
    rawBody,
    body,
    get(name) {
      return normalizedHeaders[String(name).toLowerCase()];
    }
  };
  let statusCode = 200;
  let jsonBody = null;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      jsonBody = payload;
      return this;
    }
  };
  await payments.razorpayWebhook(req, res);
  return { status: statusCode, body: jsonBody };
}

describe("Razorpay Webhook (signature, event dedup, payment lifecycle, refunds)", () => {
  const FEE_ID = `wh_fee_${Date.now()}`;
  const ORDER_ID = `order_wh_${Date.now()}`;
  const STUDENT_UID = "wh_student_1";

  beforeEach(async () => {
    await db.doc(`users/${STUDENT_UID}`).set({
      name: "Webhook Student",
      role: "student",
      classId: 5,
      active: true
    });
    await db.doc(`fee_records/${FEE_ID}`).set({
      studentUid: STUDENT_UID,
      studentName: "Webhook Student",
      classId: 5,
      title: "Tuition Fee",
      amountPaise: 150000,
      paidPaise: 0,
      dueDate: "2026-12-20",
      status: "pending",
      razorpayOrderId: ORDER_ID
    });
  });

  it("rejects missing rawBody and invalid X-Razorpay-Signature", async () => {
    const payloadObj = {
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_bad_1", order_id: ORDER_ID, amount: 150000, currency: "INR", notes: { feeId: FEE_ID } } } }
    };
    const noRaw = await invokeWebhook({
      rawBody: undefined,
      body: payloadObj,
      headers: { "x-razorpay-signature": "abc" }
    });
    assert.equal(noRaw.status, 400);

    const rawBuf = Buffer.from(JSON.stringify(payloadObj), "utf8");
    const badSig = await invokeWebhook({
      rawBody: rawBuf,
      body: payloadObj,
      headers: { "x-razorpay-signature": "0".repeat(64) }
    });
    assert.equal(badSig.status, 400);
    assert.equal((await db.doc(`fee_records/${FEE_ID}`).get()).data().status, "pending");
  });

  it("verifies raw body signature, deduplicates x-razorpay-event-id, and avoids double processing between payment.captured and order.paid", async () => {
    const payId = `pay_ok_${Date.now()}`;
    const capObj = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: { id: payId, order_id: ORDER_ID, amount: 150000, currency: "INR", notes: { feeId: FEE_ID } }
        }
      }
    };
    const capRaw = Buffer.from(JSON.stringify(capObj), "utf8");
    const eventId = `evt_cap_${Date.now()}`;

    const first = await invokeWebhook({
      rawBody: capRaw,
      body: capObj,
      headers: {
        "x-razorpay-signature": signRaw(capRaw),
        "x-razorpay-event-id": eventId
      }
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.alreadyPaid, false);
    assert.ok(first.body.receiptNumber);

    const feeDoc = (await db.doc(`fee_records/${FEE_ID}`).get()).data();
    assert.equal(feeDoc.status, "paid");
    assert.equal((await db.doc(`payments/${payId}`).get()).exists, true);
    assert.equal((await db.doc(`razorpay_events/${eventId}`).get()).data().status, "processed");

    // Same x-razorpay-event-id re-delivered -> acknowledged immediately as duplicateEvent
    const dupEvent = await invokeWebhook({
      rawBody: capRaw,
      body: capObj,
      headers: {
        "x-razorpay-signature": signRaw(capRaw),
        "x-razorpay-event-id": eventId
      }
    });
    assert.equal(dupEvent.status, 200);
    assert.equal(dupEvent.body.duplicateEvent, true);

    // Distinct event ID for order.paid of the same payment -> does NOT double-process
    const orderPaidObj = {
      event: "order.paid",
      payload: {
        order: { entity: { id: ORDER_ID, notes: { feeId: FEE_ID } } },
        payment: { entity: { id: payId, order_id: ORDER_ID, amount: 150000, currency: "INR", notes: { feeId: FEE_ID } } }
      }
    };
    const orderRaw = Buffer.from(JSON.stringify(orderPaidObj), "utf8");
    const orderEventId = `evt_order_${Date.now()}`;
    const orderRes = await invokeWebhook({
      rawBody: orderRaw,
      body: orderPaidObj,
      headers: {
        "x-razorpay-signature": signRaw(orderRaw),
        "x-razorpay-event-id": orderEventId
      }
    });
    assert.equal(orderRes.status, 200);
    assert.equal(orderRes.body.alreadyPaid, true);

    const paysForFee = await db.collection("payments").where("feeId", "==", FEE_ID).get();
    assert.equal(paysForFee.size, 1);
  });

  it("handles payment.failed without overwriting paid fees and handles refund.created/processed/failed safely", async () => {
    // 1. Failed payment on pending fee
    const failPayId = `pay_fail_${Date.now()}`;
    const failObj = {
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: failPayId,
            order_id: ORDER_ID,
            error_code: "GATEWAY_ERROR",
            error_description: "Bank timeout",
            notes: { feeId: FEE_ID }
          }
        }
      }
    };
    const failRaw = Buffer.from(JSON.stringify(failObj), "utf8");
    const failRes = await invokeWebhook({
      rawBody: failRaw,
      body: failObj,
      headers: {
        "x-razorpay-signature": signRaw(failRaw),
        "x-razorpay-event-id": `evt_fail_${Date.now()}`
      }
    });
    assert.equal(failRes.status, 200);
    assert.equal(failRes.body.recorded, true);
    assert.equal((await db.doc(`fee_records/${FEE_ID}`).get()).data().status, "pending");
    assert.equal((await db.doc(`payment_failures/${failPayId}`).get()).exists, true);

    // 2. Capture payment
    const payId = `pay_ref_${Date.now()}`;
    const capObj = {
      event: "payment.captured",
      payload: { payment: { entity: { id: payId, order_id: ORDER_ID, amount: 150000, currency: "INR", notes: { feeId: FEE_ID } } } }
    };
    const capRaw = Buffer.from(JSON.stringify(capObj), "utf8");
    await invokeWebhook({
      rawBody: capRaw,
      body: capObj,
      headers: { "x-razorpay-signature": signRaw(capRaw), "x-razorpay-event-id": `evt_cap2_${Date.now()}` }
    });

    // Late payment.failed cannot downgrade paid status
    const lateFailObj = {
      event: "payment.failed",
      payload: { payment: { entity: { id: `${failPayId}_late`, order_id: ORDER_ID, notes: { feeId: FEE_ID } } } }
    };
    const lateFailRaw = Buffer.from(JSON.stringify(lateFailObj), "utf8");
    const lateFailRes = await invokeWebhook({
      rawBody: lateFailRaw,
      body: lateFailObj,
      headers: { "x-razorpay-signature": signRaw(lateFailRaw), "x-razorpay-event-id": `evt_late_fail_${Date.now()}` }
    });
    assert.equal(lateFailRes.status, 200);
    assert.equal(lateFailRes.body.reason, "already_paid");
    assert.equal((await db.doc(`fee_records/${FEE_ID}`).get()).data().status, "paid");

    // 3. Refund lifecycle: created -> processed -> out-of-order created -> failed on new refundId
    const refundId = `rfnd_${Date.now()}`;
    const makeRefundEvt = (event, rId, suffix, statusStr) => {
      const obj = {
        event,
        payload: { refund: { entity: { id: rId, payment_id: payId, amount: 150000, status: statusStr } } }
      };
      const raw = Buffer.from(JSON.stringify(obj), "utf8");
      return invokeWebhook({
        rawBody: raw,
        body: obj,
        headers: { "x-razorpay-signature": signRaw(raw), "x-razorpay-event-id": `evt_${suffix}_${rId}` }
      });
    };

    const r1 = await makeRefundEvt("refund.created", refundId, "c1", "pending");
    assert.equal(r1.status, 200);
    assert.equal((await db.doc(`refunds/${refundId}`).get()).data().status, "created");

    const r2 = await makeRefundEvt("refund.processed", refundId, "p1", "processed");
    assert.equal(r2.status, 200);
    assert.equal((await db.doc(`refunds/${refundId}`).get()).data().status, "processed");
    assert.equal((await db.doc(`payments/${payId}`).get()).data().refundedPaise, 150000);
    assert.equal((await db.doc(`fee_records/${FEE_ID}`).get()).data().status, "refunded");

    // Out-of-order refund.created cannot downgrade processed refund
    const r3 = await makeRefundEvt("refund.created", refundId, "ooo", "pending");
    assert.equal(r3.status, 200);
    assert.equal(r3.body.alreadyProcessed, true);
    assert.equal((await db.doc(`refunds/${refundId}`).get()).data().status, "processed");

    // refund.failed recorded on failed refund ID without resetting already refunded totals
    const r4 = await makeRefundEvt("refund.failed", `rfnd_fail_${Date.now()}`, "f1", "failed");
    assert.equal(r4.status, 200);
    assert.equal(r4.body.refundStatus, "failed");
    assert.equal((await db.doc(`payments/${payId}`).get()).data().refundedPaise, 150000);
  });
});
