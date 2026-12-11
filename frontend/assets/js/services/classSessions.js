import {queryTable} from "./databaseService.js";

const MINUTE = 60_000;
const GRACE_MINUTES = 30;
const MAX_DURATION_MINUTES = 180;

export function sessionState(session, now = Date.now()) {
  const start = Date.parse(session.scheduledAt);
  const end = start + Number(session.durationMinutes || 45) * MINUTE;
  const live = session.status === "live";
  const expired = session.status === "ended" ||
    (session.status === "scheduled" && now > end + GRACE_MINUTES * MINUTE);
  const waiting = session.status === "scheduled" && now >= start && !expired;
  const joinWindow = live || (session.status === "scheduled" && now >= start - 15 * MINUTE && !expired);
  const url = /^https:\/\//i.test(session.joinUrl || "") ? session.joinUrl : "";
  const label = live ? "Live now" : expired ? "Ended" : waiting ? "Waiting for teacher" : "Scheduled";
  return {start, end, live, expired, waiting, joinWindow, url, label};
}

export async function loadSessions(classId, {limit = 5, history = false} = {}) {
  const now = Date.now();
  const boundary = new Date(now).toISOString();
  const earliest = new Date(now - (MAX_DURATION_MINUTES + GRACE_MINUTES) * MINUTE).toISOString();
  const read = (build) => queryTable("live_classes", q => build(classId ? q.eq("class_id", classId) : q));
  const [live, recent, future, ended, older] = await Promise.all([
    read(q => q.eq("status", "live").order("scheduled_at", {ascending: false}).limit(limit)),
    read(q => q.eq("status", "scheduled").gte("scheduled_at", earliest).lte("scheduled_at", boundary)
      .order("scheduled_at", {ascending: false})),
    read(q => q.eq("status", "scheduled").gt("scheduled_at", boundary)
      .order("scheduled_at", {ascending: true}).limit(limit)),
    history ? read(q => q.eq("status", "ended").order("scheduled_at", {ascending: false}).limit(limit)) : [],
    history ? read(q => q.eq("status", "scheduled").lt("scheduled_at", earliest).order("scheduled_at", {ascending: false}).limit(limit)) : []
  ]);
  const rows = [...live, ...recent, ...future, ...ended, ...older];
  const unique = new Map(rows.map(row => [row.id, row]));
  const relevant = [...unique.values()].filter(row => history || !sessionState(row, now).expired);
  if (history || relevant.length) return relevant;
  // Only the empty dashboard needs the most recently ended session.
  return read(q => q.eq("status", "ended").gte("ended_at", new Date(now - 24 * 60 * MINUTE).toISOString())
    .order("ended_at", {ascending: false}).limit(1));
}
