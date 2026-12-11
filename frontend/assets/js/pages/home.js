import {esc} from "../fb.js";
import {el, emptyState, fetchCount, fetchRows, fmtDate, moneyInr, settledFetch, statCard} from "../ui.js";
import {loadSessions, sessionState} from "../services/classSessions.js";
import {hostInstructions, livePage} from "./live.js";

const DAY_NAMES = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

async function teacherTimetable() {
  const day = new Date().getDay() || 7;
  const slots = await fetchRows("timetable_slots", q => q.eq("day_of_week", day).order("start_time", {ascending: true}));
  return `<section class="panel mb-3">
    <div class="d-flex justify-content-between align-items-center">
      <h2 class="h6">Today's timetable &middot; ${DAY_NAMES[day]}</h2><a href="#timetable">Manage timetable</a>
    </div>
    ${slots.length ? slots.map(slot => `<div class="tx-action-row">
      <div><strong>${esc(slot.startTime)}&ndash;${esc(slot.endTime)}</strong> &middot; ${esc(slot.subjectName)}
      <div class="small text-muted">Class ${esc(slot.classId)} ${esc(slot.room || "")}</div></div></div>`).join("") :
      "No classes scheduled for today."}</section>`;
}

async function teacherDetails({user}) {
  const [
    totalStudents,
    activeStudents,
    classesCount,
    subjectsCount,
    pendingEvalCount,
    allFees,
    notices,
    notifs
  ] = await Promise.all([
    fetchCount("profiles", (q) => q.eq("role", "student")),
    fetchCount("profiles", (q) => q.eq("role", "student").eq("active", true)),
    fetchCount("classes"),
    fetchCount("subjects"),
    fetchCount("assignment_submissions", (q) => q.eq("status", "submitted")),
    fetchRows("fee_records", (q) => q.limit(200)),
    fetchRows("announcements", (q) => q.order("created_at", {ascending: false}).limit(4)),
    fetchRows("notifications", (q) => q.eq("user_id", user.id).order("created_at", {ascending: false}).limit(5))
  ]);

  const collectedPaise = allFees.reduce(
    (s, f) => s + (f.status === "paid" ? Number(f.amountPaise || 0) : Number(f.paidPaise || 0)),
    0
  );
  const outstandingPaise = allFees
    .filter((f) => f.status !== "paid" && f.status !== "refunded")
    .reduce((s, f) => s + Math.max(0, Number(f.amountPaise || 0) - Number(f.paidPaise || 0)), 0);

  return `
    <div class="row g-3 mb-3">
      <div class="col-lg-6"><div class="panel">
          <div class="d-flex justify-content-between align-items-center mb-2">
            <h2 class="h6 m-0">Recent announcements</h2>
            <a class="small text-decoration-none" href="#notices">View all</a>
          </div>
          ${
            notices.length
              ? `<div>${notices
                  .map(
                    (n) =>
                      `<div class="tx-action-row"><div><strong>${esc(n.title)}</strong> <span class="small text-muted">(${n.targetClassId === "all" || !n.targetClassId ? "All classes" : "Class " + esc(n.targetClassId)})</span><div class="small text-muted">${esc(String(n.body || "").slice(0, 110))}</div></div></div>`
                  )
                  .join("")}</div>`
              : emptyState("No announcements posted yet.", "", "bi-megaphone")
          }
        </div>

      </div>
      <div class="col-lg-6"><div class="panel">
          <div class="d-flex justify-content-between align-items-center mb-2">
            <h2 class="h6 m-0">Recent notifications</h2>
            <a class="small text-decoration-none" href="#notifications">Notification centre</a>
          </div>
          ${
            notifs.length
              ? `<div>${notifs
                  .map(
                    (n) =>
                      `<div class="tx-action-row"><div><strong>${esc(n.title)}</strong><div class="small text-muted">${esc(n.body)}</div></div>${!n.read ? '<span class="pill warn">New</span>' : ""}</div>`
                  )
                  .join("")}</div>`
              : emptyState("No notifications yet.", "", "bi-bell")
          }
        </div>
      </div>
    </div>
    <div class="row g-3 mb-4">
      ${statCard(`${activeStudents} / ${totalStudents}`, "Active / Total students")}
      ${statCard(`${classesCount} / ${subjectsCount}`, "Classes / Subjects")}
      ${statCard(pendingEvalCount, "Pending assignment reviews")}
      ${statCard(moneyInr({amountPaise: collectedPaise}), `Collected (${moneyInr({amountPaise: outstandingPaise})} pending)`)}
    </div>

  `;
}

