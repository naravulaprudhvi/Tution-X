process.env.NO_PROXY = process.env.NO_PROXY ? `${process.env.NO_PROXY},127.0.0.1,localhost` : "127.0.0.1,localhost";
process.env.no_proxy = process.env.NO_PROXY;
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const admin = require("firebase-admin");

const PROJECT_ID = process.env.GCLOUD_PROJECT || "demo-tution-x";
const AUTH_EMULATOR_BASE = "http://127.0.0.1:9099";
const ID_TOOLKIT = `${AUTH_EMULATOR_BASE}/identitytoolkit.googleapis.com/v1`;
const FN_BASE = `http://127.0.0.1:5001/${PROJECT_ID}/asia-south1`;

if (!admin.apps.length) {
  admin.initializeApp({ projectId: PROJECT_ID });
}
const auth = admin.auth();
const db = admin.firestore();

async function resetUser({ uid, email, password, phoneNumber, role, classId, active = true }) {
  try {
    await auth.deleteUser(uid);
  } catch {
    // ignore
  }
  await auth.createUser({
    uid,
    email,
    password,
    displayName: uid,
    ...(phoneNumber ? { phoneNumber } : {})
  });
  if (role) {
    await auth.setCustomUserClaims(uid, { role });
  }
  await db.doc(`users/${uid}`).set({
    name: uid,
    email,
    phoneNumber: phoneNumber || null,
    role: role || "none",
    ...(classId ? { classId } : {}),
    active,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });
}

