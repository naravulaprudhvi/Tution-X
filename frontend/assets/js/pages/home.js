import {esc} from "../fb.js";
import {el, fetchCount, fetchRows, fmtDate, settledFetch} from "../ui.js";
import {loadSessions, sessionState} from "../services/classSessions.js";
import {hostInstructions, livePage, scheduleClass} from "./live.js";

const dayFormat = new Intl.DateTimeFormat("en-IN", {weekday: "long", day: "numeric", month: "short"});
const timeFormat = new Intl.DateTimeFormat("en-IN", {hour: "numeric", minute: "2-digit"});
const icon = (name) => `<i class="bi bi-${name}" aria-hidden="true"></i>`;

function formatRelativeDay(ms, now = Date.now()) {
  const target = new Date(ms);
  const today = new Date(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(today.getDate() + 1);
  if (target.toDateString() === today.toDateString()) return "Today";
  if (target.toDateString() === tomorrow.toDateString()) return "Tomorrow";
  return dayFormat.format(target);
}

function countdown(session, now) {
  const minutes = Math.ceil((Date.parse(session.scheduledAt) - now) / 60000);
  return minutes > 0 && minutes <= 60 ? ` · In ${minutes} min` : "";
}

function taskRow(href, symbol, label, detail, urgent = false) {
  return (
    `<a class="home-task${urgent ? " is-urgent" : ""}" href="${href}">` +
    `<span class="task-icon">${icon(symbol)}</span>` +
    `<span class="task-body"><small>${esc(label)}</small><strong>${esc(detail)}</strong></span>` +
    `${icon("chevron-right")}` +
    `</a>`
  );
}

function readHomeCache(uid) {
  try {
    if (typeof sessionStorage === "undefined" || !uid) return null;
    const raw = sessionStorage.getItem(`tx_home_cache_${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - Number(parsed.savedAt || 0) > 5 * 60 * 1000) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeHomeCache(uid, rows, slots) {
  try {
    if (typeof sessionStorage === "undefined" || !uid) return;
    sessionStorage.setItem(
      `tx_home_cache_${uid}`,
      JSON.stringify({savedAt: Date.now(), rows: rows || [], slots: slots || []})
    );
  } catch {
    // ignore storage quota errors
  }
}

async function teacherTimetable() {
  const todayDow = new Date().getDay() || 7;
  const slots = await fetchRows(
    "timetable_slots",
    (q) => q.eq("day_of_week", todayDow).order("start_time", {ascending: true}),
    "id,class_id,subject_name,start_time,end_time,room"
  );
  const nowDate = new Date();
  const nowHm = `${String(nowDate.getHours()).padStart(2, "0")}:${String(nowDate.getMinutes()).padStart(2, "0")}`;

  return (
    `<section class="home-group">` +
    `<header><h2>Today's timetable</h2><a href="#timetable">Timetable ${icon("arrow-right")}</a></header>` +
    (slots.length
      ? slots
          .map((slot) => {
            const st = String(slot.startTime || "").slice(0, 5);
            const et = String(slot.endTime || "").slice(0, 5);
            const stateTag =
              et && nowHm > et
                ? '<span class="slot-tag is-done">Done</span>'
                : st <= nowHm && (!et || nowHm <= et)
                  ? '<span class="slot-tag is-now">Now</span>'
                  : '<span class="slot-tag">Up next</span>';
            return (
              `<div class="home-slot">` +
              `<strong class="slot-time">${esc(st)}</strong>` +
              `<span class="slot-info">${esc(slot.subjectName)} <small>Class ${esc(slot.classId)} &middot; Until ${esc(et)}${slot.room ? ` &middot; ${esc(slot.room)}` : ""}</small></span>` +
              `${stateTag}` +
              `</div>`
            );
          })
          .join("")
      : '<p class="home-muted">No lessons on today&#39;s timetable.</p>') +
    `</section>`
  );
}

async function teacherDetails() {
  const errors = [];
  const [reviews, activeStudents, dueFees] = await Promise.all([
    settledFetch("reviews", fetchCount("assignment_submissions", (q) => q.eq("status", "submitted")), 0, errors),
    settledFetch("students", fetchCount("profiles", (q) => q.eq("role", "student").eq("active", true)), 0, errors),
    settledFetch("fees", fetchCount("fee_records", (q) => q.in("status", ["pending", "partially_paid", "overdue"])), 0, errors)
  ]);

  const attention = [];
  if (reviews > 0) {
    attention.push(
      taskRow(
        "#assignments",
        "journal-check",
        "Homework to review",
        `${reviews} ${reviews === 1 ? "submission" : "submissions"} waiting`,
        true
      )
    );
  }
  if (dueFees > 0) {
    attention.push(
      taskRow(
        "#fees",
        "credit-card",
        "Fee collections",
        `${dueFees} ${dueFees === 1 ? "student fee" : "student fees"} unpaid or partial`
      )
    );
  }

  return (
    (attention.length
      ? `<section class="home-group"><h2>Needs attention</h2>${attention.join("")}</section>`
      : "") +
    `<section class="home-group">` +
    `<header><h2>Manage centre</h2><a href="#reports">Performance ${icon("arrow-right")}</a></header>` +
    `<div class="tx-quick-strip">` +
    `<a class="tx-link-chip" href="#students">${icon("people")} Students</a>` +
    `<a class="tx-link-chip" href="#attendance">${icon("check2-square")} Attendance</a>` +
    `<a class="tx-link-chip" href="#materials">${icon("folder2-open")} Materials &amp; Videos</a>` +
    `<a class="tx-link-chip" href="#fees">${icon("credit-card")} Fees &amp; Receipts</a>` +
    `</div>` +
    `</section>` +
    `<div class="tx-quiet-summary" aria-label="Centre overview">` +
    `<span><strong>${esc(activeStudents)}</strong> Active students</span>` +
    `<span><strong>${esc(reviews)}</strong> Submissions to grade</span>` +
    `<span><strong>${esc(dueFees)}</strong> Unpaid fee records</span>` +
    `</div>`
  );
}

async function studentDetails({profile, user}) {
  const classId = Number(profile.classId);
  const hasClass = Number.isInteger(classId) && classId >= 1 && classId <= 10;
  const errors = [];

  const [assignments, submissions, quizzes, attempts, allNotices] = await Promise.all([
    hasClass
      ? settledFetch(
          "assignments",
          fetchRows("assignments", (q) => q.eq("class_id", classId).order("deadline", {ascending: true}).limit(15), "id,title,subject_name,deadline,allow_late_submission"),
          [],
          errors
        )
      : Promise.resolve([]),
    settledFetch(
      "submissions",
      fetchRows("assignment_submissions", (q) => q.eq("student_uid", user.id), "id,assignment_id,status"),
      [],
      errors
    ),
    hasClass
      ? settledFetch(
          "quizzes",
          fetchRows("quizzes", (q) => q.eq("class_id", classId).eq("published", true).limit(15), "id,title,subject_name,duration_minutes,open_at,close_at"),
          [],
          errors
        )
      : Promise.resolve([]),
    settledFetch(
      "quiz_attempts",
      fetchRows("quiz_attempts", (q) => q.eq("student_uid", user.id), "id,quiz_id,status,submitted_at"),
      [],
      errors
    ),
    hasClass
      ? settledFetch(
          "announcements",
          fetchRows("announcements", (q) => q.in("target_class_id", ["all", String(classId)]).order("created_at", {ascending: false}).limit(3), "id,title,body,created_at"),
          [],
          errors
        )
      : settledFetch(
          "announcements",
          fetchRows("announcements", (q) => q.eq("target_class_id", "all").order("created_at", {ascending: false}).limit(3), "id,title,body,created_at"),
          [],
          errors
        )
  ]);

  const failed = new Set(errors.map((entry) => entry.label));
  const now = Date.now();
  const submitted = new Set(submissions.map((s) => s.assignmentId));
  const pendingHw = assignments
    .filter((a) => !submitted.has(a.id) && (!a.deadline || Date.parse(a.deadline) >= now || a.allowLateSubmission))
    .slice(0, 2);

  const completed = new Set(attempts.filter((a) => a.status === "submitted" || a.submittedAt).map((a) => a.quizId));
  const openQuizzes = quizzes
    .filter((q) => !completed.has(q.id) && (!q.openAt || Date.parse(q.openAt) <= now) && (!q.closeAt || Date.parse(q.closeAt) >= now))
    .slice(0, 2);

  const work = [];
  if (!failed.has("submissions")) {
    for (const hw of pendingHw) {
      const dueTxt = hw.deadline ? `Due ${fmtDate(hw.deadline)}` : "Homework";
      work.push(taskRow("#assignments", "journal-text", dueTxt, hw.title, true));
    }
  }
  if (!failed.has("quiz_attempts")) {
    for (const qz of openQuizzes) {
      work.push(taskRow("#quizzes", "pencil-square", `Available quiz · ${qz.durationMinutes || 15} min`, qz.title));
    }
  }

  return (
    (work.length
      ? `<section class="home-group"><header><h2>Your schoolwork</h2><a href="#assignments">All homework ${icon("arrow-right")}</a></header>${work.join("")}</section>`
      : "") +
    (allNotices.length
      ? `<section class="home-group"><h2>Teacher updates</h2>${allNotices
          .map(
            (n) =>
              `<details class="home-notice"><summary>${icon("megaphone")} <span>${esc(n.title)}</span></summary><p>${esc(n.body)}</p></details>`
          )
          .join("")}</section>`
      : "") +
    `<div class="tx-quick-strip" aria-label="Study and parent links">` +
    `<a class="tx-link-chip" href="#materials">${icon("book")} Notes &amp; Videos</a>` +
    `<a class="tx-link-chip" href="#quizzes">${icon("ui-checks")} Practice Quizzes</a>` +
    `<a class="tx-link-chip" href="#family">${icon("people")} Attendance &amp; Fees (Parents)</a>` +
    `</div>` +
    (errors.length ? '<p class="small text-muted mt-2">Some updates could not load. <button type="button" class="btn btn-outline-dark btn-sm ms-1 home-retry">Try again</button></p>' : "")
  );
}

function classCard(session, teacher, now, stale = false) {
  const {start, end, live, waiting, url, joinWindow} = sessionState(session, now);
  const minutes = Math.ceil((start - now) / 60000);
  const status = stale
    ? "Checking class status"
    : live
      ? "Live now"
      : waiting
        ? teacher
          ? "Ready to start"
          : "Waiting for teacher"
        : joinWindow
          ? "Opening soon"
          : "Scheduled";

  const statusClass = stale
    ? "is-scheduled"
    : live
      ? "is-live"
      : waiting || joinWindow
        ? "is-waiting"
        : "is-scheduled";
  const statusIcon =
    live && !stale
      ? '<span class="tx-live-dot" aria-hidden="true"></span>'
      : icon(stale ? "arrow-repeat" : waiting || joinWindow ? "hourglass-split" : "calendar-event");

  let action = "";
  let helperNote = "";
  if (stale) {
    action = `<button type="button" class="btn btn-mark" disabled>Checking class status…</button>`;
    helperNote = "Confirming whether this class is currently live.";
  } else if (teacher && !live) {
    action = `<button type="button" class="btn btn-mark tx-btn-video btn-live-status" data-status="live" data-id="${esc(session.id)}">Start class</button>`;
  } else if (joinWindow && url) {
    const label = teacher ? "Open Jitsi" : live ? "Join class" : "Open Jitsi room";
    action = `<a class="btn btn-mark tx-btn-video" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    if (!live && !teacher) {
      helperNote = waiting
        ? "Your teacher has not marked this class live yet. Jitsi waits until the teacher joins as moderator."
        : "Scheduled to start soon. Your teacher has not marked this class live yet.";
    }
  } else {
    action = '<a class="btn btn-mark tx-btn-cal" href="#timetable">View timetable</a>';
  }

  const endAction =
    teacher && live && !stale
      ? `<button type="button" class="btn btn-outline-light tx-end-btn btn-live-end" data-id="${esc(session.id)}" data-title="${esc(session.title)}">End class</button>`
      : "";

  const timeRange = `${timeFormat.format(start)} – ${timeFormat.format(end)}`;

  return (
    `<section class="tx-class-card class-board ${statusClass}" aria-label="${esc(status)}">` +
    `<div class="board-main">` +
    `<div class="board-status">${statusIcon} <span>${esc(status)}</span>${!stale && !live && minutes > 0 && minutes <= 60 ? `<span class="board-countdown">In ${minutes} min</span>` : ""}</div>` +
    `<h2>${esc(session.subjectName || "Online class")}</h2>` +
    `<p class="board-lesson">${esc(session.title)}</p>` +
    `<div class="board-schedule">` +
    `<span>${icon("calendar3")} ${esc(formatRelativeDay(start, now))}</span>` +
    `<span>${icon("clock")} ${esc(timeRange)}</span>` +
    `${teacher ? `<span>${icon("mortarboard")} Class ${esc(session.classId)}</span>` : ""}` +
    `</div>` +
    `${!stale && joinWindow && !url ? `<p class="board-note">${icon("exclamation-circle")} Meeting link unavailable. ${teacher ? "Check the session in Online classes." : "Ask your teacher for help."}</p>` : ""}` +
    `${helperNote ? `<p class="board-note">${esc(helperNote)}</p>` : ""}` +
    `${!stale && teacher && live && url ? `<p class="board-note">${esc(hostInstructions)}</p>` : ""}` +
    `</div>` +
    `<div class="board-actions">${action}${endAction}</div>` +
    `</section>`
  );
}

function timetableFallback(slots, now) {
  let next;
  for (const slot of slots) {
    const day = new Date(now);
    const [hours, minutes] = String(slot.startTime || "00:00").split(":").map(Number);
    day.setHours(hours, minutes, 0, 0);
    day.setDate(day.getDate() + (slot.dayOfWeek - day.getDay() + 7) % 7);
    if (day <= now) day.setDate(day.getDate() + 7);
    if (!next || day < next.day) next = {day, slot};
  }
  if (!next) return "No upcoming online class scheduled.";
  const {day, slot} = next;
  const minutes = Math.ceil((day - now) / 60000);
  const date = formatRelativeDay(day.getTime(), now);
  return (
    `<strong>${esc(slot.subjectName)} &middot; Timetable</strong>` +
    `<span>${esc(date)} &middot; ${esc(day.toLocaleTimeString("en-IN", {hour: "numeric", minute: "2-digit"}))}${minutes <= 60 ? ` &middot; In ${minutes} min` : ""}</span>`
  );
}

export function renderSessions(rows, teacher, now = Date.now(), slots = [], {stale = false} = {}) {
  const live = rows.find((s) => s.status === "live");
  const scheduled = rows.filter((s) => s.status === "scheduled" && !sessionState(s, now).expired);
  const waiting = !live && scheduled.find((s) => sessionState(s, now).waiting);
  const next = scheduled.find((s) => sessionState(s, now).start > now);
  const current = live || waiting || next;
  const upcoming = current === next ? scheduled.find((s) => s !== next && sessionState(s, now).start > now) : next;
  const ended = rows.some((s) => s.status === "ended");
  const scheduleLink = `<a class="home-link" href="#live">Online classes ${icon("arrow-right")}</a>`;
  const nextInfo = upcoming
    ? `<strong>${esc(upcoming.subjectName)} &middot; ${esc(upcoming.title)}</strong><span>${esc(formatRelativeDay(Date.parse(upcoming.scheduledAt), now))} &middot; ${esc(timeFormat.format(Date.parse(upcoming.scheduledAt)))}${countdown(upcoming, now)}</span>`
    : timetableFallback(slots, now);

  if (!current) {
    const emptyBtn = stale
      ? '<button type="button" class="btn btn-mark" disabled>Checking class status…</button>'
      : teacher
        ? '<button type="button" class="btn btn-mark schedule-class">Schedule class</button>'
        : '<a class="btn btn-mark tx-btn-cal" href="#timetable">View timetable</a>';
    return (
      `<section class="class-board board-empty is-empty">` +
      `<div class="board-main">` +
      `<div class="board-status">${icon("calendar3")} <span>Online classes</span></div>` +
      `<h2>${ended ? "Class ended" : "No upcoming online class"}</h2>` +
      `<p class="board-note">${
        ended
          ? teacher
            ? "Today's online class has finished. Schedule the next session or review submissions."
            : "Today's online class has finished. Check your timetable or review study notes."
          : "No online class is scheduled right now."
      }</p>` +
      `</div>` +
      `<div class="board-actions">${emptyBtn}</div>` +
      `</section>` +
      (slots.length
        ? `<div class="home-next"><span class="next-symbol">${icon("calendar2-week")}</span><div><small>Next on your timetable</small><div>${nextInfo}</div></div><a class="home-link" href="#timetable">Timetable ${icon("arrow-right")}</a></div>`
        : "")
    );
  }

  return (
    classCard(current, teacher, now, stale) +
    `<div class="home-next">` +
    `<span class="next-symbol">${icon("calendar2-week")}</span>` +
    `<div><small>Next class</small><div>${nextInfo}</div></div>` +
    `${teacher ? scheduleLink : `<a class="home-link" href="#timetable">Timetable ${icon("arrow-right")}</a>`}` +
    `</div>`
  );
}

export const homePage = {
  render({role}) {
    return (
      `<div class="home-layout">` +
      `<div id="home-sessions" aria-label="Online class">` +
      `<section class="class-board is-scheduled"><div class="board-main"><div class="board-status">${icon("camera-video")} <span>Online class</span></div><h2>Checking your classes&hellip;</h2></div></section>` +
      `</div>` +
      `${role === "teacher" ? '<div id="home-timetable"></div>' : ""}` +
      `<div id="home-details"></div>` +
      `</div>`
    );
  },

  wire(ctx, navigate) {
    const section = el("home-sessions");
    const details = el("home-details");
    const teacher = ctx.role === "teacher";
    const classId = Number(ctx.profile.classId);
    const assigned = classId >= 1 && classId <= 10 && Number.isInteger(classId);
    let stopped = false;
    let loading = false;
    let rows = null;
    let slots = [];
    let stalePreview = false;
    let lastHtml = null;

    // Show non-actionable cached schedule preview while verifying live server status
    const cached = readHomeCache(ctx.user?.id);
    if (cached && Array.isArray(cached.rows)) {
      rows = cached.rows;
      slots = Array.isArray(cached.slots) ? cached.slots : [];
      stalePreview = true;
    }

    function paint() {
      if (!rows || stopped) return;
      const html = renderSessions(rows, teacher, Date.now(), slots, {stale: stalePreview});
      if (html === lastHtml) return;
      lastHtml = html;
      const focused = section.contains(document.activeElement) ? document.activeElement : null;
      section.innerHTML = html;
      if (focused) {
        const replacement = Array.from(section.querySelectorAll("a,button")).find(
          (node) =>
            node.textContent === focused.textContent &&
            node.getAttribute("href") === focused.getAttribute("href") &&
            node.dataset.id === focused.dataset.id
        );
        replacement?.focus({preventScroll: true});
      }
      if (teacher && !stalePreview) livePage.wireSessionActions(section, navigate);
    }

    if (rows) paint();

    async function refresh() {
      if (loading || stopped) return;
      if (!teacher && !assigned) {
        section.innerHTML =
          `<section class="class-board board-empty is-empty">` +
          `<div class="board-main"><div class="board-status">${icon("info-circle")} <span>Class not set</span></div>` +
          `<h2>Ask your teacher to assign your class</h2>` +
          `<p class="board-note">Once assigned to Classes 1–10, your live class link and timetable will appear here.</p></div></section>`;
        return;
      }
      loading = true;
      try {
        rows = await loadSessions(teacher ? null : classId);
        stalePreview = false;
        writeHomeCache(ctx.user?.id, rows, slots);
        paint();
      } catch {
        if (!stopped && (!rows || stalePreview)) {
          rows = null;
          stalePreview = false;
          lastHtml = null;
          section.innerHTML =
            `<section class="class-board board-empty is-error">` +
            `<div class="board-main"><div class="board-status">${icon("wifi-off")} <span>Connection issue</span></div>` +
            `<h2>Could not load your classes</h2>` +
            `<p class="board-note">Check your internet connection and try again.</p></div>` +
            `<div class="board-actions"><button type="button" class="btn btn-mark home-class-retry">Try again</button><a class="btn btn-outline-dark mt-2" href="#timetable">View timetable</a></div>` +
            `</section>`;
          section.querySelector(".home-class-retry").onclick = refresh;
        }
      } finally {
        loading = false;
      }
    }

    if (teacher) {
      section.addEventListener("click", (event) => {
        if (event.target.closest(".schedule-class")) scheduleClass();
      });
      const timetable = el("home-timetable");
      teacherTimetable()
        .then((html) => {
          if (!stopped && timetable) timetable.innerHTML = html;
        })
        .catch(() => {
          if (!stopped && timetable) {
            timetable.innerHTML = '<p class="home-muted">Could not load today&#39;s timetable. <a href="#timetable">Open timetable</a></p>';
          }
        });
    }

    refresh();

    if (!teacher && assigned) {
      fetchRows(
        "timetable_slots",
        (q) => q.eq("class_id", classId),
        "id,day_of_week,start_time,end_time,subject_name"
      )
        .then((result) => {
          slots = result;
          if (rows) writeHomeCache(ctx.user?.id, rows, slots);
          paint();
        })
        .catch(() => {
          // Timetable route remains directly accessible.
        });
    }

    (teacher ? teacherDetails(ctx) : studentDetails(ctx))
      .then((html) => {
        if (!stopped && details) details.innerHTML = html;
      })
      .catch(() => {
        if (!stopped && details) {
          details.innerHTML = '<p class="home-muted">Could not load updates. <button type="button" class="btn btn-outline-dark btn-sm home-retry">Try again</button></p>';
        }
      });

    details.onclick = (event) => {
      if (event.target.closest(".home-retry")) navigate();
    };

    const poll = setInterval(() => {
      if (!document.hidden) refresh();
    }, 15000);
    const clock = setInterval(() => {
      if (!document.hidden) paint();
    }, 5000);
    window.addEventListener("focus", refresh);

    return () => {
      stopped = true;
      clearInterval(poll);
      clearInterval(clock);
      window.removeEventListener("focus", refresh);
    };
  }
};
