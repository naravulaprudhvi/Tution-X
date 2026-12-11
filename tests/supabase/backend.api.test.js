const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const {createMemorySupabase} = require("./mockSupabase");

// Setup test environment before requiring backend modules
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_ANON_KEY = "anon-public-test-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret-test-key-never-expose";
process.env.ONESIGNAL_APP_ID = "11111111-1111-4111-8111-111111111111";
process.env.ONESIGNAL_REST_API_KEY = "";
process.env.RAZORPAY_KEY_ID = "rzp_test_123456";
process.env.RAZORPAY_KEY_SECRET = "rzp_secret_for_tests_only";
process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_for_tests_only";
process.env.CRON_SECRET = "cron_secret_token_32chars_min";

const TEACHER_UID = "00000000-0000-4000-a000-000000000001";
const STUDENT1_UID = "00000000-0000-4000-a000-000000000002";
const INACTIVE_UID = "00000000-0000-4000-a000-000000000003";

const mem = createMemorySupabase(
  {
    profiles: [
      {id: TEACHER_UID, role: "teacher", name: "Meera Nair", email: "teacher@gmail.com", active: true},
      {id: STUDENT1_UID, role: "student", name: "Student One", email: "student1@tutionx.test", class_id: 5, active: true},
      {id: INACTIVE_UID, role: "student", name: "Inactive Stu", email: "inactive@tutionx.test", class_id: 5, active: false}
    ],
    quizzes: [
      {
        id: "quiz_1",
        title: "Math Quiz",
        type: "quiz",
        class_id: 5,
        duration_minutes: 10,
        published: true,
        release_answers: true,
        results_published: true,
        total_marks: 2,
        question_count: 2
      }
    ],
    quiz_keys: [
      {quiz_id: "quiz_1", answers: [0, 2], marks: [1, 1], multi_select: [false, false], total_marks: 2}
    ],
    assignments: [
      {
        id: "asg_open",
        class_id: 5,
        title: "Open Homework",
        deadline: new Date(Date.now() + 3600_000).toISOString(),
        allow_late_submission: false,
        created_by: TEACHER_UID
      },
      {
        id: "asg_closed",
        class_id: 5,
        title: "Strict Closed Homework",
        deadline: new Date(Date.now() - 3600_000).toISOString(),
        allow_late_submission: false,
        created_by: TEACHER_UID
      }
    ],
    fee_records: [
      {
        id: "fee_stu1",
        student_uid: STUDENT1_UID,
        student_name: "Student One",
        class_id: 5,
        title: "Term 1 Fee",
        amount_paise: 150000,
        paid_paise: 0,
        due_date: new Date().toISOString().slice(0, 10),
        status: "pending",
        razorpay_order_id: "order_test_111"
      }
    ]
  },
  {
    "tok-teacher": {id: TEACHER_UID, email: "teacher@gmail.com", app_metadata: {role: "teacher"}},
    "tok-student1": {id: STUDENT1_UID, email: "student1@tutionx.test", app_metadata: {role: "student", classId: 5}},
    "tok-inactive": {id: INACTIVE_UID, email: "inactive@tutionx.test", app_metadata: {role: "student", classId: 5}}
  }
);

// Inject mock Supabase client into cache before importing app.js
const supaAdminPath = require.resolve("../../backend/server/supabaseAdmin");
require.cache[supaAdminPath] = {
  id: supaAdminPath,
  filename: supaAdminPath,
  loaded: true,
  exports: {getSupabaseAdmin: () => mem}
};

const {handleRequest} = require("../../backend/server/app");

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
  const json = await resp.json();
  return {status: resp.status, json};
}

test("Health and public-config never leak server secrets", async () => {
  const h = await fetch(`${baseUrl}/api/health`);
  assert.equal(h.status, 200);
  const healthJson = await h.json();
  assert.equal(healthJson.ok, true);

  const c = await fetch(`${baseUrl}/api/public-config`);
  assert.equal(c.status, 200);
  const rawText = await c.text();
  const cfg = JSON.parse(rawText);
  assert.equal(cfg.supabaseUrl, "https://example.supabase.co");
  assert.equal(cfg.supabaseAnonKey, "anon-public-test-key");
  assert.equal(cfg.onesignalAppId, "11111111-1111-4111-8111-111111111111");
  assert.equal(rawText.includes("service-role-secret"), false);
  assert.equal(rawText.includes("rzp_secret"), false);
  assert.equal(rawText.includes("whsec_"), false);
});

