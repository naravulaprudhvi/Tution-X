const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const {createMemorySupabase} = require("./mockSupabase");

// Inject test environment BEFORE requiring backend modules
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_ANON_KEY = "anon-public-test-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret-test-key-never-expose";
process.env.ONESIGNAL_APP_ID = "11111111-1111-4111-8111-111111111111";
process.env.ONESIGNAL_REST_API_KEY = "";
process.env.CRON_SECRET = "cron_secret_token_32chars_min";
process.env.GOOGLE_CLIENT_ID = "test-google-client.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const TEACHER_UID = "00000000-0000-4000-a000-000000000011";
const STUDENT5_UID = "00000000-0000-4000-a000-000000000012";
const STUDENT6_UID = "00000000-0000-4000-a000-000000000013";
const INACTIVE_UID = "00000000-0000-4000-a000-000000000014";

const mem = createMemorySupabase(
  {
    profiles: [
      {id: TEACHER_UID, role: "teacher", name: "Teacher Meera", email: "teacher@gmail.com", active: true},
      {id: STUDENT5_UID, role: "student", name: "Class 5 Student", email: "stu5@tutionx.test", class_id: 5, active: true},
      {id: STUDENT6_UID, role: "student", name: "Class 6 Student", email: "stu6@tutionx.test", class_id: 6, active: true},
      {id: INACTIVE_UID, role: "student", name: "Inactive Student", email: "inact@tutionx.test", class_id: 5, active: false}
    ]
  },
  {
    "tok-teacher": {id: TEACHER_UID, email: "teacher@gmail.com", app_metadata: {role: "teacher"}},
    "tok-stu5": {id: STUDENT5_UID, email: "stu5@tutionx.test", app_metadata: {role: "student", classId: 5}},
    "tok-stu6": {id: STUDENT6_UID, email: "stu6@tutionx.test", app_metadata: {role: "student", classId: 6}},
    "tok-inact": {id: INACTIVE_UID, email: "inact@tutionx.test", app_metadata: {role: "student", classId: 5}}
  }
);

const supaAdminPath = require.resolve("../../backend/server/supabaseAdmin");
delete require.cache[supaAdminPath];
require.cache[supaAdminPath] = {
  id: supaAdminPath,
  filename: supaAdminPath,
  loaded: true,
  exports: {getSupabaseAdmin: () => mem}
};

// Re-require fresh server modules so mockSupabase binds cleanly
for (const mod of [
  "../../backend/server/config",
  "../../backend/server/common",
  "../../backend/server/onesignal",
  "../../backend/server/services/googleMeet",
  "../../backend/server/handlers/liveClassHandlers",
  "../../backend/server/handlers/commsHandlers",
  "../../backend/server/app"
]) {
  delete require.cache[require.resolve(mod)];
}

const {handleApiRequest} = require("../../backend/server/app");
const googleMeet = require("../../backend/server/services/googleMeet");

let server;
let baseUrl;

