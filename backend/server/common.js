const crypto = require("node:crypto");
const {getSupabaseAdmin} = require("./supabaseAdmin");
const {sendOneSignalPush} = require("./onesignal");

class AppError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const isPlainObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

const parseTimestampMs = (value) => {
  if (value === undefined || value === null || value === "") return null;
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
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(s) ? s : null;
};

const timeToMinutes = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

const hashIdentifier = (value) =>
  crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 32);

async function enforceRateLimit(scope, identifier, maxRequests, windowMs) {
  const supabase = getSupabaseAdmin();
  const id = `${scope}_${hashIdentifier(identifier)}`;
  const nowMs = Date.now();

  const {data: existing} = await supabase.from("rate_limits").select("*").eq("id", id).maybeSingle();
  if (!existing || nowMs - Number(existing.window_start_ms || 0) >= windowMs) {
    await supabase.from("rate_limits").upsert({
      id,
      scope,
      count: 1,
      window_start_ms: nowMs,
      updated_at: new Date().toISOString()
    });
    return;
  }

  if (Number(existing.count || 0) >= maxRequests) {
    throw new AppError(429, "resource-exhausted", "Too many attempts. Wait a few minutes and try again.");
  }

  await supabase
    .from("rate_limits")
    .update({count: Number(existing.count || 0) + 1, updated_at: new Date().toISOString()})
    .eq("id", id);
}

/**
 * Verifies Supabase Bearer JWT and checks server-side profiles row (never trusts client roles).
 */
async function authenticateRequest(req, allowedRoles = null) {
  const authHeader = (req.headers && (req.headers.authorization || req.headers.Authorization)) || "";
  const match = /^Bearer\s+(.+)$/i.exec(String(authHeader));
  if (!match) {
    throw new AppError(401, "unauthenticated", "Sign in first.");
  }
  const token = match[1].trim();
  const supabase = getSupabaseAdmin();

  const {data: userData, error: authErr} = await supabase.auth.getUser(token);
  if (authErr || !userData || !userData.user) {
    throw new AppError(401, "unauthenticated", "Your session expired. Sign in again.");
  }

  const user = userData.user;
  const {data: profile, error: profErr} = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (profErr || !profile || profile.active !== true) {
    throw new AppError(403, "permission-denied", "Account is inactive or profile missing.");
  }

  if (Array.isArray(allowedRoles) && !allowedRoles.includes(profile.role)) {
    throw new AppError(403, "permission-denied", "You do not have permission for this action.");
  }

  return {uid: user.id, user, profile, supabase};
}

async function requireActiveTeacher(req) {
  return authenticateRequest(req, ["teacher", "admin"]);
}

async function requireActiveStudent(req) {
  return authenticateRequest(req, ["student"]);
}

async function writeAuditLog(action, actorUid, target = "", metadata = {}) {
  const supabase = getSupabaseAdmin();
  await supabase.from("audit_logs").insert({
    action,
    actor_uid: String(actorUid),
    target: String(target || ""),
    metadata
  });
}

async function sendUserNotifications({uids, type, title, body, linkHash = "#home", eventKey = null}) {
  const uniqueUids = Array.from(new Set((uids || []).filter(Boolean)));
  if (uniqueUids.length === 0) return {notified: 0, pushStatus: "skipped"};

  const supabase = getSupabaseAdmin();
  const rows = uniqueUids.map((uid) => ({
    user_id: uid,
    type: String(type || "info"),
    title: String(title || "").slice(0, 140),
    body: String(body || "").slice(0, 500),
    link_hash: String(linkHash || "#home"),
    event_key: eventKey ? `${eventKey}_${uid}` : null,
    read: false
  }));

  if (eventKey) {
    await supabase.from("notifications").upsert(rows, {onConflict: "event_key", ignoreDuplicates: true});
  } else {
    await supabase.from("notifications").insert(rows);
  }

  const pushRes = await sendOneSignalPush({
    userIds: uniqueUids,
    title,
    body,
    linkHash,
    type,
    eventKey
  });

  return {notified: uniqueUids.length, push: pushRes};
}

async function notifyClass({classId, type, title, body, linkHash, eventKey = null}) {
  const supabase = getSupabaseAdmin();
  let query = supabase.from("profiles").select("id").eq("role", "student").eq("active", true);
  if (classId !== "all" && classId !== undefined && classId !== null) {
    const c = parseClassId(classId);
    if (c === null) return {notified: 0, pushStatus: "skipped"};
    query = query.eq("class_id", c);
  }
  const {data} = await query;
  const uids = (data || []).map((r) => r.id);
  return sendUserNotifications({uids, type, title, body, linkHash, eventKey});
}

module.exports = {
  AppError,
  isPlainObject,
  parseTimestampMs,
  parseClassId,
  parsePhoneE164,
  parseDateStr,
  parseTimeStr,
  timeToMinutes,
  hashIdentifier,
  enforceRateLimit,
  authenticateRequest,
  requireActiveTeacher,
  requireActiveStudent,
  writeAuditLog,
  sendUserNotifications,
  notifyClass
};
