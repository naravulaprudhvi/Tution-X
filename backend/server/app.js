const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const config = require("./config");
const {AppError, isPlainObject} = require("./common");
const authHandlers = require("./handlers/authHandlers");
const academicsHandlers = require("./handlers/academicsHandlers");
const paymentsHandlers = require("./handlers/paymentsHandlers");
const commsHandlers = require("./handlers/commsHandlers");
const liveClassHandlers = require("./handlers/liveClassHandlers");

const RPC_MAP = {
  createStudent: authHandlers.createStudent,
  updateStudent: authHandlers.updateStudent,
  setStudentStatus: authHandlers.setStudentStatus,
  saveTimetableSlot: academicsHandlers.saveTimetableSlot,
  saveAttendance: academicsHandlers.saveAttendance,
  recordLessonView: academicsHandlers.recordLessonView,
  submitAssignment: academicsHandlers.submitAssignment,
  gradeAssignment: academicsHandlers.gradeAssignment,
  saveQuizWithKey: academicsHandlers.saveQuizWithKey,
  deleteQuiz: academicsHandlers.deleteQuiz,
  getQuizKey: academicsHandlers.getQuizKey,
  startQuizAttempt: academicsHandlers.startQuizAttempt,
  submitQuiz: academicsHandlers.submitQuiz,
  publishQuizResults: academicsHandlers.publishQuizResults,
  createFeeRecords: paymentsHandlers.createFeeRecords,
  recordOfflinePayment: paymentsHandlers.recordOfflinePayment,
  createPaymentOrder: paymentsHandlers.createPaymentOrder,
  createPaymentQr: paymentsHandlers.createPaymentQr,
  checkPaymentQrStatus: paymentsHandlers.checkPaymentQrStatus,
  verifyPayment: paymentsHandlers.verifyPayment,
  triggerFeeReminders: paymentsHandlers.triggerFeeReminders,
  createLiveClass: liveClassHandlers.createLiveClass,
  updateLiveClass: liveClassHandlers.updateLiveClass,
  updateLiveClassStatus: liveClassHandlers.updateLiveClassStatus,
  requestJoinLiveClass: liveClassHandlers.requestJoinLiveClass,
  sendLiveClassReminder: liveClassHandlers.sendLiveClassReminder,
  getLiveClassAttendanceReport: liveClassHandlers.getLiveClassAttendanceReport,
  verifyLiveClassAttendance: liveClassHandlers.verifyLiveClassAttendance,
  getGoogleMeetConfigStatus: liveClassHandlers.getGoogleMeetConfigStatus,
  startGoogleOAuth: liveClassHandlers.startGoogleOAuth,
  disconnectGoogleAccount: liveClassHandlers.disconnectGoogleAccount,
  createAnnouncement: commsHandlers.createAnnouncement,
  sendChatMessage: commsHandlers.sendChatMessage,
  markConversationRead: commsHandlers.markConversationRead,
  markNotificationsRead: commsHandlers.markNotificationsRead,
  listTeachersForChat: commsHandlers.listTeachersForChat,
  updateNotificationPreferences: commsHandlers.updateNotificationPreferences
};

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon"
};

function readRawBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new AppError(413, "payload-too-large", "Request payload too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return;
  res.writeHead(statusCode, {"Content-Type": "application/json; charset=utf-8"});
  res.end(JSON.stringify(payload));
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin && config.APP_ORIGIN && origin === config.APP_ORIGIN) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  } else if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Razorpay-Signature, X-Razorpay-Event-Id");
}

