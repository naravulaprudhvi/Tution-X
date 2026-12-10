import {esc} from "../fb.js";
import {getSignedFileUrl} from "../services/storageService.js";
import {
  el,
  emptyState,
  fetchCount,
  fetchRows,
  fmtDate,
  fmtDateTime,
  moneyInr,
  renderErrorPanel,
  settledFetch,
  statCard,
  toMs
} from "../ui.js";

const DAY_NAMES = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const homePage = {
  async render({role, user, profile}) {
    const jsDay = new Date().getDay();
    const todayDow = jsDay === 0 ? 7 : jsDay;

    if (role === "teacher") {
      const [
        totalStudents,
        activeStudents,
        classesCount,
        subjectsCount,
        pendingEvalCount,
        allFees,
        todaySlots,
        upcomingLive,
        quizzes,
        notices,
        notifs
      ] = await Promise.all([
        fetchCount("profiles", (q) => q.eq("role", "student")),
        fetchCount("profiles", (q) => q.eq("role", "student").eq("active", true)),
        fetchCount("classes"),
        fetchCount("subjects"),
        fetchCount("assignment_submissions", (q) => q.eq("status", "submitted")),
        fetchRows("fee_records", (q) => q.limit(200)),
        fetchRows("timetable_slots", (q) => q.eq("day_of_week", todayDow)),
        fetchRows("live_classes", (q) => q.order("scheduled_at", {ascending: false}).limit(5)),
        fetchRows("quizzes", (q) => q.order("created_at", {ascending: false}).limit(10)),
        fetchRows("announcements", (q) => q.order("created_at", {ascending: false}).limit(4)),
        fetchRows("notifications", (q) => q.eq("user_id", user.id).order("created_at", {ascending: false}).limit(5))
      ]);

      todaySlots.sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));

      const collectedPaise = allFees.reduce(
        (s, f) => s + (f.status === "paid" ? Number(f.amountPaise || 0) : Number(f.paidPaise || 0)),
        0
      );
      const outstandingPaise = allFees
        .filter((f) => f.status !== "paid" && f.status !== "refunded")
        .reduce((s, f) => s + Math.max(0, Number(f.amountPaise || 0) - Number(f.paidPaise || 0)), 0);

      const liveUpcoming = upcomingLive.filter((l) => l.status !== "ended");
      const openQuizzes = quizzes.filter((q) => q.published).length;

      return `
        <div class="row g-3 mb-4">
          ${statCard(`${activeStudents} / ${totalStudents}`, "Active / Total students")}
          ${statCard(`${classesCount} / ${subjectsCount}`, "Classes / Subjects")}
          ${statCard(pendingEvalCount, "Pending assignment reviews")}
          ${statCard(moneyInr({amountPaise: collectedPaise}), `Collected (${moneyInr({amountPaise: outstandingPaise})} pending)`)}
        </div>

        <div class="row g-3">
          <div class="col-lg-6">
            <div class="panel mb-3">
              <div class="d-flex justify-content-between align-items-center mb-2">
                <h2 class="h6 m-0">Today's timetable (${esc(DAY_NAMES[todayDow] || "Today")})</h2>
                <a class="small text-decoration-none" href="#timetable">Manage</a>
              </div>
              ${
                todaySlots.length
                  ? `<div>${todaySlots
                      .map(
                        (s) =>
                          `<div class="tx-action-row">` +
                          `<div><strong>${esc(s.startTime)}–${esc(s.endTime)}</strong> · ${esc(s.subjectName)}<div class="small text-muted">Class ${esc(s.classId)}${s.room ? ` · ${esc(s.room)}` : ""}</div></div>` +
                          `</div>`
                      )
                      .join("")}</div>`
                  : emptyState("No classes scheduled for today.", "", "bi-calendar3")
              }
            </div>

            <div class="panel">
              <div class="d-flex justify-content-between align-items-center mb-2">
                <h2 class="h6 m-0">Live classes &amp; active assessments</h2>
                <a class="small text-decoration-none" href="#live">Open live classes</a>
              </div>
              <div class="small text-muted mb-2">${esc(openQuizzes)} published quizzes/exams active.</div>
              ${
                liveUpcoming.length
                  ? `<div>${liveUpcoming
                      .map(
                        (l) =>
                          `<div class="tx-action-row">` +
                          `<div><strong>${esc(l.title)}</strong><div class="small text-muted">Class ${esc(l.classId)} · ${esc(fmtDateTime(l.scheduledAt))}</div></div>` +
                          `<span class="pill ${l.status === "live" ? "ok" : "warn"}">${esc(l.status)}</span>` +
                          `</div>`
                      )
                      .join("")}</div>`
                  : emptyState("No scheduled live classes.", "", "bi-camera-video")
              }
            </div>
          </div>

          <div class="col-lg-6">
            <div class="panel mb-3">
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

            <div class="panel">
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
      `;
    }

    // Student-First Home Screen
    const classId = Number(profile.classId);
    const hasClass = Number.isInteger(classId) && classId >= 1 && classId <= 10;
    const errors = [];

    const [todaySlots, liveClasses, assignments, submissions, quizzes, attempts, materials, allNotices] =
      await Promise.all([
        hasClass
          ? settledFetch("timetable", fetchRows("timetable_slots", (q) => q.eq("class_id", classId).eq("day_of_week", todayDow)), [], errors)
          : Promise.resolve([]),
        hasClass
          ? settledFetch("live_classes", fetchRows("live_classes", (q) => q.eq("class_id", classId).order("scheduled_at", {ascending: false}).limit(5)), [], errors)
          : Promise.resolve([]),
        hasClass
          ? settledFetch("assignments", fetchRows("assignments", (q) => q.eq("class_id", classId).order("deadline", {ascending: true}).limit(25)), [], errors)
          : Promise.resolve([]),
        settledFetch("submissions", fetchRows("assignment_submissions", (q) => q.eq("student_uid", user.id)), [], errors),
        hasClass
          ? settledFetch("quizzes", fetchRows("quizzes", (q) => q.eq("class_id", classId).eq("published", true).limit(25)), [], errors)
          : Promise.resolve([]),
        settledFetch("quiz_attempts", fetchRows("quiz_attempts", (q) => q.eq("student_uid", user.id)), [], errors),
        hasClass
          ? settledFetch("materials", fetchRows("materials", (q) => q.eq("class_id", classId).order("created_at", {ascending: false}).limit(3)), [], errors)
          : Promise.resolve([]),
        hasClass
          ? settledFetch("announcements", fetchRows("announcements", (q) => q.in("target_class_id", ["all", String(classId)]).limit(10)), [], errors)
          : settledFetch("announcements", fetchRows("announcements", (q) => q.eq("target_class_id", "all").limit(10)), [], errors)
      ]);

    if (errors.length === 8) {
      return renderErrorPanel("We couldn't load your learning information. Your account is safe. Please try again.");
    }

    todaySlots.sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
    allNotices.sort((a, b) => (toMs(b.createdAt) || 0) - (toMs(a.createdAt) || 0));

    const materialUrls = await Promise.all(
      materials.map((m) => (m.storagePath ? getSignedFileUrl("study-materials", m.storagePath) : Promise.resolve("")))
    );

    const submittedIds = new Set(submissions.map((s) => s.assignmentId));
    const pendingAssignments = assignments.filter((a) => !submittedIds.has(a.id));

    const attemptedQuizIds = new Set(
      attempts.filter((a) => a.status === "submitted" || a.submittedAt).map((a) => a.quizId)
    );
    const openQuizzes = quizzes.filter((q) => !attemptedQuizIds.has(q.id));
    const nextQuiz = openQuizzes[0] || null;
    const activeLive = liveClasses.find((l) => l.status === "live") || liveClasses.find((l) => l.status !== "ended") || null;
    const nextSlot = todaySlots[0] || null;
    const classNotices = allNotices.slice(0, 3);

    const recentActivity = [
      ...submissions.slice(0, 2).map((s) => ({
        label: s.status === "graded" ? "Homework graded" : "Homework submitted",
        detail: s.status === "graded" ? `Score: ${s.marks}` : "Waiting for teacher review"
      })),
      ...attempts.slice(0, 2).map((a) => ({
        label: "Quiz completed",
        detail: typeof a.score === "number" ? `Score: ${a.score}/${a.total}` : "Submitted"
      }))
    ].slice(0, 3);

    const warnBanner = errors.length
      ? `<div class="panel mb-3 border-warning d-flex flex-wrap justify-content-between align-items-center gap-2">` +
        `<span class="small">Some items could not refresh. Your account is safe.</span>` +
        `<button type="button" class="btn btn-outline-dark btn-sm" id="tx-retry-btn">Try again</button>` +
        `</div>`
      : "";

    const joinClassHref = activeLive && activeLive.status === "live" && activeLive.joinUrl ? activeLive.joinUrl : "#live";
    const joinIsExternal = activeLive && activeLive.status === "live" && activeLive.joinUrl;

    const primaryButtons = [
      {href: joinClassHref, icon: "bi-play-circle", label: "Join Class", external: joinIsExternal},
      {href: "#timetable", icon: "bi-calendar3", label: "Class Schedule", external: false},
      {href: "#assignments", icon: "bi-journal-check", label: "My Homework", external: false},
      {href: "#materials", icon: "bi-book", label: "Study Materials", external: false},
      {href: "#quizzes", icon: "bi-ui-radios", label: "Practice Quiz", external: false},
      {href: "#live", icon: "bi-camera-video", label: "Live Classes", external: false}
    ]
      .map(
        (b) =>
          `<div class="col-6 col-md-4 col-lg-2">` +
          `<a class="tx-quick-btn" href="${esc(b.href)}"${b.external ? ' target="_blank" rel="noopener noreferrer"' : ""}>` +
          `<i class="bi ${b.icon}" aria-hidden="true"></i><span>${esc(b.label)}</span>` +
          `</a></div>`
      )
      .join("");

    const nextClassSummary = activeLive
      ? `<strong>${esc(activeLive.title)}</strong> · ${activeLive.status === "live" ? '<span class="pill ok">Live now</span>' : esc(fmtDateTime(activeLive.scheduledAt))}`
      : nextSlot
        ? `<strong>${esc(nextSlot.subjectName)}</strong> · Today ${esc(nextSlot.startTime)}–${esc(nextSlot.endTime)}`
        : "No class scheduled right now.";

    const materialsHtml = materials.length
      ? materials
          .map((m, idx) => {
            const url = materialUrls[idx];
            return (
              `<div class="tx-action-row">` +
              `<div><strong>${esc(m.title)}</strong><div class="small text-muted">${esc(m.subjectName || "Study")} · ${esc(fmtDate(m.createdAt))}</div></div>` +
              `${url ? `<a class="btn btn-outline-dark btn-sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open</a>` : `<a class="btn btn-outline-dark btn-sm" href="#materials">View</a>`}` +
              `</div>`
            );
          })
          .join("")
      : `<p class="small text-muted mb-2">No new materials shared yet.</p>`;

    return `
      ${warnBanner}

      <div class="tx-hero-banner">
        <div>
          <h2 class="h4 mb-1">Hello, ${esc(profile.name || "Student")}!</h2>
          <p class="small text-muted mb-0">${hasClass ? `Class ${esc(classId)} · ` : ""}Ready to join class or continue learning.</p>
        </div>
        <a class="btn btn-mark" href="${esc(joinClassHref)}"${joinIsExternal ? ' target="_blank" rel="noopener noreferrer"' : ""}>
          <i class="bi bi-camera-video me-1" aria-hidden="true"></i>${activeLive && activeLive.status === "live" ? "Join Class now" : "Join Class"}
        </a>
      </div>

      <div class="row g-2 mb-4">${primaryButtons}</div>

      <div class="row g-3">
        <div class="col-lg-7">
          <div class="panel">
            <h2 class="h6 mb-3">Up next for you</h2>

            <div class="tx-queue-item d-flex flex-wrap justify-content-between align-items-center gap-2">
              <div>
                <div class="small text-muted">Next class</div>
                <div>${nextClassSummary}</div>
              </div>
              <a class="btn btn-outline-dark btn-sm" href="#timetable">Class Schedule</a>
            </div>

            <div class="tx-queue-item d-flex flex-wrap justify-content-between align-items-center gap-2">
              <div>
                <div class="small text-muted">Pending homework</div>
                <div>${
                  pendingAssignments.length
                    ? `<strong>${pendingAssignments.length}</strong> ${pendingAssignments.length === 1 ? "task" : "tasks"} waiting${pendingAssignments[0] ? ` · ${esc(pendingAssignments[0].title)} (due ${esc(fmtDate(pendingAssignments[0].deadline))})` : ""}`
                    : "All caught up for now."
                }</div>
              </div>
              <a class="btn ${pendingAssignments.length ? "btn-mark" : "btn-outline-dark"} btn-sm" href="#assignments">My Homework</a>
            </div>

            <div class="tx-queue-item d-flex flex-wrap justify-content-between align-items-center gap-2">
              <div>
                <div class="small text-muted">Upcoming quiz</div>
                <div>${
                  nextQuiz
                    ? `<strong>${esc(nextQuiz.title)}</strong> · ${esc(nextQuiz.subjectName || "Practice")}`
                    : "No upcoming quiz waiting right now."
                }</div>
              </div>
              <a class="btn ${nextQuiz ? "btn-mark" : "btn-outline-dark"} btn-sm" href="#quizzes">Practice Quiz</a>
            </div>
          </div>
        </div>

        <div class="col-lg-5">
          <div class="panel mb-3">
            <div class="d-flex justify-content-between align-items-center mb-2">
              <h2 class="h6 m-0">Recently shared materials</h2>
              <a class="small text-decoration-none" href="#materials">View all</a>
            </div>
            ${materialsHtml}
          </div>

          <div class="panel mb-3">
            <h2 class="h6 mb-2">Teacher announcements</h2>
            ${
              classNotices.length
                ? classNotices
                    .map(
                      (n) =>
                        `<div class="tx-action-row"><div><strong>${esc(n.title)}</strong><div class="small text-muted">${esc(n.body)}</div><div class="small text-muted mt-1">${esc(fmtDate(n.createdAt))}</div></div></div>`
                    )
                    .join("")
                : `<p class="small text-muted mb-0">No announcements right now.</p>`
            }
          </div>

          ${
            recentActivity.length
              ? `<div class="panel"><h2 class="h6 mb-2">Recent learning activity</h2>${recentActivity
                  .map((r) => `<div class="tx-action-row"><strong>${esc(r.label)}</strong><span class="small text-muted">${esc(r.detail)}</span></div>`)
                  .join("")}</div>`
              : ""
          }
        </div>
      </div>

      <div class="tx-family-strip">
        <span class="small text-muted">Parents &amp; guardians: view attendance, progress, fees, and teacher updates in one place.</span>
        <a class="btn btn-outline-dark btn-sm" href="#family">Family Information</a>
      </div>
    `;
  },

  wire(_ctx, navigate) {
    el("tx-retry-btn")?.addEventListener("click", () => navigate());
  }
};