test.before(async () => {
  server = http.createServer((req, res) => {
    handleApiRequest(req, res).catch((err) => {
      res.writeHead(500);
      res.end(String(err));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

async function postRpc(fnName, data, token) {
  const res = await fetch(`${baseUrl}/api/rpc/${fnName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? {Authorization: `Bearer ${token}`} : {})
    },
    body: JSON.stringify({data})
  });
  const json = await res.json().catch(() => ({}));
  return {status: res.status, json};
}

test("Google Meet URL validation canonicalizes official links and blocks unsafe URLs", () => {
  const std = googleMeet.validateGoogleMeetUrl("  https://meet.google.com/AbC-dEfG-HiJ?authuser=0#hash ");
  assert.equal(std.canonicalUrl, "https://meet.google.com/abc-defg-hij");
  assert.equal(std.meetingCode, "abc-defg-hij");

  const lkp = googleMeet.validateGoogleMeetUrl("https://meet.google.com/lookup/cl5math001/");
  assert.equal(lkp.canonicalUrl, "https://meet.google.com/lookup/cl5math001");

  const badUrls = [
    "",
    "http://meet.google.com/abc-defg-hij",
    "https://meet.google.com/new",
    "https://meet.jit.si/tutionx-room",
    "https://evil.example.com/meet.google.com/abc-defg-hij",
    "https://user:pass@meet.google.com/abc-defg-hij",
    "https://meet.google.com:8443/abc-defg-hij",
    "https://meet.google.com/abc-defg-hij?redirect=https://evil.com",
    "https://meet.google.com/abc-defg-hij/extra",
    "javascript:alert(1)"
  ];
  for (const url of badUrls) {
    assert.throws(() => googleMeet.validateGoogleMeetUrl(url), (err) => err.statusCode === 400);
  }
});

test("Google OAuth AES-256-GCM encryption and HMAC state signing round-trip securely", () => {
  const cipher = googleMeet.encryptToken("ya29.secret_refresh_token_123");
  assert.match(cipher, /^v1:[a-f0-9]+:[a-f0-9]+:[a-f0-9]+$/);
  assert.equal(googleMeet.decryptToken(cipher), "ya29.secret_refresh_token_123");

  const state = googleMeet.signOAuthState({
    teacherUid: TEACHER_UID,
    nonce: "abc123",
    exp: Date.now() + 60_000,
    redirectUri: "https://tution-x.vercel.app/api/oauth/google/callback"
  });
  const decoded = googleMeet.verifyOAuthState(state);
  assert.equal(decoded.teacherUid, TEACHER_UID);

  // Tampered state must fail
  assert.throws(() => googleMeet.verifyOAuthState(`${state}tamper`), (err) => err.statusCode === 403);
});

test("Teacher live class scheduling rejects overlap, enforces RBAC, protects links, and tracks join attendance verification", async () => {
  const startIso = new Date(Date.now() + 10 * 60_000).toISOString();

  // Student cannot schedule class
  const stuCreate = await postRpc("createLiveClass", {
    classId: 5,
    title: "Unauthorized Class",
    subjectName: "Science",
    scheduledAt: startIso,
    durationMinutes: 45,
    meetingUrl: "https://meet.google.com/abc-defg-hij"
  }, "tok-stu5");
  assert.equal(stuCreate.status, 403);

  // Teacher schedules valid Google Meet class for Class 5
  const createRes = await postRpc("createLiveClass", {
    classId: 5,
    title: "Algebra Basics",
    subjectName: "Maths",
    description: "Keep notebook ready",
    scheduledAt: startIso,
    durationMinutes: 45,
    meetingUrl: "https://meet.google.com/xyz-abcd-efg"
  }, "tok-teacher");
  assert.equal(createRes.status, 200);
  const {liveClassId} = createRes.json.data;

  // Overlapping schedule for the same teacher is rejected with 409
  const overlapRes = await postRpc("createLiveClass", {
    classId: 6,
    title: "Conflicting Science",
    subjectName: "Science",
    scheduledAt: new Date(Date.parse(startIso) + 15 * 60_000).toISOString(),
    durationMinutes: 45,
    meetingUrl: "https://meet.google.com/qrs-tuvw-xyz"
  }, "tok-teacher");
  assert.equal(overlapRes.status, 409);

  // Verify join_url on live_classes table is blank so students cannot inspect Meet link via table read
  const rowInDb = (await mem.from("live_classes").select("*").eq("id", liveClassId).single()).data;
  assert.equal(rowInDb.join_url, "");

  // Student in Class 5 cannot join while still scheduled
  const earlyJoin = await postRpc("requestJoinLiveClass", {liveClassId}, "tok-stu5");
  assert.equal(earlyJoin.status, 409);

  // Teacher marks Starting soon -> students still cannot join, teacher CAN pre-open Meet
  assert.equal((await postRpc("updateLiveClassStatus", {liveClassId, status: "starting_soon"}, "tok-teacher")).status, 200);
  assert.equal((await postRpc("requestJoinLiveClass", {liveClassId}, "tok-stu5")).status, 409);
  const teacherOpen = await postRpc("requestJoinLiveClass", {liveClassId}, "tok-teacher");
  assert.equal(teacherOpen.status, 200);
  assert.equal(teacherOpen.json.data.joinUrl, "https://meet.google.com/xyz-abcd-efg");

  // Teacher reschedules topic/link cleanly
  const updRes = await postRpc("updateLiveClass", {
    liveClassId,
    title: "Algebra Linear Equations",
    meetingUrl: "https://meet.google.com/mmm-nnnn-ooo"
  }, "tok-teacher");
  assert.equal(updRes.status, 200);

  // Cron 15m reminder endpoint requires secret and deduplicates repeats
  const unauthCron = await fetch(`${baseUrl}/api/cron/class-reminders`);
  assert.equal(unauthCron.status, 401);
  const cron1 = await fetch(`${baseUrl}/api/cron/class-reminders`, {
    headers: {Authorization: `Bearer ${process.env.CRON_SECRET}`}
  });
  assert.equal(cron1.status, 200);
  const cron1Json = await cron1.json();
  assert.equal(cron1Json.data.sent15m, 1);

  const cron2 = await fetch(`${baseUrl}/api/cron/class-reminders`, {
    headers: {Authorization: `Bearer ${process.env.CRON_SECRET}`}
  });
  const cron2Json = await cron2.json();
  assert.equal(cron2Json.data.sent15m, 0);

  // Teacher starts class -> Live now
  assert.equal((await postRpc("updateLiveClassStatus", {liveClassId, status: "live"}, "tok-teacher")).status, 200);

  // Class 6 student is denied (cross-class isolation); inactive student is denied
  assert.equal((await postRpc("requestJoinLiveClass", {liveClassId}, "tok-stu6")).status, 403);
  assert.equal((await postRpc("requestJoinLiveClass", {liveClassId}, "tok-inact")).status, 403);

  // Enrolled Class 5 student joins -> gets validated Meet URL and attendance_pending record
  const stuJoin = await postRpc("requestJoinLiveClass", {liveClassId}, "tok-stu5");
  assert.equal(stuJoin.status, 200);
  assert.equal(stuJoin.json.data.joinUrl, "https://meet.google.com/mmm-nnnn-ooo");
  assert.equal(stuJoin.json.data.attendanceStatus, "attendance_pending");

  // Second click increments click_count without duplicating row
  await postRpc("requestJoinLiveClass", {liveClassId}, "tok-stu5");
  const attReport = await postRpc("getLiveClassAttendanceReport", {liveClassId}, "tok-teacher");
  assert.equal(attReport.status, 200);
  assert.equal(attReport.json.data.roster.length, 1);
  assert.equal(attReport.json.data.roster[0].clickCount, 2);
  assert.equal(attReport.json.data.roster[0].attendanceStatus, "attendance_pending");

  // Teacher verifies attendance and syncs to daily attendance ledger
  const syncDate = new Date().toISOString().slice(0, 10);
  const verifyRes = await postRpc("verifyLiveClassAttendance", {
    liveClassId,
    syncToDailyAttendance: true,
    date: syncDate,
    entries: [{studentUid: STUDENT5_UID, studentName: "Class 5 Student", status: "verified_present"}]
  }, "tok-teacher");
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.json.data.syncedCount, 1);

  const dailyAtt = await mem.from("attendance").select("*").eq("id", `5_${syncDate}_${STUDENT5_UID}`).single();
  assert.equal(dailyAtt.data.status, "present");

  // Teacher completes class -> further student joins are blocked
  assert.equal((await postRpc("updateLiveClassStatus", {liveClassId, status: "completed"}, "tok-teacher")).status, 200);
  assert.equal((await postRpc("requestJoinLiveClass", {liveClassId}, "tok-stu5")).status, 409);
});

test("Class cancellation notifies class and permanently locks class against joining or restarting", async () => {
  const futureIso = new Date(Date.now() + 4 * 60 * 60_000).toISOString();
  const created = await postRpc("createLiveClass", {
    classId: 6,
    title: "Physics Optics",
    subjectName: "Science",
    scheduledAt: futureIso,
    durationMinutes: 40,
    meetingUrl: "https://meet.google.com/ppp-qqqq-rrr"
  }, "tok-teacher");
  assert.equal(created.status, 200);
  const {liveClassId} = created.json.data;

  const cancelled = await postRpc("updateLiveClassStatus", {
    liveClassId,
    status: "cancelled",
    cancelReason: "Teacher unavailable"
  }, "tok-teacher");
  assert.equal(cancelled.status, 200);

  assert.equal((await postRpc("requestJoinLiveClass", {liveClassId}, "tok-stu6")).status, 409);
  assert.equal((await postRpc("updateLiveClassStatus", {liveClassId, status: "live"}, "tok-teacher")).status, 409);
});

test("Optional Method B Google OAuth config status, Calendar auto-creation mock, and disconnect flow", async () => {
  // Teacher sees oauthConfigured = true, connected = false initially
  const st0 = await postRpc("getGoogleMeetConfigStatus", {}, "tok-teacher");
  assert.equal(st0.status, 200);
  assert.equal(st0.json.data.oauthConfigured, true);
  assert.equal(st0.json.data.connected, false);

  const startRes = await postRpc("startGoogleOAuth", {}, "tok-teacher");
  assert.equal(startRes.status, 200);
  assert.match(startRes.json.data.authUrl, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);

  // Seed connected teacher_integrations row with encrypted token
  await mem.from("teacher_integrations").upsert({
    teacher_uid: TEACHER_UID,
    provider: "google_meet",
    google_email: "teacher.workspace@school.org",
    encrypted_access_token: googleMeet.encryptToken("mock-access-token"),
    encrypted_refresh_token: googleMeet.encryptToken("mock-refresh-token"),
    token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
    status: "connected"
  }, {onConflict: "teacher_uid,provider"});

  const st1 = await postRpc("getGoogleMeetConfigStatus", {}, "tok-teacher");
  assert.equal(st1.json.data.connected, true);
  assert.equal(st1.json.data.googleEmail, "teacher.workspace@school.org");

  // Mock fetch temporarily for Calendar conference creation
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).startsWith("https://www.googleapis.com/calendar/v3/calendars/primary/events")) {
      return new Response(JSON.stringify({
        id: "gcal_evt_123",
        hangoutLink: "https://meet.google.com/aut-omee-tco",
        conferenceData: {conferenceId: "aut-omee-tco"}
      }), {status: 200, headers: {"Content-Type": "application/json"}});
    }
    return realFetch(url, opts);
  };

  try {
    const autoClass = await postRpc("createLiveClass", {
      classId: 5,
      title: "Auto Meet Lesson",
      subjectName: "English",
      scheduledAt: new Date(Date.now() + 8 * 60 * 60_000).toISOString(),
      durationMinutes: 30,
      creationMode: "google_oauth"
    }, "tok-teacher");
    assert.equal(autoClass.status, 200);
    assert.equal(autoClass.json.data.joinUrl, "https://meet.google.com/aut-omee-tco");
  } finally {
    global.fetch = realFetch;
  }

  // Disconnect wipes tokens safely
  const disconn = await postRpc("disconnectGoogleAccount", {}, "tok-teacher");
  assert.equal(disconn.status, 200);
  assert.equal(disconn.json.data.connected, false);
  const stored = await mem.from("teacher_integrations").select("*").eq("teacher_uid", TEACHER_UID).single();
  assert.equal(stored.data.encrypted_access_token, "");
  assert.equal(stored.data.encrypted_refresh_token, "");
  assert.equal(stored.data.status, "disconnected");
});

test("Vercel Google OAuth callback and class-reminders cron entrypoints delegate safely", async () => {
  const cronFn = require("../../api/cron/class-reminders");
  const oauthCallbackFn = require("../../api/oauth/google/callback");
  assert.equal(typeof cronFn, "function");
  assert.equal(typeof oauthCallbackFn, "function");

  const mockRes = () => {
    const out = {statusCode: 0, headers: {}, body: "", writableEnded: false};
    out.setHeader = (k, v) => { out.headers[k] = v; };
    out.writeHead = (code, hdrs = {}) => { out.statusCode = code; Object.assign(out.headers, hdrs); };
    out.end = (chunk = "") => { out.body = String(chunk || ""); out.writableEnded = true; };
    return out;
  };

  const unauthRes = mockRes();
  await cronFn({method: "GET", url: "/api/cron/class-reminders", headers: {}}, unauthRes);
  assert.equal(unauthRes.statusCode, 401);

  const cbErrRes = mockRes();
  await oauthCallbackFn({method: "GET", url: "/api/oauth/google/callback?error=access_denied", headers: {}}, cbErrRes);
  assert.equal(cbErrRes.statusCode, 302);
  assert.match(cbErrRes.headers.Location, /google_oauth=error/);
});
