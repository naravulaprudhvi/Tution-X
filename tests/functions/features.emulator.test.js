process.env.NO_PROXY = process.env.NO_PROXY ? `${process.env.NO_PROXY},127.0.0.1,localhost` : "127.0.0.1,localhost";
process.env.no_proxy = process.env.NO_PROXY;
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const admin = require("firebase-admin");

const PROJECT_ID = process.env.GCLOUD_PROJECT || "demo-tution-x";
const AUTH_URL = `http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`;
const FN_BASE = `http://127.0.0.1:5001/${PROJECT_ID}/asia-south1`;

if (!admin.apps.length) {
  admin.initializeApp({ projectId: PROJECT_ID });
}
const auth = admin.auth();
const db = admin.firestore();

async function ensureUser({ uid, email, password, role, classId, active = true }) {
  try {
    await auth.deleteUser(uid);
  } catch {
    // ignore
  }
  await auth.createUser({ uid, email, password, displayName: uid });
  const claims = role === "student" ? { role, classId } : { role };
  await auth.setCustomUserClaims(uid, claims);
  await db.doc(`users/${uid}`).set({
    name: uid,
    email,
    role,
    ...(classId ? { classId } : {}),
    active,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });
}

async function signIn(email, password) {
  const res = await fetch(AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const json = await res.json();
  assert.equal(res.status, 200);
  return json.idToken;
}

async function callCallable(name, data, idToken = null) {
  const headers = { "Content-Type": "application/json" };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(`${FN_BASE}/${name}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ data })
  });
  return { status: res.status, body: await res.json() };
}

describe("Tution X End-to-End Feature Integration Tests (Emulator Suite)", () => {
  let teacherToken;
  let student5Token;
  let student5bToken;

  before(async () => {
    await ensureUser({
      uid: "feat_teacher_1",
      email: "feat_teacher@tutionx.test",
      password: "Password@123",
      role: "teacher"
    });
    await ensureUser({
      uid: "feat_student_5",
      email: "feat_s5@tutionx.test",
      password: "Password@123",
      role: "student",
      classId: 5
    });
    await ensureUser({
      uid: "feat_student_5b",
      email: "feat_s5b@tutionx.test",
      password: "Password@123",
      role: "student",
      classId: 5
    });

    await Promise.all([
      db.doc("attendance/5_2026-12-08_feat_student_5").delete().catch(() => {}),
      db.doc("assignment_submissions/asg_open_feat_student_5").delete().catch(() => {}),
      db
        .collection("timetable")
        .where("teacherUid", "==", "feat_teacher_1")
        .get()
        .then((s) => Promise.all(s.docs.map((d) => d.ref.delete())))
        .catch(() => {})
    ]);

    [teacherToken, student5Token, student5bToken] = await Promise.all([
      signIn("feat_teacher@tutionx.test", "Password@123"),
      signIn("feat_s5@tutionx.test", "Password@123"),
      signIn("feat_s5b@tutionx.test", "Password@123")
    ]);
  });

  it("manages student update and deactivation/reactivation securely", async () => {
    const createRes = await callCallable(
      "createStudent",
      {
        name: "Temp Student",
        email: `temp_stu_${Date.now()}@tutionx.test`,
        classId: 4,
        password: "Password@123"
      },
      teacherToken
    );
    assert.equal(createRes.status, 200);
    const uid = createRes.body.result.uid;

    // Student cannot call updateStudent or setStudentStatus
    const denied = await callCallable("setStudentStatus", { uid, active: false }, student5Token);
    assert.equal(denied.body.error?.status, "PERMISSION_DENIED");

    // Teacher updates student class & subjects
    const upd = await callCallable(
      "updateStudent",
      { uid, name: "Updated Student", classId: 5, subjects: ["Maths", "English"] },
      teacherToken
    );
    assert.equal(upd.status, 200);
    const userDoc = await db.doc(`users/${uid}`).get();
    assert.equal(userDoc.data().classId, 5);
    assert.deepEqual(userDoc.data().subjects, ["Maths", "English"]);

    // Deactivate & reactivate
    const deact = await callCallable("setStudentStatus", { uid, active: false }, teacherToken);
    assert.equal(deact.status, 200);
    assert.equal((await auth.getUser(uid)).disabled, true);
    assert.equal((await db.doc(`users/${uid}`).get()).data().active, false);

    const react = await callCallable("setStudentStatus", { uid, active: true }, teacherToken);
    assert.equal(react.status, 200);
    assert.equal((await auth.getUser(uid)).disabled, false);
  });

  it("detects timetable class and teacher clashes", async () => {
    const ok1 = await callCallable(
      "saveTimetableSlot",
      {
        classId: 5,
        dayOfWeek: 1,
        subjectName: "Maths",
        startTime: "16:00",
        endTime: "17:00",
        room: "Room A"
      },
      teacherToken
    );
    assert.equal(ok1.status, 200);

    const clashClass = await callCallable(
      "saveTimetableSlot",
      {
        classId: 5,
        dayOfWeek: 1,
        subjectName: "Science",
        startTime: "16:30",
        endTime: "17:30",
        room: "Room B"
      },
      teacherToken
    );
    assert.equal(clashClass.body.error?.status, "ALREADY_EXISTS");

    const clashTeacher = await callCallable(
      "saveTimetableSlot",
      {
        classId: 8,
        dayOfWeek: 1,
        subjectName: "Physics",
        startTime: "16:15",
        endTime: "17:15",
        room: "Room C"
      },
      teacherToken
    );
    assert.equal(clashTeacher.body.error?.status, "ALREADY_EXISTS");
  });

  it("marks manual attendance and records audit logs on corrections", async () => {
    const denied = await callCallable(
      "saveAttendance",
      { classId: 5, date: "2026-12-08", entries: [{ studentUid: "feat_student_5", status: "present" }] },
      student5Token
    );
    assert.equal(denied.body.error?.status, "PERMISSION_DENIED");

    const first = await callCallable(
      "saveAttendance",
      {
        classId: 5,
        date: "2026-12-08",
        entries: [{ studentUid: "feat_student_5", studentName: "feat_student_5", status: "present" }]
      },
      teacherToken
    );
    assert.equal(first.status, 200);
    assert.equal(first.body.result.corrections, 0);

    const corr = await callCallable(
      "saveAttendance",
      {
        classId: 5,
        date: "2026-12-08",
        entries: [{ studentUid: "feat_student_5", studentName: "feat_student_5", status: "absent" }]
      },
      teacherToken
    );
    assert.equal(corr.status, 200);
    assert.equal(corr.body.result.corrections, 1);

    const logs = await db
      .collection("audit_logs")
      .where("action", "==", "attendanceCorrection")
      .where("target", "==", "feat_student_5")
      .get();
    assert.ok(logs.size >= 1);
  });

  it("handles assignment submission, deadline enforcement, and teacher grading", async () => {
    await db.doc("assignments/asg_open").set({
      classId: 5,
      subjectName: "Maths",
      title: "Open Assignment",
      deadline: new Date(Date.now() + 3_600_000).toISOString(),
      maxMarks: 20,
      allowLateSubmission: false
    });
    await db.doc("assignments/asg_closed").set({
      classId: 5,
      subjectName: "Maths",
      title: "Closed Assignment",
      deadline: new Date(Date.now() - 3_600_000).toISOString(),
      maxMarks: 20,
      allowLateSubmission: false
    });

    const lateFail = await callCallable(
      "submitAssignment",
      { assignmentId: "asg_closed", textAnswer: "Late try" },
      student5Token
    );
    assert.equal(lateFail.body.error?.status, "DEADLINE_EXCEEDED");

    const subOk = await callCallable(
      "submitAssignment",
      { assignmentId: "asg_open", textAnswer: "My solved answers." },
      student5Token
    );
    assert.equal(subOk.status, 200);
    assert.equal(subOk.body.result.isLate, false);

    const dupSub = await callCallable(
      "submitAssignment",
      { assignmentId: "asg_open", textAnswer: "Duplicate" },
      student5Token
    );
    assert.equal(dupSub.body.error?.status, "ALREADY_EXISTS");

    const gradeOk = await callCallable(
      "gradeAssignment",
      { submissionId: "asg_open_feat_student_5", marks: 18, feedback: "Clear steps." },
      teacherToken
    );
    assert.equal(gradeOk.status, 200);
    const subDoc = await db.doc("assignment_submissions/asg_open_feat_student_5").get();
    assert.equal(subDoc.data().marks, 18);
    assert.equal(subDoc.data().status, "graded");
  });

  it("supports multi-select quizzes and teacher-published examination results", async () => {
    const qzRes = await callCallable(
      "saveQuizWithKey",
      {
        type: "quiz",
        classId: 5,
        title: "Multi-Select Quiz",
        durationMinutes: 10,
        published: true,
        releaseAnswers: false,
        questions: [
          {
            text: "Select prime numbers",
            options: ["2", "4", "3", "9"],
            marks: 2,
            multiSelect: true,
            correctIndices: [0, 2]
          }
        ]
      },
      teacherToken
    );
    assert.equal(qzRes.status, 200);
    const quizId = qzRes.body.result.quizId;

    const start = await callCallable("startQuizAttempt", { quizId }, student5Token);
    assert.equal(start.status, 200);

    const sub = await callCallable("submitQuiz", { quizId, answers: [[0, 2]] }, student5Token);
    assert.equal(sub.status, 200);
    assert.deepEqual(sub.body.result, { score: 2, total: 2 });

    // Exam with hidden results until teacher publishes
    const exRes = await callCallable(
      "saveQuizWithKey",
      {
        type: "exam",
        classId: 5,
        title: "Midterm Exam",
        durationMinutes: 30,
        published: true,
        releaseAnswers: false,
        resultsPublished: false,
        questions: [
          {
            text: "5 + 5 = ?",
            options: ["8", "10", "12", "15"],
            marks: 5,
            multiSelect: false,
            correctIndices: [1]
          }
        ]
      },
      teacherToken
    );
    const examId = exRes.body.result.quizId;

    const exSub = await callCallable("submitQuiz", { quizId: examId, answers: [1] }, student5Token);
    assert.equal(exSub.status, 200);
    assert.deepEqual(exSub.body.result, { submitted: true, resultsPublished: false });

    const hiddenAttempt = await db.doc(`quiz_attempts/${examId}_feat_student_5`).get();
    assert.equal(hiddenAttempt.data().score, null);

    const pub = await callCallable("publishQuizResults", { quizId: examId, releaseAnswers: true }, teacherToken);
    assert.equal(pub.status, 200);
    const shownAttempt = await db.doc(`quiz_attempts/${examId}_feat_student_5`).get();
    assert.equal(shownAttempt.data().score, 5);
  });

  it("verifies Razorpay signatures, rejects bad signatures, enforces idempotency, and deduplicates fee reminders", async () => {
    let keySecret = process.env.RAZORPAY_KEY_SECRET || "";
    let webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || "";
    try {
      const envText = fs.readFileSync(path.resolve(__dirname, "../../backend/functions/.env"), "utf8");
      for (const line of envText.split(/\r?\n/)) {
        const m = /^(RAZORPAY_KEY_SECRET|RAZORPAY_WEBHOOK_SECRET)=(.+)$/.exec(line.trim());
        if (m && m[2].trim()) {
          if (m[1] === "RAZORPAY_KEY_SECRET") keySecret = m[2].trim();
          if (m[1] === "RAZORPAY_WEBHOOK_SECRET") webhookSecret = m[2].trim();
        }
      }
    } catch {
      // ignore if backend/functions/.env does not exist
    }
    assert.ok(keySecret && webhookSecret, "Test runner expects emulator RAZORPAY_* test secrets");

    // Create class fees
    const feeRes = await callCallable(
      "createFeeRecords",
      {
        mode: "student",
        studentUid: "feat_student_5",
        title: "Term Test Fee",
        amountPaise: 150000,
        dueDate: "2026-12-20"
      },
      teacherToken
    );
    assert.equal(feeRes.status, 200);
    const feeId = feeRes.body.result.feeIds[0];
    const orderId = "order_test_12345";
    const payId = `pay_test_${Date.now()}`;
    await db.doc(`fee_records/${feeId}`).update({ razorpayOrderId: orderId });

    // Bad signature rejected
    const badSig = await callCallable(
      "verifyPayment",
      {
        feeId,
        razorpayOrderId: orderId,
        razorpayPaymentId: payId,
        razorpaySignature: "0".repeat(64)
      },
      student5Token
    );
    assert.equal(badSig.body.error?.status, "PERMISSION_DENIED");
    assert.equal((await db.doc(`fee_records/${feeId}`).get()).data().status, "pending");

    // Valid signature marks paid
    const validSig = crypto
      .createHmac("sha256", keySecret)
      .update(`${orderId}|${payId}`)
      .digest("hex");

    const okPay = await callCallable(
      "verifyPayment",
      {
        feeId,
        razorpayOrderId: orderId,
        razorpayPaymentId: payId,
        razorpaySignature: validSig
      },
      student5Token
    );
    assert.equal(okPay.status, 200);
    assert.equal(okPay.body.result.alreadyPaid, false);
    assert.equal((await db.doc(`fee_records/${feeId}`).get()).data().status, "paid");
    assert.equal((await db.doc(`payments/${payId}`).get()).exists, true);

    // Webhook bad signature rejected
    const whPayload = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: payId, order_id: orderId, notes: { feeId } } } }
    });
    const badWh = await fetch(`${FN_BASE}/razorpayWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-razorpay-signature": "bad" },
      body: whPayload
    });
    assert.equal(badWh.status, 400);

    // Webhook valid signature is idempotent across payment.captured, order.paid, and duplicate x-razorpay-event-id
    const whSig = crypto.createHmac("sha256", webhookSecret).update(whPayload).digest("hex");
    const okWh = await fetch(`${FN_BASE}/razorpayWebhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": whSig,
        "x-razorpay-event-id": `evt_cap_${Date.now()}`
      },
      body: whPayload
    });
    assert.equal(okWh.status, 200);
    const whJson = await okWh.json();
    assert.equal(whJson.alreadyPaid, true);

    // Second event with SAME x-razorpay-event-id returns duplicateEvent=true immediately
    const dupEventWh = await fetch(`${FN_BASE}/razorpayWebhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": whSig,
        "x-razorpay-event-id": `evt_cap_dup_${payId}`
      },
      body: whPayload
    });
    assert.equal(dupEventWh.status, 200);
    const dupEventWh2 = await fetch(`${FN_BASE}/razorpayWebhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": whSig,
        "x-razorpay-event-id": `evt_cap_dup_${payId}`
      },
      body: whPayload
    });
    assert.equal(dupEventWh2.status, 200);
    const dupJson2 = await dupEventWh2.json();
    assert.equal(dupJson2.duplicateEvent, true);

    // order.paid following payment.captured does NOT double-process
    const orderPaidBody = JSON.stringify({
      event: "order.paid",
      payload: {
        order: { entity: { id: orderId, notes: { feeId } } },
        payment: { entity: { id: payId, order_id: orderId, amount: 150000, currency: "INR", notes: { feeId } } }
      }
    });
    const orderPaidSig = crypto.createHmac("sha256", webhookSecret).update(orderPaidBody).digest("hex");
    const orderPaidRes = await fetch(`${FN_BASE}/razorpayWebhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": orderPaidSig,
        "x-razorpay-event-id": `evt_order_${payId}`
      },
      body: orderPaidBody
    });
    assert.equal(orderPaidRes.status, 200);
    assert.equal((await orderPaidRes.json()).alreadyPaid, true);

    // payment.failed on a separate pending fee records failure without marking paid; payment.failed on paid fee is ignored
    const failFeeRes = await callCallable(
      "createFeeRecords",
      {
        mode: "student",
        studentUid: "feat_student_5",
        title: "Lab Fee",
        amountPaise: 75000,
        dueDate: "2026-12-25"
      },
      teacherToken
    );
    const failFeeId = failFeeRes.body.result.feeIds[0];
    const failOrderId = `order_fail_${Date.now()}`;
    const failPayId = `pay_fail_${Date.now()}`;
    await db.doc(`fee_records/${failFeeId}`).update({ razorpayOrderId: failOrderId });

    const failBody = JSON.stringify({
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: failPayId,
            order_id: failOrderId,
            error_code: "BAD_REQUEST_ERROR",
            error_description: "Bank declined test payment",
            notes: { feeId: failFeeId }
          }
        }
      }
    });
    const failSig = crypto.createHmac("sha256", webhookSecret).update(failBody).digest("hex");
    const failWhRes = await fetch(`${FN_BASE}/razorpayWebhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": failSig,
        "x-razorpay-event-id": `evt_fail_${failPayId}`
      },
      body: failBody
    });
    assert.equal(failWhRes.status, 200);
    const failFeeDoc = (await db.doc(`fee_records/${failFeeId}`).get()).data();
    assert.equal(failFeeDoc.status, "pending");
    assert.equal(failFeeDoc.lastPaymentFailure?.code, "BAD_REQUEST_ERROR");

    // Late payment.failed against already-paid fee does NOT overwrite paid status
    const lateFailBody = JSON.stringify({
      event: "payment.failed",
      payload: { payment: { entity: { id: `${failPayId}_late`, order_id: orderId, notes: { feeId } } } }
    });
    const lateFailSig = crypto.createHmac("sha256", webhookSecret).update(lateFailBody).digest("hex");
    const lateFailRes = await fetch(`${FN_BASE}/razorpayWebhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": lateFailSig,
        "x-razorpay-event-id": `evt_late_fail_${payId}`
      },
      body: lateFailBody
    });
    assert.equal(lateFailRes.status, 200);
    assert.equal((await lateFailRes.json()).reason, "already_paid");
    assert.equal((await db.doc(`fee_records/${feeId}`).get()).data().status, "paid");

    // Refund lifecycle: refund.created -> refund.processed -> out-of-order refund.created ignored -> refund.failed on separate refund
    const refundId = `rfnd_test_${Date.now()}`;
    const sendRefund = async (eventName, rId, evtSuffix, statusStr) => {
      const b = JSON.stringify({
        event: eventName,
        payload: {
          refund: {
            entity: {
              id: rId,
              payment_id: payId,
              amount: 150000,
              status: statusStr || "processed"
            }
          }
        }
      });
      const s = crypto.createHmac("sha256", webhookSecret).update(b).digest("hex");
      return fetch(`${FN_BASE}/razorpayWebhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": s,
          "x-razorpay-event-id": `evt_${evtSuffix}_${rId}`
        },
        body: b
      });
    };

    const rCreate = await sendRefund("refund.created", refundId, "rcreate", "pending");
    assert.equal(rCreate.status, 200);
    assert.equal((await db.doc(`refunds/${refundId}`).get()).data().status, "created");

    const rProc = await sendRefund("refund.processed", refundId, "rproc", "processed");
    assert.equal(rProc.status, 200);
    assert.equal((await db.doc(`refunds/${refundId}`).get()).data().status, "processed");
    assert.equal((await db.doc(`fee_records/${feeId}`).get()).data().status, "refunded");
    assert.equal((await db.doc(`payments/${payId}`).get()).data().refundedPaise, 150000);

    // Out-of-order refund.created after processed must NOT downgrade refund status
    const rOutOfOrder = await sendRefund("refund.created", refundId, "rooo", "pending");
    assert.equal(rOutOfOrder.status, 200);
    assert.equal((await rOutOfOrder.json()).alreadyProcessed, true);
    assert.equal((await db.doc(`refunds/${refundId}`).get()).data().status, "processed");

    // refund.failed on a new refund ID records failure without overriding already-processed refund totals
    const refundFailId = `rfnd_fail_${Date.now()}`;
    const rFail = await sendRefund("refund.failed", refundFailId, "rfail", "failed");
    assert.equal(rFail.status, 200);
    assert.equal((await db.doc(`refunds/${refundFailId}`).get()).data().status, "failed");

    // Reminders deduplication test
    await db.doc("fee_records/rem_due_today").set({
      studentUid: "feat_student_5",
      studentName: "feat_student_5",
      classId: 5,
      title: "Due Today Fee",
      amountPaise: 50000,
      dueDate: "2026-12-10",
      status: "pending"
    });
    const r1 = await callCallable("triggerFeeReminders", { date: "2026-12-10" }, teacherToken);
    assert.equal(r1.status, 200);
    assert.ok(r1.body.result.sent >= 1);

    const r2 = await callCallable("triggerFeeReminders", { date: "2026-12-10" }, teacherToken);
    assert.equal(r2.status, 200);
    assert.equal(r2.body.result.sent, 0);
    assert.ok(r2.body.result.skipped >= 1);
  });

  it("creates unguessable Jitsi rooms, restricts chat to teacher-student, and serves healthCheck", async () => {
    const live = await callCallable(
      "createLiveClass",
      {
        classId: 5,
        subjectName: "Science",
        title: "Light & Optics",
        scheduledAt: new Date(Date.now() + 600_000).toISOString(),
        durationMinutes: 45
      },
      teacherToken
    );
    assert.equal(live.status, 200);
    assert.match(live.body.result.roomName, /^tutionx-[a-f0-9]{32}$/);

    // Student-to-student chat blocked
    const s2s = await callCallable(
      "sendChatMessage",
      { recipientUid: "feat_student_5b", text: "Hi classmate" },
      student5Token
    );
    assert.equal(s2s.body.error?.status, "PERMISSION_DENIED");

    // Student-to-teacher chat allowed
    const s2t = await callCallable(
      "sendChatMessage",
      { recipientUid: "feat_teacher_1", text: "Doubt in question 3" },
      student5Token
    );
    assert.equal(s2t.status, 200);

    const hc = await fetch(`${FN_BASE}/healthCheck`);
    assert.equal(hc.status, 200);
    const hcJson = await hc.json();
    assert.equal(hcJson.ok, true);
  });

  it("updates quizzes cleanly when shrinking questions and deletes quizzes only for teachers", async () => {
    const created = await callCallable(
      "saveQuizWithKey",
      {
        type: "quiz",
        classId: 5,
        title: "Editable Quiz",
        durationMinutes: 10,
        published: false,
        releaseAnswers: true,
        questions: [
          { text: "Q1", options: ["A", "B", "C", "D"], marks: 1, multiSelect: false, correctIndices: [0] },
          { text: "Q2", options: ["A", "B", "C", "D"], marks: 1, multiSelect: false, correctIndices: [1] }
        ]
      },
      teacherToken
    );
    assert.equal(created.status, 200);
    const qzId = created.body.result.quizId;

    const updated = await callCallable(
      "saveQuizWithKey",
      {
        quizId: qzId,
        type: "quiz",
        classId: 5,
        title: "Edited Quiz",
        durationMinutes: 15,
        published: true,
        releaseAnswers: true,
        questions: [
          { text: "Q1 Updated", options: ["A", "B", "C", "D"], marks: 2, multiSelect: false, correctIndices: [2] }
        ]
      },
      teacherToken
    );
    assert.equal(updated.status, 200);
    const qsSnap = await db.collection("quizzes").doc(qzId).collection("questions").get();
    assert.equal(qsSnap.size, 1);

    const stuDel = await callCallable("deleteQuiz", { quizId: qzId }, student5Token);
    assert.equal(stuDel.body.error?.status, "PERMISSION_DENIED");

    const tchDel = await callCallable("deleteQuiz", { quizId: qzId }, teacherToken);
    assert.equal(tchDel.status, 200);
    assert.equal((await db.doc(`quizzes/${qzId}`).get()).exists, false);
    assert.equal((await db.doc(`quiz_keys/${qzId}`).get()).exists, false);
  });
});