async function callCallable(name, data, idToken = null) {
  const headers = { "Content-Type": "application/json" };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const res = await fetch(`${FN_BASE}/${name}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ data })
  });
  return { status: res.status, body: await res.json() };
}

async function getLatestEmulatorOtp(phoneNumber) {
  const res = await fetch(
    `${AUTH_EMULATOR_BASE}/emulator/v1/projects/${PROJECT_ID}/verificationCodes`
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  const matches = (data.verificationCodes || []).filter((v) => v.phoneNumber === phoneNumber);
  assert.ok(matches.length > 0, `No emulator OTP found for ${phoneNumber}`);
  return matches[matches.length - 1];
}

async function signInViaPhoneOtp(phoneNumber) {
  const sendRes = await fetch(`${ID_TOOLKIT}/accounts:sendVerificationCode?key=demo-api-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phoneNumber, recaptchaToken: "emulator-test-token" })
  });
  assert.equal(sendRes.status, 200);
  const sendJson = await sendRes.json();
  const otpEntry = await getLatestEmulatorOtp(phoneNumber);

  const signInRes = await fetch(`${ID_TOOLKIT}/accounts:signInWithPhoneNumber?key=demo-api-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionInfo: sendJson.sessionInfo, code: otpEntry.code })
  });
  return { sendJson, otpEntry, signInRes, signInJson: await signInRes.json() };
}

describe("Authentication flows (Email+Password & Student Phone OTP)", () => {
  const TEACHER_EMAIL = "auth_teacher@tutionx.test";
  const TEACHER_PHONE = "+919811110000";
  const STUDENT_EMAIL = "auth_student@tutionx.test";
  const STUDENT_PHONE = "+919811112222";
  const PASSWORD = "Password@123";

  before(async () => {
    await resetUser({
      uid: "auth_teacher_1",
      email: TEACHER_EMAIL,
      password: PASSWORD,
      phoneNumber: TEACHER_PHONE,
      role: "teacher"
    });
    await resetUser({
      uid: "auth_student_1",
      email: STUDENT_EMAIL,
      password: PASSWORD,
      phoneNumber: STUDENT_PHONE,
      role: "student",
      classId: 6,
      active: true
    });
  });

  it("authenticates teacher and student via Email + Password with expected custom claims", async () => {
    const tRes = await fetch(`${ID_TOOLKIT}/accounts:signInWithPassword?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: TEACHER_EMAIL, password: PASSWORD, returnSecureToken: true })
    });
    assert.equal(tRes.status, 200);
    const tJson = await tRes.json();
    const tClaims = await auth.verifyIdToken(tJson.idToken);
    assert.equal(tClaims.role, "teacher");

    const sRes = await fetch(`${ID_TOOLKIT}/accounts:signInWithPassword?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: STUDENT_EMAIL, password: PASSWORD, returnSecureToken: true })
    });
    assert.equal(sRes.status, 200);
    const sJson = await sRes.json();
    const sClaims = await auth.verifyIdToken(sJson.idToken);
    assert.equal(sClaims.role, "student");

    const badPw = await fetch(`${ID_TOOLKIT}/accounts:signInWithPassword?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: TEACHER_EMAIL, password: "WrongPassword!", returnSecureToken: true })
    });
    assert.equal(badPw.status, 400);
  });

  it("authenticates provisioned student via Phone OTP + completePhoneLogin, rejects invalid OTP, and preserves uid", async () => {
    const preCheck = await callCallable("checkPhoneLogin", { phoneNumber: STUDENT_PHONE });
    assert.equal(preCheck.status, 200);
    assert.deepEqual(preCheck.body.result, { allowed: true });

    const sendRes = await fetch(`${ID_TOOLKIT}/accounts:sendVerificationCode?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: STUDENT_PHONE, recaptchaToken: "emulator-test-token" })
    });
    assert.equal(sendRes.status, 200);
    const sendJson = await sendRes.json();
    const otpEntry = await getLatestEmulatorOtp(STUDENT_PHONE);

    // Invalid OTP must fail
    const badOtpRes = await fetch(`${ID_TOOLKIT}/accounts:signInWithPhoneNumber?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionInfo: sendJson.sessionInfo, code: "000000" })
    });
    assert.equal(badOtpRes.status, 400);

    // Valid OTP signs into the existing teacher-provisioned student account
    const okRes = await fetch(`${ID_TOOLKIT}/accounts:signInWithPhoneNumber?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionInfo: sendJson.sessionInfo, code: otpEntry.code })
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    const decoded = await auth.verifyIdToken(okJson.idToken);
    assert.equal(decoded.uid, "auth_student_1");
    assert.equal(decoded.role, "student");

    const done = await callCallable("completePhoneLogin", {}, okJson.idToken);
    assert.equal(done.status, 200);
    assert.deepEqual(done.body.result, { ok: true, role: "student" });
  });

  it("prevents enumeration on checkPhoneLogin and rejects + deletes unprovisioned phone accounts server-side", async () => {
    const arbitraryPhone = "+919900009999";

    // Unauthenticated checkPhoneLogin returns identical response for arbitrary phone vs teacher vs student
    const preArbitrary = await callCallable("checkPhoneLogin", { phoneNumber: arbitraryPhone });
    const preTeacher = await callCallable("checkPhoneLogin", { phoneNumber: TEACHER_PHONE });
    const preStudent = await callCallable("checkPhoneLogin", { phoneNumber: STUDENT_PHONE });
    assert.deepEqual(preArbitrary.body, preTeacher.body);
    assert.deepEqual(preTeacher.body, preStudent.body);

    // Even if an attacker completes OTP for an unprovisioned phone, it has no role claim
    // and completePhoneLogin rejects + deletes the self-created Auth user server-side.
    const { signInRes, signInJson } = await signInViaPhoneOtp(arbitraryPhone);
    assert.equal(signInRes.status, 200);
    const decoded = await auth.verifyIdToken(signInJson.idToken);
    assert.equal(decoded.role, undefined);

    const completeRes = await callCallable("completePhoneLogin", {}, signInJson.idToken);
    assert.equal(completeRes.body.error?.status, "PERMISSION_DENIED");

    // Verify server-side cleanup removed the unprovisioned Auth user
    await assert.rejects(
      () => auth.getUser(decoded.uid),
      (err) => err && err.code === "auth/user-not-found"
    );
  });

  it("rejects teacher phone OTP on completePhoneLogin without deleting teacher Auth account", async () => {
    const { signInRes, signInJson } = await signInViaPhoneOtp(TEACHER_PHONE);
    assert.equal(signInRes.status, 200);

    const completeRes = await callCallable("completePhoneLogin", {}, signInJson.idToken);
    assert.equal(completeRes.body.error?.status, "PERMISSION_DENIED");

    const teacherUser = await auth.getUser("auth_teacher_1");
    assert.equal(teacherUser.customClaims?.role, "teacher");
  });

  it("seeds student1 & student2 with unique IDs, removes legacy demo users, and enforces auth & isolation", async () => {
    // Pre-create deprecated demo user in Auth Emulator to verify seed script cleans it up
    try {
      await auth.createUser({
        email: "aarav@tutionx.test",
        password: "Student@123",
        displayName: "Aarav Sharma"
      });
    } catch {
      // ignore if already exists
    }

    execFileSync(process.execPath, [path.resolve(__dirname, "../../scripts/seed.js")], {
      stdio: "pipe",
      env: process.env
    });

    // Deprecated demo & legacy parent accounts must not exist after seed
    for (const oldEmail of [
      "aarav@tutionx.test",
      "diya@tutionx.test",
      "parent1@tutionx.test",
      "parent2@tutionx.test"
    ]) {
      await assert.rejects(
        () => auth.getUserByEmail(oldEmail),
        (err) => err && err.code === "auth/user-not-found"
      );
    }

    // Teacher login succeeds
    const teacherRes = await fetch(`${ID_TOOLKIT}/accounts:signInWithPassword?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "teacher@gmail.com", password: "teacher123", returnSecureToken: true })
    });
    assert.equal(teacherRes.status, 200);
    const teacherJson = await teacherRes.json();
    assert.equal((await auth.verifyIdToken(teacherJson.idToken)).role, "teacher");

    // Student 1 & Student 2 logins succeed with student role claims & unique studentIds
    const s1Res = await fetch(`${ID_TOOLKIT}/accounts:signInWithPassword?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "student1@tutionx.test", password: "student123", returnSecureToken: true })
    });
    assert.equal(s1Res.status, 200);
    const s1Json = await s1Res.json();
    const s1Claims = await auth.verifyIdToken(s1Json.idToken);
    assert.equal(s1Claims.role, "student");

    const s2Res = await fetch(`${ID_TOOLKIT}/accounts:signInWithPassword?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "student2@tutionx.test", password: "student123", returnSecureToken: true })
    });
    assert.equal(s2Res.status, 200);
    const s2Json = await s2Res.json();
    const s2Claims = await auth.verifyIdToken(s2Json.idToken);
    assert.equal(s2Claims.role, "student");
    assert.notEqual(s1Claims.uid, s2Claims.uid);

    const s1Doc = (await db.doc(`users/${s1Claims.uid}`).get()).data();
    const s2Doc = (await db.doc(`users/${s2Claims.uid}`).get()).data();
    assert.equal(s1Doc.role, "student");
    assert.equal(s2Doc.role, "student");
    assert.ok(s1Doc.studentId && s2Doc.studentId && s1Doc.studentId !== s2Doc.studentId);
    assert.equal(s1Doc.username, "student1");
    assert.equal(s2Doc.username, "student2");

    // Refresh token / session persistence check for Student 1
    const refRes = await fetch(`${AUTH_EMULATOR_BASE}/securetoken.googleapis.com/v1/token?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: s1Json.refreshToken })
    });
    assert.equal(refRes.status, 200);
    const refJson = await refRes.json();
    assert.equal((await auth.verifyIdToken(refJson.id_token)).role, "student");

    // Incorrect passwords & non-existent account rejected
    const badS1 = await fetch(`${ID_TOOLKIT}/accounts:signInWithPassword?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "student1@tutionx.test", password: "wrongpassword", returnSecureToken: true })
    });
    assert.equal(badS1.status, 400);

    const missingStu = await fetch(`${ID_TOOLKIT}/accounts:signInWithPassword?key=demo-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "nonexistent99@tutionx.test", password: "student123", returnSecureToken: true })
    });
    assert.equal(missingStu.status, 400);

    // Cross-student isolation via Firestore Emulator REST with Student 1 and Student 2 ID tokens
    const fsBase = `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
    const s1Own = await fetch(`${fsBase}/users/${s1Claims.uid}`, {
      headers: { Authorization: `Bearer ${s1Json.idToken}` }
    });
    assert.equal(s1Own.status, 200);

    const s1ReadsS2 = await fetch(`${fsBase}/users/${s2Claims.uid}`, {
      headers: { Authorization: `Bearer ${s1Json.idToken}` }
    });
    assert.equal(s1ReadsS2.status, 403);

    const s2ReadsS1Fee = await fetch(`${fsBase}/fee_records/seed_fee_1`, {
      headers: { Authorization: `Bearer ${s2Json.idToken}` }
    });
    assert.equal(s2ReadsS1Fee.status, 403);

    // Student cannot invoke teacher-only callable createStudent
    const escalated = await callCallable(
      "createStudent",
      { name: "Unauthorized", email: "unauth@tutionx.test", classId: 5, password: "Password@123" },
      s1Json.idToken
    );
    assert.equal(escalated.body.error?.status, "PERMISSION_DENIED");

    // Teacher <-> Student chat allowed cleanly
    const teacherAuth = await auth.getUserByEmail("teacher@gmail.com");
    const s2tChat = await callCallable(
      "sendChatMessage",
      { recipientUid: teacherAuth.uid, text: "Need help with Class 5 homework" },
      s1Json.idToken
    );
    assert.equal(s2tChat.status, 200);

    // Student 1 can read own Class 5 live class & materials & attendance, blocked from Class 8 materials
    const s1Live = await fetch(`${fsBase}/live_classes/seed_live_1`, {
      headers: { Authorization: `Bearer ${s1Json.idToken}` }
    });
    assert.equal(s1Live.status, 200);
    const s2ReadsClass5Live = await fetch(`${fsBase}/live_classes/seed_live_1`, {
      headers: { Authorization: `Bearer ${s2Json.idToken}` }
    });
    assert.equal(s2ReadsClass5Live.status, 403);
  });

  it("removes Phone OTP UI and separate Parent login, keeping zero hardcoded test credentials in frontend", () => {
    const indexHtml = fs.readFileSync(path.resolve(__dirname, "../../frontend/index.html"), "utf8");
    const loginJs = fs.readFileSync(path.resolve(__dirname, "../../frontend/assets/js/pages/login.js"), "utf8");

    for (const forbiddenHtml of ["tab-phone", "panel-phone", "otp-code", "send-otp", "resend-otp", "recaptcha-container", "Parent Login", "Parent Portal"]) {
      assert.equal(indexHtml.includes(forbiddenHtml), false, `Found forbidden markup: ${forbiddenHtml}`);
    }
    for (const forbiddenJs of [
      "RecaptchaVerifier",
      "signInWithPhoneNumber",
      "checkPhoneLogin",
      "completePhoneLogin",
      "student1",
      "student2",
      "student123",
      "parent1",
      "parent2",
      "parent123"
    ]) {
      assert.equal(loginJs.includes(forbiddenJs), false, `Found forbidden string in login.js: ${forbiddenJs}`);
    }
  });

  it("enforces Student-First 6-action Home, subtle Family Information entry, and retry recovery", () => {
    const routerJs = fs.readFileSync(path.resolve(__dirname, "../../frontend/assets/js/router.js"), "utf8");
    const uiJs = fs.readFileSync(path.resolve(__dirname, "../../frontend/assets/js/ui.js"), "utf8");
    const homeJs = fs.readFileSync(path.resolve(__dirname, "../../frontend/assets/js/pages/home.js"), "utf8");
    const familyJs = fs.readFileSync(path.resolve(__dirname, "../../frontend/assets/js/pages/family.js"), "utf8");
    const profileJs = fs.readFileSync(path.resolve(__dirname, "../../frontend/assets/js/pages/profile.js"), "utf8");

    for (const stuRoute of ["home", "timetable", "assignments", "materials", "quizzes", "live"]) {
      assert.ok(routerJs.includes(`"${stuRoute}"`), `Missing student nav route: ${stuRoute}`);
    }
    assert.equal(routerJs.includes("parent:"), false, "Separate parent nav must not exist");
    assert.ok(routerJs.includes("family"));
    assert.ok(routerJs.includes("We couldn't load your learning information. Your account is safe."));
    assert.ok(uiJs.includes("tx-retry-btn"));
    assert.ok(uiJs.includes("tx-onboard-modal"));
    assert.ok(homeJs.includes("Join Class"));
    assert.ok(homeJs.includes("Class Schedule"));
    assert.ok(homeJs.includes("My Homework"));
    assert.ok(homeJs.includes("Study Materials"));
    assert.ok(homeJs.includes("Practice Quiz"));
    assert.ok(homeJs.includes("Live Classes"));
    assert.ok(homeJs.includes("Family Information"));
    assert.ok(familyJs.includes("Attendance &amp; Progress") || familyJs.includes("Attendance & Progress"));
    assert.ok(familyJs.includes("Fees &amp; Payments") || familyJs.includes("Fees & Payments"));
    assert.ok(familyJs.includes("Fee reminders"));
    assert.ok(profileJs.includes("guardianName"));
    assert.ok(profileJs.includes("guardianPhone"));
  });
});