test("Static frontend serves OneSignalSDKWorker.js and blocks path traversal", async () => {
  const sw = await fetch(`${baseUrl}/OneSignalSDKWorker.js`);
  assert.equal(sw.status, 200);
  const swText = await sw.text();
  assert.match(swText, /OneSignalSDK\.sw\.js/);

  const traversal = await fetch(`${baseUrl}/../package.json`);
  assert.ok(traversal.status === 403 || traversal.status === 404);
});

test("Role authorization blocks unauthenticated, inactive, and student privilege escalation", async () => {
  const unauth = await postRpc("createStudent", {name: "X", email: "x@t.com", classId: 5, password: "password123"});
  assert.equal(unauth.status, 401);

  const inactive = await postRpc("startQuizAttempt", {quizId: "quiz_1"}, "tok-inactive");
  assert.equal(inactive.status, 403);

  const stuCreate = await postRpc("createStudent", {name: "X", email: "x@t.com", classId: 5, password: "password123"}, "tok-student1");
  assert.equal(stuCreate.status, 403);

  const stuKey = await postRpc("getQuizKey", {quizId: "quiz_1"}, "tok-student1");
  assert.equal(stuKey.status, 403);

  const stuFee = await postRpc("createFeeRecords", {mode: "student", studentUid: STUDENT1_UID, title: "F", amountPaise: 1000, dueDate: "2026-12-30"}, "tok-student1");
  assert.equal(stuFee.status, 403);
});

test("Timetable clash detection prevents overlapping slots in the same class", async () => {
  const first = await postRpc(
    "saveTimetableSlot",
    {classId: 5, dayOfWeek: 1, subjectName: "Maths", startTime: "10:00", endTime: "11:00"},
    "tok-teacher"
  );
  assert.equal(first.status, 200);

  const clash = await postRpc(
    "saveTimetableSlot",
    {classId: 5, dayOfWeek: 1, subjectName: "Science", startTime: "10:30", endTime: "11:30"},
    "tok-teacher"
  );
  assert.equal(clash.status, 409);
});

test("Attendance writes composite key and audit log on status correction", async () => {
  const mark1 = await postRpc(
    "saveAttendance",
    {
      classId: 5,
      date: "2026-12-10",
      entries: [{studentUid: STUDENT1_UID, studentName: "Student One", status: "absent"}]
    },
    "tok-teacher"
  );
  assert.equal(mark1.status, 200);
  assert.equal(mark1.json.data.corrections, 0);

  const mark2 = await postRpc(
    "saveAttendance",
    {
      classId: 5,
      date: "2026-12-10",
      entries: [{studentUid: STUDENT1_UID, studentName: "Student One", status: "present"}]
    },
    "tok-teacher"
  );
  assert.equal(mark2.status, 200);
  assert.equal(mark2.json.data.corrections, 1);
  const audits = mem.tables.get("audit_logs") || [];
  assert.ok(audits.some((a) => a.action === "attendanceCorrection" && a.target === STUDENT1_UID));
});

test("Assignment submission enforces server deadlines and duplicate prevention", async () => {
  const closed = await postRpc("submitAssignment", {assignmentId: "asg_closed", textAnswer: "Late"}, "tok-student1");
  assert.equal(closed.status, 400);

  const ok = await postRpc("submitAssignment", {assignmentId: "asg_open", textAnswer: "My solution"}, "tok-student1");
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.isLate, false);

  const dup = await postRpc("submitAssignment", {assignmentId: "asg_open", textAnswer: "Again"}, "tok-student1");
  assert.equal(dup.status, 409);
});

test("Quiz server-side grading grades securely and blocks second attempts", async () => {
  const start = await postRpc("startQuizAttempt", {quizId: "quiz_1"}, "tok-student1");
  assert.equal(start.status, 200);

  const sub = await postRpc("submitQuiz", {quizId: "quiz_1", answers: [0, 1]}, "tok-student1");
  assert.equal(sub.status, 200);
  assert.equal(sub.json.data.score, 1);
  assert.equal(sub.json.data.total, 2);

  const second = await postRpc("submitQuiz", {quizId: "quiz_1", answers: [0, 2]}, "tok-student1");
  assert.equal(second.status, 409);
});