async function studentDetails({profile, user}) {
  const classId = Number(profile.classId);
  const hasClass = Number.isInteger(classId) && classId >= 1 && classId <= 10;
  const errors = [];

  const [assignments, submissions, quizzes, attempts, allNotices] = await Promise.all([
    hasClass
      ? settledFetch("assignments", fetchRows("assignments", (q) => q.eq("class_id", classId).order("deadline", {ascending: true}).limit(25)), [], errors)
      : Promise.resolve([]),
    settledFetch("submissions", fetchRows("assignment_submissions", (q) => q.eq("student_uid", user.id)), [], errors),
    hasClass
      ? settledFetch("quizzes", fetchRows("quizzes", (q) => q.eq("class_id", classId).eq("published", true).limit(25)), [], errors)
      : Promise.resolve([]),
    settledFetch("quiz_attempts", fetchRows("quiz_attempts", (q) => q.eq("student_uid", user.id)), [], errors),
    hasClass
      ? settledFetch("announcements", fetchRows("announcements", (q) => q.in("target_class_id", ["all", String(classId)]).order("created_at", {ascending: false}).limit(3)), [], errors)
      : settledFetch("announcements", fetchRows("announcements", (q) => q.eq("target_class_id", "all").order("created_at", {ascending: false}).limit(3)), [], errors)
  ]);

  const failed = new Set(errors.map(entry => entry.label));
  const pending = assignments.filter(a => !submissions.some(s => s.assignmentId === a.id));
  const quiz = quizzes.find(q => !attempts.some(a => a.quizId === q.id && (a.status === "submitted" || a.submittedAt)));
  const row = (label, href, detail) => `<div class="tx-action-row"><div><strong>${label}</strong><div>${esc(detail)}</div></div><a class="btn btn-outline-dark" href="${href}">View ${label.toLowerCase()}</a></div>`;
  return `<section class="panel">${errors.length ? '<p>Some learning updates could not load. <button class="btn btn-outline-dark home-retry">Try again</button></p>' : ""}
    ${row("Homework", "#assignments", failed.has("assignments") || failed.has("submissions") ? "Check your homework list." : pending[0] ? pending[0].title + ", due " + fmtDate(pending[0].deadline) : "No homework waiting.")}
    ${row("Quizzes", "#quizzes", failed.has("quizzes") || failed.has("quiz_attempts") ? "Check your quiz list." : quiz?.title || "No quizzes waiting.")}
    ${allNotices.length ? '<h2 class="h6 mt-3">Teacher updates</h2>' : ""}
    ${allNotices.map(n => `<article><strong>${esc(n.title)}</strong><p>${esc(n.body)}</p></article>`).join("")}</section>`;
}

function classCard(session, heading, teacher, now) {
  const {start, end, live, waiting, url, joinWindow} = sessionState(session, now);
  const time = ms => new Date(ms).toLocaleTimeString("en-IN", {hour: "numeric", minute: "2-digit"});
  const day = new Date(start).toLocaleDateString("en-IN", {weekday: "long", day: "numeric", month: "short"});
  const minutes = Math.ceil((start - now) / 60000);
  let action = "";
  if (teacher && !live) {
    action = `<button class="btn btn-mark btn-live-status" data-status="live" data-id="${esc(session.id)}">Start class</button>`;
  } else if (joinWindow) {
    action = url ? `<a class="btn ${live ? "btn-mark" : "btn-outline-dark"}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${teacher ? "Open Jitsi" : live ? "Join class" : "Enter waiting room"}</a>` : "<p>Meeting link unavailable. Please check with your teacher.</p>";
  }
  if (teacher && live) action += ` <button class="btn btn-outline-danger btn-live-end" data-id="${esc(session.id)}" data-title="${esc(session.title)}">End class</button>`;
  return `<section class="panel tx-class-card mb-3">
    <div class="d-flex align-items-center gap-2 mb-2"><strong class="pill ${live ? "ok" : "warn"}">${heading}</strong>${waiting ? "<strong>Waiting for teacher</strong>" : ""}</div>
    <h2 class="h4">${esc(session.subjectName || "Online class")}</h2>
    <p class="mb-1">${esc(session.title)}${teacher ? " &middot; Class " + esc(session.classId) : ""}</p>
    <p>${esc(day)} &middot; ${esc(time(start))} &ndash; ${esc(time(end))}${!live && minutes > 0 && minutes <= 60 ? ` &middot; In ${minutes} min` : ""}</p>${action}
    ${teacher && live && url ? `<p class="small mt-2 mb-0">${hostInstructions}</p>` : ""}</section>`;
}

