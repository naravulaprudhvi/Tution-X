process.env.NO_PROXY = process.env.NO_PROXY ? `${process.env.NO_PROXY},127.0.0.1,localhost` : "127.0.0.1,localhost";
process.env.no_proxy = process.env.NO_PROXY;
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";

const { describe, it, before, beforeEach } = require("node:test");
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

async function ensureAccount({ uid, email, password, phoneNumber, role, classId, active = true }) {
  try {
    await auth.deleteUser(uid);
  } catch {
    // ignore if absent
  }
  const u = await auth.createUser({
    uid,
    email,
    password,
    displayName: uid,
    ...(phoneNumber ? { phoneNumber } : {})
  });
  if (role) {
    await auth.setCustomUserClaims(u.uid, { role });
  }
  await db.doc(`users/${u.uid}`).set({
    name: uid,
    email,
    phoneNumber: phoneNumber || null,
    role: role || "none",
    ...(classId ? { classId } : {}),
    active,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });
  return u;
}

async function signIn(email, password) {
  const res = await fetch(AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const json = await res.json();
  assert.equal(res.status, 200, `Auth emulator sign-in failed: ${JSON.stringify(json)}`);
  return json.idToken;
}

async function callCallable(name, data, idToken = null, extraHeaders = {}) {
  const headers = { "Content-Type": "application/json", ...extraHeaders };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const res = await fetch(`${FN_BASE}/${name}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ data })
  });
  const body = await res.json();
  return { status: res.status, body };
}

async function clearRateLimits() {
  const refs = await db.collection("rate_limits").listDocuments();
  await Promise.all(refs.map((r) => r.delete()));
}

describe("Cloud Functions callable integration tests (Emulator Suite)", () => {
  let teacherToken;
  let student5Token;
  let student8Token;
  let inactiveStudentToken;
  let noRoleToken;

  before(async () => {
    await ensureAccount({
      uid: "fn_teacher_1",
      email: "fn_teacher@tutionx.test",
      password: "Password@123",
      phoneNumber: "+919800000001",
      role: "teacher"
    });
    await ensureAccount({
      uid: "fn_student_5",
      email: "fn_student5@tutionx.test",
      password: "Password@123",
      phoneNumber: "+919800000005",
      role: "student",
      classId: 5,
      active: true
    });
    await ensureAccount({
      uid: "fn_student_8",
      email: "fn_student8@tutionx.test",
      password: "Password@123",
      role: "student",
      classId: 8,
      active: true
    });
    await ensureAccount({
      uid: "fn_student_inactive",
      email: "fn_student_inactive@tutionx.test",
      password: "Password@123",
      phoneNumber: "+919800000009",
      role: "student",
      classId: 5,
      active: false
    });
    await ensureAccount({
      uid: "fn_norole",
      email: "fn_norole@tutionx.test",
      password: "Password@123",
      phoneNumber: "+919800000010",
      role: null
    });

    [teacherToken, student5Token, student8Token, inactiveStudentToken, noRoleToken] = await Promise.all([
      signIn("fn_teacher@tutionx.test", "Password@123"),
      signIn("fn_student5@tutionx.test", "Password@123"),
      signIn("fn_student8@tutionx.test", "Password@123"),
      signIn("fn_student_inactive@tutionx.test", "Password@123"),
      signIn("fn_norole@tutionx.test", "Password@123")
    ]);
  });

  beforeEach(async () => {
    const now = Date.now();
    await db.doc("quizzes/q_open").set({
      title: "Math Quiz 1",
      classId: 5,
      published: true,
      openAt: new Date(now - 60_000).toISOString(),
      closeAt: new Date(now + 3_600_000).toISOString(),
      durationMinutes: 15,
      releaseAnswers: false
    });
    await db.doc("quiz_keys/q_open").set({
      answers: [1, 2, 0],
      marks: [2, 2, 1]
    });

    await db.doc("quizzes/q_release").set({
      title: "Science Quiz",
      classId: 5,
      published: true,
      releaseAnswers: true
    });
    await db.doc("quiz_keys/q_release").set({
      answers: [0, 3]
    });

    await db.doc("quizzes/q_draft").set({
      title: "Draft Quiz",
      classId: 5,
      published: false
    });
    await db.doc("quiz_keys/q_draft").set({ answers: [0] });

    await db.doc("quizzes/q_future").set({
      title: "Future Quiz",
      classId: 5,
      published: true,
      openAt: new Date(now + 3_600_000).toISOString()
    });
    await db.doc("quiz_keys/q_future").set({ answers: [0] });

    await db.doc("quizzes/q_closed").set({
      title: "Closed Quiz",
      classId: 5,
      published: true,
      openAt: new Date(now - 7_200_000).toISOString(),
      closeAt: new Date(now - 60_000).toISOString()
    });
    await db.doc("quiz_keys/q_closed").set({ answers: [0] });

    for (const qid of ["q_open", "q_release", "q_draft", "q_future", "q_closed"]) {
      await db.doc(`quiz_attempts/${qid}_fn_student_5`).delete().catch(() => {});
    }
  });

  describe("createStudent", () => {
    it("rejects unauthenticated, student, and no-role callers", async () => {
      const payload = {
        name: "Rohan Verma",
        email: "rohan@tutionx.test",
        classId: 6,
        password: "Password@123"
      };

      const unauth = await callCallable("createStudent", payload, null);
      assert.equal(unauth.body.error?.status, "UNAUTHENTICATED");

      const asStudent = await callCallable("createStudent", payload, student5Token);
      assert.equal(asStudent.body.error?.status, "PERMISSION_DENIED");

      const asNoRole = await callCallable("createStudent", payload, noRoleToken);
      assert.equal(asNoRole.body.error?.status, "PERMISSION_DENIED");
    });

    it("rejects invalid inputs including boolean or out-of-range classId", async () => {
      const invalidCases = [
        { name: "A", email: "a@tutionx.test", classId: 5, password: "Password@123" },
        { name: "Valid Name", email: "not-an-email", classId: 5, password: "Password@123" },
        { name: "Valid Name", email: "shortpw@tutionx.test", classId: 5, password: "123" },
        { name: "Valid Name", email: "c0@tutionx.test", classId: 0, password: "Password@123" },
        { name: "Valid Name", email: "c11@tutionx.test", classId: 11, password: "Password@123" },
        { name: "Valid Name", email: "cbool@tutionx.test", classId: true, password: "Password@123" },
        { name: "Valid Name", email: "cfloat@tutionx.test", classId: "5.5", password: "Password@123" }
      ];

      for (const payload of invalidCases) {
        const res = await callCallable("createStudent", payload, teacherToken);
        assert.equal(
          res.body.error?.status,
          "INVALID_ARGUMENT",
          `Expected INVALID_ARGUMENT for ${JSON.stringify(payload)}, got ${JSON.stringify(res)}`
        );
      }
    });

    it("creates student with custom claim, Firestore profile, and audit log, and rejects duplicates", async () => {
      const email = `new_student_${Date.now()}@tutionx.test`;
      const payload = {
        name: "  Kavya Rao  ",
        email,
        classId: "7",
        password: "Password@123"
      };

      const created = await callCallable("createStudent", payload, teacherToken);
      assert.equal(created.status, 200);
      const uid = created.body.result?.uid;
      assert.ok(uid);

      const authUser = await auth.getUser(uid);
      assert.equal(authUser.customClaims?.role, "student");
      assert.equal(authUser.displayName, "Kavya Rao");

      const userDoc = await db.doc(`users/${uid}`).get();
      assert.equal(userDoc.exists, true);
      assert.equal(userDoc.data().role, "student");
      assert.equal(userDoc.data().classId, 7);
      assert.equal(userDoc.data().active, true);

      const auditSnap = await db.collection("audit_logs").where("target", "==", uid).get();
      assert.equal(auditSnap.size, 1);
      assert.equal(auditSnap.docs[0].data().action, "createStudent");

      const dup = await callCallable("createStudent", payload, teacherToken);
      assert.equal(dup.body.error?.status, "ALREADY_EXISTS");
    });

    it("supports optional E.164 phoneNumber, rejects invalid phone formats, and rejects duplicate phones", async () => {
      const invalidPhones = ["9876543210", "+0123456789", "+91-9876543210", "abc"];
      for (const phoneNumber of invalidPhones) {
        const res = await callCallable(
          "createStudent",
          {
            name: "Bad Phone",
            email: `badphone_${Math.random().toString(36).slice(2)}@tutionx.test`,
            classId: 4,
            password: "Password@123",
            phoneNumber
          },
          teacherToken
        );
        assert.equal(res.body.error?.status, "INVALID_ARGUMENT");
      }

      const phone = "+919876500111";
      try {
        const existingPhoneUser = await auth.getUserByPhoneNumber(phone);
        await auth.deleteUser(existingPhoneUser.uid);
        await db.doc(`users/${existingPhoneUser.uid}`).delete().catch(() => {});
      } catch {
        // ignore if not present
      }
      const created = await callCallable(
        "createStudent",
        {
          name: "Phone Student",
          email: `phonestudent_${Date.now()}@tutionx.test`,
          classId: 6,
          password: "Password@123",
          phoneNumber: phone
        },
        teacherToken
      );
      assert.equal(created.status, 200);
      const uid = created.body.result?.uid;
      const authUser = await auth.getUser(uid);
      assert.equal(authUser.phoneNumber, phone);
      const userDoc = await db.doc(`users/${uid}`).get();
      assert.equal(userDoc.data().phoneNumber, phone);

      const dupPhone = await callCallable(
        "createStudent",
        {
          name: "Dup Phone Student",
          email: `dupphone_${Date.now()}@tutionx.test`,
          classId: 6,
          password: "Password@123",
          phoneNumber: phone
        },
        teacherToken
      );
      assert.equal(dupPhone.body.error?.status, "ALREADY_EXISTS");
    });
  });

  describe("checkPhoneLogin (non-enumerating + rate-limited)", () => {
    it("returns identical response for active student, teacher, inactive student, and unregistered phones", async () => {
      await clearRateLimits();
      const phones = [
        "+919800000005", // active student
        "+919800000001", // teacher
        "+919800000009", // inactive student
        "+919999988888"  // non-existent
      ];

      const results = [];
      for (const phoneNumber of phones) {
        const res = await callCallable("checkPhoneLogin", { phoneNumber });
        assert.equal(res.status, 200);
        results.push(res.body);
      }
      assert.deepEqual(results[0], results[1]);
      assert.deepEqual(results[1], results[2]);
      assert.deepEqual(results[2], results[3]);
      assert.deepEqual(results[0], { result: { allowed: true } });

      const badFormat = await callCallable("checkPhoneLogin", { phoneNumber: "9800000005" });
      assert.equal(badFormat.body.error?.status, "INVALID_ARGUMENT");
    });

    it("enforces per-phone rate limit atomically under parallel requests", async () => {
      await clearRateLimits();
      const targetPhone = "+919800001234";
      const responses = await Promise.all(
        Array.from({ length: 10 }, () => callCallable("checkPhoneLogin", { phoneNumber: targetPhone }))
      );
      const allowedCount = responses.filter((r) => r.status === 200).length;
      const blockedCount = responses.filter((r) => r.body.error?.status === "RESOURCE_EXHAUSTED").length;
      assert.equal(allowedCount, 5);
      assert.equal(blockedCount, 5);
    });

    it("ignores spoofed X-Forwarded-For headers when enforcing per-IP rate limit", async () => {
      await clearRateLimits();
      try {
        for (let i = 0; i < 30; i += 1) {
          const phone = `+9198100${String(10000 + i)}`;
          const res = await callCallable("checkPhoneLogin", { phoneNumber: phone }, null, {
            "X-Forwarded-For": `203.0.113.${(i % 200) + 1}`
          });
          assert.equal(res.status, 200);
        }
        const blocked = await callCallable(
          "checkPhoneLogin",
          { phoneNumber: "+919810099999" },
          null,
          { "X-Forwarded-For": "198.51.100.77" }
        );
        assert.equal(blocked.body.error?.status, "RESOURCE_EXHAUSTED");
      } finally {
        await clearRateLimits();
      }
    });
  });

  describe("completePhoneLogin (post-OTP enforcement)", () => {
    it("rejects unauthenticated callers", async () => {
      const res = await callCallable("completePhoneLogin", {}, null);
      assert.equal(res.body.error?.status, "UNAUTHENTICATED");
    });

    it("allows active student, rejects teacher and inactive student without deleting them", async () => {
      const ok = await callCallable("completePhoneLogin", {}, student5Token);
      assert.equal(ok.status, 200);
      assert.deepEqual(ok.body.result, { ok: true, role: "student" });

      const teacherRes = await callCallable("completePhoneLogin", {}, teacherToken);
      assert.equal(teacherRes.body.error?.status, "PERMISSION_DENIED");
      assert.ok((await auth.getUser("fn_teacher_1")).uid);

      const inactiveRes = await callCallable("completePhoneLogin", {}, inactiveStudentToken);
      assert.equal(inactiveRes.body.error?.status, "PERMISSION_DENIED");
      assert.ok((await auth.getUser("fn_student_inactive")).uid);
    });

    it("rejects authenticated non-phone/existing-profile user without role claim without deleting it", async () => {
      const res = await callCallable("completePhoneLogin", {}, noRoleToken);
      assert.equal(res.body.error?.status, "PERMISSION_DENIED");
      assert.equal((await auth.getUser("fn_norole")).uid, "fn_norole");
    });
  });

  describe("submitQuiz", () => {
    it("rejects unauthenticated and teacher callers", async () => {
      const unauth = await callCallable("submitQuiz", { quizId: "q_open", answers: [1, 2, 0] }, null);
      assert.equal(unauth.body.error?.status, "UNAUTHENTICATED");

      const asTeacher = await callCallable("submitQuiz", { quizId: "q_open", answers: [1, 2, 0] }, teacherToken);
      assert.equal(asTeacher.body.error?.status, "PERMISSION_DENIED");
    });

    it("rejects malformed quizId and invalid answers", async () => {
      const badIds = ["", "bad/path", "has space"];
      for (const quizId of badIds) {
        const res = await callCallable("submitQuiz", { quizId, answers: [0] }, student5Token);
        assert.equal(res.body.error?.status, "INVALID_ARGUMENT");
      }

      const badAnswers = [
        "not-an-array",
        [0, 1], // wrong length
        [0, 1, 4], // out of range
        [0, "2", 0], // string instead of integer
        [0, 1.5, 0] // float
      ];
      for (const answers of badAnswers) {
        const res = await callCallable("submitQuiz", { quizId: "q_open", answers }, student5Token);
        assert.equal(res.body.error?.status, "INVALID_ARGUMENT");
      }
    });

    it("enforces quiz existence, published state, availability window, class membership, and active status", async () => {
      const missing = await callCallable("submitQuiz", { quizId: "q_missing", answers: [0] }, student5Token);
      assert.equal(missing.body.error?.status, "NOT_FOUND");

      const draft = await callCallable("submitQuiz", { quizId: "q_draft", answers: [0] }, student5Token);
      assert.equal(draft.body.error?.status, "FAILED_PRECONDITION");

      const future = await callCallable("submitQuiz", { quizId: "q_future", answers: [0] }, student5Token);
      assert.equal(future.body.error?.status, "FAILED_PRECONDITION");

      const closed = await callCallable("submitQuiz", { quizId: "q_closed", answers: [0] }, student5Token);
      assert.equal(closed.body.error?.status, "DEADLINE_EXCEEDED");

      const wrongClass = await callCallable("submitQuiz", { quizId: "q_open", answers: [1, 2, 0] }, student8Token);
      assert.equal(wrongClass.body.error?.status, "PERMISSION_DENIED");

      const inactive = await callCallable("submitQuiz", { quizId: "q_open", answers: [1, 2, 0] }, inactiveStudentToken);
      assert.equal(inactive.body.error?.status, "PERMISSION_DENIED");
    });

    it("enforces duration on in_progress attempts", async () => {
      await db.doc("quiz_attempts/q_open_fn_student_5").set({
        quizId: "q_open",
        studentUid: "fn_student_5",
        status: "in_progress",
        startedAt: new Date(Date.now() - 20 * 60_000) // 20 mins ago > 15 min duration
      });

      const late = await callCallable("submitQuiz", { quizId: "q_open", answers: [1, 2, 0] }, student5Token);
      assert.equal(late.body.error?.status, "DEADLINE_EXCEEDED");
    });

    it("grades on server, stores attempt, hides answers when releaseAnswers=false, and blocks second attempt", async () => {
      const res = await callCallable("submitQuiz", { quizId: "q_open", answers: [1, 0, 0] }, student5Token);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.result, { score: 3, total: 5 });
      assert.equal(res.body.result.correctAnswers, undefined);

      const attemptDoc = await db.doc("quiz_attempts/q_open_fn_student_5").get();
      assert.equal(attemptDoc.exists, true);
      assert.equal(attemptDoc.data().score, 3);
      assert.equal(attemptDoc.data().total, 5);
      assert.equal(attemptDoc.data().status, "submitted");

      const second = await callCallable("submitQuiz", { quizId: "q_open", answers: [1, 2, 0] }, student5Token);
      assert.equal(second.body.error?.status, "ALREADY_EXISTS");
    });

    it("returns correctAnswers only when releaseAnswers=true", async () => {
      const res = await callCallable("submitQuiz", { quizId: "q_release", answers: [0, 1] }, student5Token);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.result, {
        score: 1,
        total: 2,
        correctAnswers: [0, 3]
      });
    });
  });
});