test("Razorpay verifyPayment and webhook enforce HMAC signatures and idempotency", async () => {
  const badVer = await postRpc(
    "verifyPayment",
    {
      feeId: "fee_stu1",
      razorpayOrderId: "order_test_111",
      razorpayPaymentId: "pay_test_1",
      razorpaySignature: "deadbeef"
    },
    "tok-student1"
  );
  assert.equal(badVer.status, 403);

  const payload = JSON.stringify({
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: "pay_wh_999",
          order_id: "order_test_111",
          amount: 150000,
          currency: "INR",
          notes: {feeId: "fee_stu1"}
        }
      }
    }
  });
  const sig = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(payload).digest("hex");

  const badSigResp = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Razorpay-Signature": "wrong",
      "X-Razorpay-Event-Id": "evt_bad_1"
    },
    body: payload
  });
  assert.equal(badSigResp.status, 400);

  const okResp = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Razorpay-Signature": sig,
      "X-Razorpay-Event-Id": "evt_good_1"
    },
    body: payload
  });
  assert.equal(okResp.status, 200);
  const fee = mem.tables.get("fee_records").find((f) => f.id === "fee_stu1");
  assert.equal(fee.status, "paid");

  const dupResp = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Razorpay-Signature": sig,
      "X-Razorpay-Event-Id": "evt_good_1"
    },
    body: payload
  });
  assert.equal(dupResp.status, 200);
  const dupJson = await dupResp.json();
  assert.equal(dupJson.duplicateEvent, true);
  assert.equal(mem.tables.get("fee_payments").length, 1);
});

test("Cron fee reminders endpoint requires bearer CRON_SECRET", async () => {
  const badCron = await fetch(`${baseUrl}/api/cron/fee-reminders`, {method: "POST"});
  assert.equal(badCron.status, 401);

  const okCron = await fetch(`${baseUrl}/api/cron/fee-reminders`, {
    method: "POST",
    headers: {Authorization: `Bearer ${process.env.CRON_SECRET}`}
  });
  assert.equal(okCron.status, 200);
  const body = await okCron.json();
  assert.equal(body.ok, true);
});

test("Teacher schedules, starts and completes a Google Meet class and only its class receives the start alert", async () => {
  const response = await postRpc("createLiveClass", {
    classId: 5,
    title: "Fractions",
    subjectName: "Maths",
    scheduledAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    durationMinutes: 45,
    meetingUrl: "https://meet.google.com/AbC-dEfG-HiJ?authuser=0"
  }, "tok-teacher");
  assert.equal(response.status, 200);
  const {liveClassId, joinUrl, meetingCode} = response.json.data;
  assert.equal(joinUrl, "https://meet.google.com/abc-defg-hij");
  assert.equal(meetingCode, "abc-defg-hij");
  const change = (status, token) => postRpc("updateLiveClassStatus", {liveClassId, status}, token);
  assert.equal((await change("live", "tok-student1")).status, 403);
  assert.equal((await postRpc("requestJoinLiveClass", {liveClassId}, "tok-student1")).status, 409);
  assert.equal((await change("live", "tok-teacher")).status, 200);
  const read = () => mem.from("live_classes").select("*").eq("id", liveClassId).single();
  assert.equal((await read()).data.join_url, "");
  assert.equal((await read()).data.status, "live");
  const joined = await postRpc("requestJoinLiveClass", {liveClassId}, "tok-student1");
  assert.equal(joined.status, 200);
  assert.equal(joined.json.data.joinUrl, "https://meet.google.com/abc-defg-hij");
  assert.equal(joined.json.data.attendanceStatus, "attendance_pending");
  const alerts = await mem.from("notifications").select("*").eq("type", "live_class_started");
  assert.deepEqual(alerts.data.map(n => n.user_id), [STUDENT1_UID]);
  assert.equal((await change("completed", "tok-teacher")).status, 200);
  assert.equal((await read()).data.status, "completed");
  assert.equal((await change("live", "tok-teacher")).status, 409);
});