function timetableFallback(slots, now) {
  let next;
  for (const slot of slots) {
    const day = new Date(now);
    const [hours, minutes] = slot.startTime.split(":").map(Number);
    day.setHours(hours, minutes, 0, 0);
    day.setDate(day.getDate() + (slot.dayOfWeek - day.getDay() + 7) % 7);
    if (day <= now) day.setDate(day.getDate() + 7);
    if (!next || day < next.day) next = {day, slot};
  }
  if (!next) return "No upcoming online class scheduled.";
  const {day, slot} = next;
  const minutes = Math.ceil((day - now) / 60000);
  const date = day.toLocaleDateString("en-IN", {weekday: "long", day: "numeric", month: "short"});
  return `<strong>${esc(slot.subjectName)}</strong> &middot; Timetable<br>${esc(date)} &middot;
    ${esc(day.toLocaleTimeString("en-IN", {hour: "numeric", minute: "2-digit"}))}
    ${minutes <= 60 ? ` &middot; In ${minutes} min` : ""}`;
}

export function renderSessions(rows, teacher, now = Date.now(), slots = []) {
  const live = rows.find(s => s.status === "live");
  const scheduled = rows.filter(s => s.status === "scheduled" && !sessionState(s, now).expired);
  const waiting = !live && scheduled.find(s => sessionState(s, now).waiting);
  const next = scheduled.find(s => sessionState(s, now).start > now);
  return (live ? classCard(live, "Live now", teacher, now) : "") +
    (waiting ? classCard(waiting, "Scheduled class", teacher, now) : "") +
    (next ? classCard(next, "Next class", teacher, now) :
      `<section class="panel mb-3"><h2 class="h6">Next class</h2><p>${timetableFallback(slots, now)}</p><a href="#timetable">View timetable</a></section>`);
}

export const homePage = {
  render({role}) {
    return `<div id="home-sessions"><p>Loading classes&hellip;</p></div>
      ${role === "teacher" ? '<div class="d-flex flex-wrap gap-2 mb-3"><button id="add-live" class="btn btn-mark">Schedule class</button><a class="btn btn-outline-dark" href="#live">Manage sessions</a><a class="btn btn-outline-dark" href="#classes">Manage classes</a></div>' : ""}
      ${role === "teacher" ? '<div id="home-timetable">Loading timetable&hellip;</div>' : ""}
      <div id="home-details"><p>Loading updates&hellip;</p></div>`;
  },

  wire(ctx, navigate) {
    const section = el("home-sessions");
    const details = el("home-details");
    const teacher = ctx.role === "teacher";
    const classId = Number(ctx.profile.classId);
    const assigned = classId >= 1 && classId <= 10 && Number.isInteger(classId);
    let stopped = false;
    let loading = false;
    let rows;
    let slots = [];
    let lastHtml;

    function paint() {
      if (!rows || stopped) return;
      const html = renderSessions(rows, teacher, Date.now(), slots);
      if (html === lastHtml) return;
      lastHtml = html;
      section.innerHTML = html;
      if (teacher) livePage.wireSessionActions(section, navigate);
    }

    async function refresh() {
      if (loading || stopped) return;
      if (!teacher && !assigned) {
        section.innerHTML = '<p class="panel">Ask your teacher to assign your class.</p>';
        return;
      }
      loading = true;
      try {
        rows = await loadSessions(teacher ? null : classId);
        paint();
      } catch {
        if (!stopped) {
          rows = null;
          lastHtml = null;
          section.innerHTML = '<div class="panel mb-3">Could not load your classes. <button class="btn btn-outline-dark">Try again</button></div>';
          section.querySelector("button").onclick = refresh;
        }
      } finally {
        loading = false;
      }
    }

    if (teacher) {
      livePage.wire(ctx, navigate);
      const timetable = el("home-timetable");
      teacherTimetable().then(html => {
        if (!stopped) timetable.innerHTML = html;
      }).catch(() => {
        if (!stopped) timetable.innerHTML = '<p>Could not load the timetable. <a href="#timetable">Open timetable</a></p>';
      });
    }
    refresh();
    if (!teacher && assigned) {
      fetchRows("timetable_slots", q => q.eq("class_id", classId)).then(result => {
        slots = result;
        paint();
      }).catch(() => { /* The timetable link remains available. */ });
    }
    (teacher ? teacherDetails(ctx) : studentDetails(ctx)).then(html => {
      if (!stopped) details.innerHTML = html;
    }).catch(() => {
      if (!stopped) details.innerHTML = '<p>Could not load updates. <button class="btn btn-outline-dark home-retry">Try again</button></p>';
    });
    details.onclick = event => { if (event.target.closest(".home-retry")) navigate(); };
    const poll = setInterval(refresh, 15000);
    const clock = setInterval(paint, 5000);
    window.addEventListener("focus", refresh);
    return () => {
      stopped = true;
      clearInterval(poll);
      clearInterval(clock);
      window.removeEventListener("focus", refresh);
    };
  }
};