function safeTimingEqual(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (!ba.length || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

async function handleApiRequest(req, res) {
  setCorsHeaders(req, res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || "/", "http://127.0.0.1");
  let pathname = url.pathname;
  if (pathname === "/api/index" || pathname === "/api/index.js") {
    const rewrittenPath = url.searchParams.get("__tx_path") || "";
    pathname = `/api/${rewrittenPath.replace(/^\/+/, "")}`;
  }

  if (pathname === "/api/health" || pathname === "/health") {
    sendJson(res, 200, {
      ok: true,
      service: "tution-x-supabase-node",
      timestamp: new Date().toISOString(),
      supabaseConfigured: Boolean(config.SUPABASE_URL && config.SUPABASE_SERVICE_ROLE_KEY),
      onesignalConfigured: Boolean(config.ONESIGNAL_APP_ID && config.ONESIGNAL_REST_API_KEY)
    });
    return;
  }

  // Public runtime client config (ONLY publishable/anon/public App IDs, NEVER secret keys!)
  if (pathname === "/api/public-config" && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      supabaseUrl: config.SUPABASE_URL,
      supabaseAnonKey: config.SUPABASE_ANON_KEY,
      onesignalAppId: config.ONESIGNAL_APP_ID
    });
    return;
  }

  if (pathname === "/api/webhooks/razorpay") {
    if (!Buffer.isBuffer(req.rawBody)) {
      const streamBuf = await readRawBody(req);
      if (streamBuf.length > 0) {
        req.rawBody = streamBuf;
      }
    }
    await paymentsHandlers.razorpayWebhookHandler(req, res);
    return;
  }

  if (pathname === "/api/cron/fee-reminders") {
    const authHdr = String(req.headers.authorization || "");
    const token = authHdr.startsWith("Bearer ") ? authHdr.slice(7).trim() : "";
    if (!config.CRON_SECRET || !safeTimingEqual(token, config.CRON_SECRET)) {
      sendJson(res, 401, {ok: false, error: {code: "unauthenticated", message: "Invalid cron secret."}});
      return;
    }
    const result = await paymentsHandlers.runFeeReminders(undefined, "cron");
    sendJson(res, 200, {ok: true, data: result});
    return;
  }

  if (pathname === "/api/cron/class-reminders") {
    const authHdr = String(req.headers.authorization || "");
    const token = authHdr.startsWith("Bearer ") ? authHdr.slice(7).trim() : "";
    if (!config.CRON_SECRET || !safeTimingEqual(token, config.CRON_SECRET)) {
      sendJson(res, 401, {ok: false, error: {code: "unauthenticated", message: "Invalid cron secret."}});
      return;
    }
    const result = await liveClassHandlers.runClassRemindersCron();
    sendJson(res, 200, {ok: true, data: result});
    return;
  }

  if (pathname === "/api/oauth/google/callback" && req.method === "GET") {
    const baseOrigin = String(config.APP_ORIGIN || "https://tution-x.vercel.app").replace(/\/$/, "");
    try {
      const outcome = await liveClassHandlers.handleGoogleOAuthCallback(url);
      const statusParam = outcome.ok ? "connected" : `error&reason=${encodeURIComponent(outcome.reason || "oauth_failed")}`;
      res.writeHead(302, {Location: `${baseOrigin}/dashboard.html?google_oauth=${statusParam}#live`});
      res.end();
    } catch (err) {
      const msg = encodeURIComponent(err instanceof AppError ? err.code : "oauth_error");
      res.writeHead(302, {Location: `${baseOrigin}/dashboard.html?google_oauth=error&reason=${msg}#live`});
      res.end();
    }
    return;
  }

  if (pathname.startsWith("/api/rpc/")) {
    if (req.method !== "POST") {
      sendJson(res, 405, {ok: false, error: {code: "method-not-allowed", message: "POST required."}});
      return;
    }
    const fnName = pathname.slice("/api/rpc/".length).trim();
    const handler = RPC_MAP[fnName];
    if (!handler) {
      sendJson(res, 404, {ok: false, error: {code: "not-found", message: `Unknown RPC endpoint: ${fnName}`}});
      return;
    }

    let body = {};
    try {
      const raw = Buffer.isBuffer(req.rawBody) ? req.rawBody : await readRawBody(req);
      if (raw.length > 0) {
        const parsed = JSON.parse(raw.toString("utf8"));
        body = isPlainObject(parsed) && isPlainObject(parsed.data) ? parsed.data : parsed;
      } else if (isPlainObject(req.body)) {
        body = isPlainObject(req.body.data) ? req.body.data : req.body;
      }
    } catch {
      sendJson(res, 400, {ok: false, error: {code: "invalid-argument", message: "Malformed JSON request body."}});
      return;
    }

    try {
      const result = await handler(req, body);
      sendJson(res, 200, {ok: true, data: result});
    } catch (err) {
      if (err instanceof AppError) {
        sendJson(res, err.statusCode, {ok: false, error: {code: err.code, message: err.message}});
        return;
      }
      console.error(`RPC error (${fnName}):`, err && err.message ? err.message : err);
      sendJson(res, 500, {ok: false, error: {code: "internal", message: "Internal server error."}});
    }
    return;
  }

  sendJson(res, 404, {ok: false, error: {code: "not-found", message: "API route not found."}});
}

function serveFrontendStatic(req, res) {
  const frontendDir = path.resolve(__dirname, "../../frontend");
  const url = new URL(req.url || "/", "http://127.0.0.1");
  let relPath = decodeURIComponent(url.pathname);
  if (relPath === "/") relPath = "/index.html";

  const target = path.resolve(frontendDir, `.${relPath}`);
  if (!target.startsWith(frontendDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.stat(target, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(target).toLowerCase();
    const headers = {"Content-Type": MIME_MAP[ext] || "application/octet-stream"};
    if (relPath === "/OneSignalSDKWorker.js") {
      headers["Service-Worker-Allowed"] = "/";
      headers["Cache-Control"] = "no-cache, max-age=0";
    }
    res.writeHead(200, headers);
    fs.createReadStream(target).pipe(res);
  });
}

async function handleRequest(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname.startsWith("/api/") || url.pathname === "/health") {
    await handleApiRequest(req, res);
    return;
  }
  serveFrontendStatic(req, res);
}

module.exports = {
  RPC_MAP,
  handleApiRequest,
  handleRequest
};
