const crypto = require("node:crypto");
const config = require("../config");
const {AppError} = require("../common");

const MEET_HOST = "meet.google.com";
const STANDARD_CODE_RE = /^\/([a-z]{3}-[a-z]{4}-[a-z]{3})$/i;
const LOOKUP_CODE_RE = /^\/lookup\/([a-zA-Z0-9_-]{6,64})$/;
const SUSPICIOUS_PARAMS = new Set(["url", "redirect", "redirect_uri", "continue", "next", "target", "dest", "u", "q"]);

/**
 * Strictly validate and canonicalize a Google Meet HTTPS URL.
 * Rejects non-HTTPS, non-meet.google.com hosts, Jitsi URLs, /new launcher links,
 * credentials/ports, extra path segments, and open-redirect query parameters.
 */
function validateGoogleMeetUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    throw new AppError(400, "invalid-argument", "Enter a valid Google Meet link (for example https://meet.google.com/abc-defg-hij).");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500 || /[\s<>"'`]/.test(trimmed)) {
    throw new AppError(400, "invalid-argument", "Enter a valid Google Meet link with no spaces or extra text.");
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError(400, "invalid-argument", "Enter a valid Google Meet URL starting with https://meet.google.com/.");
  }

  if (parsed.protocol !== "https:") {
    throw new AppError(400, "invalid-argument", "Google Meet links must use https://.");
  }
  if (parsed.username || parsed.password || parsed.port) {
    throw new AppError(400, "invalid-argument", "Google Meet link contains unsupported URL credentials or port.");
  }
  if (parsed.hostname.toLowerCase() !== MEET_HOST) {
    throw new AppError(400, "invalid-argument", "Only official Google Meet links (https://meet.google.com/...) are supported.");
  }

  for (const key of parsed.searchParams.keys()) {
    if (SUSPICIOUS_PARAMS.has(key.toLowerCase())) {
      throw new AppError(400, "invalid-argument", "Meeting URL contains disallowed redirect parameters.");
    }
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  if (!normalizedPath || normalizedPath.toLowerCase() === "/new") {
    throw new AppError(
      400,
      "invalid-argument",
      "Paste the actual meeting room link (https://meet.google.com/xxx-xxxx-xxx), not meet.google.com/new."
    );
  }

  const stdMatch = STANDARD_CODE_RE.exec(normalizedPath);
  if (stdMatch) {
    const meetingCode = stdMatch[1].toLowerCase();
    return {
      canonicalUrl: `https://${MEET_HOST}/${meetingCode}`,
      meetingCode,
      format: "standard"
    };
  }

  const lookupMatch = LOOKUP_CODE_RE.exec(normalizedPath);
  if (lookupMatch) {
    const meetingCode = lookupMatch[1];
    return {
      canonicalUrl: `https://${MEET_HOST}/lookup/${meetingCode}`,
      meetingCode,
      format: "lookup"
    };
  }

  throw new AppError(
    400,
    "invalid-argument",
    "Google Meet link must match https://meet.google.com/abc-defg-hij or /lookup/<code>."
  );
}

function getEncryptionKeyBytes() {
  const secret = String(config.GOOGLE_TOKEN_ENCRYPTION_KEY || "").trim();
  if (!secret || secret.length < 16) {
    throw new AppError(
      503,
      "failed-precondition",
      "GOOGLE_TOKEN_ENCRYPTION_KEY is not configured on the backend."
    );
  }
  if (/^[a-fA-F0-9]{64}$/.test(secret)) {
    return Buffer.from(secret, "hex");
  }
  return crypto.createHash("sha256").update(secret, "utf8").digest();
}

function getOAuthSigningSecret() {
  const secret = String(config.GOOGLE_CLIENT_SECRET || config.GOOGLE_TOKEN_ENCRYPTION_KEY || "").trim();
  if (!secret) {
    throw new AppError(503, "failed-precondition", "Google OAuth signing secret is not configured.");
  }
  return secret;
}

