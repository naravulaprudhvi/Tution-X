import {apiCall} from "./supabaseClient.js";
import {queryTable} from "./databaseService.js";

const MINUTE = 60_000;
const GRACE_MINUTES = 30;
const MAX_DURATION_MINUTES = 180;
const STANDARD_MEET_RE = /^\/([a-z]{3}-[a-z]{4}-[a-z]{3})$/i;
const LOOKUP_MEET_RE = /^\/lookup\/([a-zA-Z0-9_-]{6,64})$/;

/**
 * Client-side pre-validation of Google Meet URLs (authoritative validation happens on backend).
 */
export function validateGoogleMeetUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed || /[\s<>"'`]/.test(trimmed)) {
    return {valid: false, error: "Enter a valid Google Meet link (https://meet.google.com/abc-defg-hij)."};
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {valid: false, error: "Enter a full Google Meet URL starting with https://meet.google.com/."};
  }
  if (parsed.protocol !== "https:") {
    return {valid: false, error: "Google Meet links must start with https://."};
  }
  if (parsed.hostname.toLowerCase() !== "meet.google.com" || parsed.username || parsed.password || parsed.port) {
    return {valid: false, error: "Only official https://meet.google.com/ links are allowed."};
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  if (!path || path.toLowerCase() === "/new") {
    return {valid: false, error: "Create the meeting first at meet.google.com/new, then paste the room URL (abc-defg-hij)."};
  }
  const std = STANDARD_MEET_RE.exec(path);
  if (std) {
    const code = std[1].toLowerCase();
    return {valid: true, canonicalUrl: `https://meet.google.com/${code}`, meetingCode: code};
  }
  const lkp = LOOKUP_MEET_RE.exec(path);
  if (lkp) {
    return {valid: true, canonicalUrl: `https://meet.google.com/lookup/${lkp[1]}`, meetingCode: lkp[1]};
  }
  return {valid: false, error: "Link must look like https://meet.google.com/abc-defg-hij."};
}

export function sessionState(session, now = Date.now()) {
  const start = Date.parse(session.scheduledAt);
  const end = session.endAt
    ? Date.parse(session.endAt)
    : start + Number(session.durationMinutes || 45) * MINUTE;
  const status = String(session.status || "scheduled");
  const live = status === "live";
  const startingSoon = status === "starting_soon";
  const cancelled = status === "cancelled";
  const completed = status === "completed" || status === "ended";
  const expired =
    cancelled ||
    completed ||
    ((status === "scheduled" || startingSoon) && now > end + GRACE_MINUTES * MINUTE);
  const waiting = (status === "scheduled" || startingSoon) && now >= start && !expired;
  const joinWindow = live;
  const url = /^https:\/\/meet\.google\.com\//i.test(session.meetingUrl || session.joinUrl || "")
    ? (session.meetingUrl || session.joinUrl)
    : "";

  let label = "Scheduled";
  if (live) label = "Live now";
  else if (cancelled) label = "Cancelled";
  else if (completed || expired) label = "Completed";
  else if (startingSoon) label = "Starting soon";
  else if (waiting) label = "Waiting for teacher";

  return {start, end, live, startingSoon, cancelled, completed, expired, waiting, joinWindow, url, label};
}

export async function loadSessions(classId, {limit = 5, history = false} = {}) {
  const now = Date.now();
  const boundary = new Date(now).toISOString();
  const earliest = new Date(now - (MAX_DURATION_MINUTES + GRACE_MINUTES) * MINUTE).toISOString();
  const read = (build) => queryTable("live_classes", (q) => build(classId ? q.eq("class_id", classId) : q));

  const [live, soon, recent, future, pastTerminal, older] = await Promise.all([
    read((q) => q.eq("status", "live").order("scheduled_at", {ascending: false}).limit(limit)),
    read((q) => q.eq("status", "starting_soon").order("scheduled_at", {ascending: true}).limit(limit)),
    read((q) =>
      q.eq("status", "scheduled").gte("scheduled_at", earliest).lte("scheduled_at", boundary)
        .order("scheduled_at", {ascending: false})
    ),
    read((q) => q.eq("status", "scheduled").gt("scheduled_at", boundary).order("scheduled_at", {ascending: true}).limit(limit)),
    history
      ? read((q) => q.in("status", ["completed", "ended", "cancelled"]).order("scheduled_at", {ascending: false}).limit(limit))
      : [],
    history
      ? read((q) => q.eq("status", "scheduled").lt("scheduled_at", earliest).order("scheduled_at", {ascending: false}).limit(limit))
      : []
  ]);

  const rows = [...live, ...soon, ...recent, ...future, ...pastTerminal, ...older];
  const unique = new Map(rows.map((row) => [row.id, row]));
  const relevant = [...unique.values()].filter((row) => history || !sessionState(row, now).expired);
  if (history || relevant.length) return relevant;

  return read((q) =>
    q.in("status", ["completed", "ended", "cancelled"])
      .gte("scheduled_at", new Date(now - 24 * 60 * MINUTE).toISOString())
      .order("scheduled_at", {ascending: false})
      .limit(1)
  );
}

/**
 * Authorize, record student join click (as attendance_pending), validate Google Meet link,
 * and open official Google Meet cleanly in a new tab. Returns {joinUrl, popupBlocked, ...}.
 */
export async function joinLiveSession(liveClassId) {
  const result = await apiCall("requestJoinLiveClass", {liveClassId});
  if (!result || !/^https:\/\/meet\.google\.com\//i.test(result.joinUrl || "")) {
    throw new Error("Google Meet link is unavailable for this session.");
  }
  const win = typeof window !== "undefined" ? window.open(result.joinUrl, "_blank", "noopener,noreferrer") : null;
  return {
    ...result,
    popupBlocked: !win
  };
}
