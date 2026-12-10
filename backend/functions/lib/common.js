const crypto = require("node:crypto");
const {HttpsError} = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const {FieldValue} = require("firebase-admin/firestore");

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();
const opts = {region: "asia-south1"};

const serverTimestamp = () =>
  (admin.firestore && admin.firestore.FieldValue
    ? admin.firestore.FieldValue.serverTimestamp()
    : FieldValue.serverTimestamp());

const isPlainObject = (v) =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const parseTimestampMs = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const parseClassId = (value) => {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 1 && value <= 10 ? value : null;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isInteger(n) && n >= 1 && n <= 10 ? n : null;
  }
  return null;
};

const parsePhoneE164 = (value) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return /^\+[1-9]\d{6,14}$/.test(trimmed) ? trimmed : null;
};

const parseDateStr = (value) => {
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().startsWith(s) ? s : null;
};

const parseTimeStr = (value) => {
  if (typeof value !== "string") return null;
  const s = value.trim();
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  return m ? s : null;
};

const timeToMinutes = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

const hashIdentifier = (value) =>
  crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 32);

const normalizeIp = (ip) => {
  if (typeof ip !== "string") return "";
  const trimmed = ip.trim();
  if (!trimmed) return "";
  return trimmed.startsWith("::ffff:") ? trimmed.slice(7) : trimmed;
};

const getClientIp = (req) => {
  const raw = req && req.rawRequest;
  if (!raw) return "unknown";

  const behindGfe =
    Boolean(process.env.K_SERVICE) && process.env.FUNCTIONS_EMULATOR !== "true";

  if (behindGfe) {
    const fwd = raw.headers && raw.headers["x-forwarded-for"];
    if (typeof fwd === "string" && fwd.trim()) {
      const parts = fwd.split(",").map(normalizeIp).filter(Boolean);
      if (parts.length > 0) {
        return parts[parts.length - 1];
      }
    }
  }

  return normalizeIp(raw.socket && raw.socket.remoteAddress) || "unknown";
};

const enforceRateLimit = async (scope, identifier, maxRequests, windowMs) => {
  const docId = `${scope}_${hashIdentifier(identifier)}`;
  const ref = db.doc(`rate_limits/${docId}`);
  const nowMs = Date.now();

  await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists) {
      t.set(ref, {
        scope,
        count: 1,
        windowStartMs: nowMs,
        updatedAt: serverTimestamp()
      });
      return;
    }

    const data = snap.data();
    const windowStartMs = typeof data.windowStartMs === "number" ? data.windowStartMs : 0;
    const count = typeof data.count === "number" ? data.count : 0;

    if (nowMs - windowStartMs >= windowMs) {
      t.set(ref, {
        scope,
        count: 1,
        windowStartMs: nowMs,
        updatedAt: serverTimestamp()
      });
      return;
    }

    if (count >= maxRequests) {
      throw new HttpsError(
        "resource-exhausted",
        "Too many attempts. Wait a few minutes and try again."
      );
    }

    t.update(ref, {
      count: count + 1,
      updatedAt: serverTimestamp()
    });
  });
};

const requireRole = (req, role) => {
  if (!req.auth) {
    throw new HttpsError("unauthenticated", "Sign in first.");
  }
  if (!req.auth.token || req.auth.token.role !== role) {
    throw new HttpsError("permission-denied", "Not allowed.");
  }
};

const requireActiveUser = async (req, role) => {
  requireRole(req, role);
  const snap = await db.doc(`users/${req.auth.uid}`).get();
  if (!snap.exists || snap.data().role !== role || snap.data().active !== true) {
    throw new HttpsError("permission-denied", "Account is inactive or missing.");
  }
  return {uid: req.auth.uid, profile: snap.data()};
};

const sendUserNotifications = async ({uids, type, title, body, linkHash = "#home"}) => {
  const uniqueUids = Array.from(new Set((uids || []).filter(Boolean)));
  if (uniqueUids.length === 0) return {notified: 0, pushSent: 0};

  // Write in-app notification docs in batches of 400
  for (let i = 0; i < uniqueUids.length; i += 400) {
    const slice = uniqueUids.slice(i, i + 400);
    const batch = db.batch();
    for (const uid of slice) {
      const ref = db.collection(`notifications/${uid}/items`).doc();
      batch.set(ref, {
        type: String(type || "info"),
        title: String(title || "").slice(0, 140),
        body: String(body || "").slice(0, 500),
        linkHash: String(linkHash || "#home"),
        read: false,
        createdAt: serverTimestamp()
      });
    }
    await batch.commit();
  }

  // Best-effort FCM push delivery if user_devices/{uid} has tokens
  let pushSent = 0;
  try {
    const deviceSnaps = await Promise.all(
      uniqueUids.map((uid) => db.doc(`user_devices/${uid}`).get())
    );
    const tokens = [];
    for (const snap of deviceSnaps) {
      if (snap.exists && Array.isArray(snap.data().fcmTokens)) {
        for (const t of snap.data().fcmTokens) {
          if (typeof t === "string" && t.length > 10) tokens.push(t);
        }
      }
    }
    if (tokens.length > 0 && process.env.FUNCTIONS_EMULATOR !== "true") {
      const resp = await admin.messaging().sendEachForMulticast({
        tokens: tokens.slice(0, 500),
        notification: {
          title: String(title || "Tution X").slice(0, 120),
          body: String(body || "").slice(0, 240)
        },
        data: {linkHash: String(linkHash || "#home"), type: String(type || "info")}
      });
      pushSent = resp.successCount || 0;
    }
  } catch (err) {
    logger.warn("FCM multicast skipped or failed", {message: err && err.message});
  }

  return {notified: uniqueUids.length, pushSent};
};

const notifyClass = async ({classId, type, title, body, linkHash}) => {
  let q = db.collection("users").where("role", "==", "student").where("active", "==", true);
  if (classId !== "all" && classId !== undefined && classId !== null) {
    const c = parseClassId(classId);
    if (c === null) return {notified: 0, pushSent: 0};
    q = q.where("classId", "==", c);
  }
  const snap = await q.get();
  const uids = snap.docs.map((d) => d.id);
  return sendUserNotifications({uids, type, title, body, linkHash});
};

module.exports = {
  admin,
  db,
  logger,
  HttpsError,
  opts,
  serverTimestamp,
  isPlainObject,
  parseTimestampMs,
  parseClassId,
  parsePhoneE164,
  parseDateStr,
  parseTimeStr,
  timeToMinutes,
  hashIdentifier,
  getClientIp,
  enforceRateLimit,
  requireRole,
  requireActiveUser,
  sendUserNotifications,
  notifyClass
};