function encryptToken(plaintext) {
  const text = String(plaintext || "");
  if (!text) return "";
  const key = getEncryptionKeyBytes();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

function decryptToken(payload) {
  const raw = String(payload || "");
  if (!raw) return "";
  const parts = raw.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted token format.");
  }
  const key = getEncryptionKeyBytes();
  const iv = Buffer.from(parts[1], "hex");
  const tag = Buffer.from(parts[2], "hex");
  const data = Buffer.from(parts[3], "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

function isGoogleOAuthConfigured() {
  return Boolean(
    config.GOOGLE_CLIENT_ID &&
    config.GOOGLE_CLIENT_SECRET &&
    config.GOOGLE_TOKEN_ENCRYPTION_KEY &&
    config.GOOGLE_TOKEN_ENCRYPTION_KEY.length >= 16
  );
}

function resolveGoogleRedirectUri(requestOrigin) {
  if (config.GOOGLE_REDIRECT_URI) return config.GOOGLE_REDIRECT_URI;
  const origin = String(requestOrigin || config.APP_ORIGIN || "https://tution-x.vercel.app").replace(/\/$/, "");
  return `${origin}/api/oauth/google/callback`;
}

function signOAuthState(payload) {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getOAuthSigningSecret())
    .update(data)
    .digest("base64url");
  return `${data}.${sig}`;
}

function verifyOAuthState(stateToken) {
  if (typeof stateToken !== "string" || !stateToken.includes(".")) {
    throw new AppError(400, "invalid-argument", "Invalid Google OAuth state parameter.");
  }
  const [data, sig] = stateToken.split(".", 2);
  const expected = crypto
    .createHmac("sha256", getOAuthSigningSecret())
    .update(data)
    .digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new AppError(403, "permission-denied", "Google OAuth state verification failed.");
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  } catch {
    throw new AppError(400, "invalid-argument", "Corrupted Google OAuth state.");
  }
  if (!parsed || !parsed.teacherUid || !parsed.exp || Date.now() > parsed.exp) {
    throw new AppError(400, "deadline-exceeded", "Google authorization session expired. Please try connecting again.");
  }
  return parsed;
}

function buildGoogleAuthUrl({teacherUid, requestOrigin, nonce}) {
  if (!isGoogleOAuthConfigured()) {
    throw new AppError(
      503,
      "failed-precondition",
      "Optional Google OAuth is not configured on this deployment. Create a meeting manually using meet.google.com/new."
    );
  }
  const redirectUri = resolveGoogleRedirectUri(requestOrigin);
  const state = signOAuthState({
    teacherUid,
    nonce: nonce || crypto.randomBytes(12).toString("hex"),
    exp: Date.now() + 10 * 60_000,
    redirectUri
  });
  const params = new URLSearchParams({
    client_id: config.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state
  });
  return {
    authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    redirectUri
  };
}

async function exchangeCodeForTokens({code, redirectUri}) {
  const body = new URLSearchParams({
    code,
    client_id: config.GOOGLE_CLIENT_ID,
    client_secret: config.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri,
    grant_type: "authorization_code"
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {"Content-Type": "application/x-www-form-urlencoded"},
    body: body.toString()
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw new AppError(502, "failed-precondition", json.error_description || json.error || "Could not exchange Google authorization code.");
  }
  return json;
}

async function refreshGoogleAccessToken(refreshToken) {
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: config.GOOGLE_CLIENT_ID,
    client_secret: config.GOOGLE_CLIENT_SECRET,
    grant_type: "refresh_token"
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {"Content-Type": "application/x-www-form-urlencoded"},
    body: body.toString()
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw new AppError(401, "failed-precondition", "Google session expired or was revoked. Reconnect your Google account or paste a Meet link manually.");
  }
  return json;
}

async function fetchGoogleUserEmail(accessToken) {
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: {Authorization: `Bearer ${accessToken}`}
  });
  if (!res.ok) return "";
  const json = await res.json().catch(() => ({}));
  return String(json.email || "").trim().slice(0, 160);
}

async function createGoogleCalendarMeetEvent({accessToken, title, description, scheduledAt, endAt, classId}) {
  const requestId = `tutionx_${crypto.randomBytes(8).toString("hex")}`;
  const res = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      summary: `Class ${classId}: ${title}`,
      description: description || `Tution X Live Class for Class ${classId}`,
      start: {dateTime: new Date(scheduledAt).toISOString()},
      end: {dateTime: new Date(endAt).toISOString()},
      conferenceData: {
        createRequest: {
          requestId,
          conferenceSolutionKey: {type: "hangoutsMeet"}
        }
      }
    })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const apiMsg = String(json?.error?.message || "");
    if (/conference/i.test(apiMsg) || res.status === 400 || res.status === 403) {
      throw new AppError(
        400,
        "failed-precondition",
        "Automatic Google Meet creation requires an eligible Google Workspace / Calendar account. Create a link manually at meet.google.com/new and paste it instead."
      );
    }
    throw new AppError(502, "internal", "Could not create Google Calendar Meet event.");
  }
  const videoEntry = Array.isArray(json?.conferenceData?.entryPoints)
    ? json.conferenceData.entryPoints.find((ep) => ep.entryPointType === "video" && ep.uri)
    : null;
  const rawHangout = json.hangoutLink || videoEntry?.uri || "";
  const validated = validateGoogleMeetUrl(rawHangout);
  return {
    meetingUrl: validated.canonicalUrl,
    meetingCode: validated.meetingCode,
    googleEventId: String(json.id || ""),
    googleSpaceName: String(json.conferenceData?.conferenceId || "")
  };
}

module.exports = {
  validateGoogleMeetUrl,
  encryptToken,
  decryptToken,
  isGoogleOAuthConfigured,
  resolveGoogleRedirectUri,
  signOAuthState,
  verifyOAuthState,
  buildGoogleAuthUrl,
  exchangeCodeForTokens,
  refreshGoogleAccessToken,
  fetchGoogleUserEmail,
  createGoogleCalendarMeetEvent
};
