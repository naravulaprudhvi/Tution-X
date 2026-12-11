import {signOutAccount} from "./services/authService.js";
import {el, renderErrorPanel, renderLoading, toast} from "./ui.js";
import {homePage} from "./pages/home.js";

export const NAV = {
  teacher: [
    ["home", "Home", "bi-house-door"],
    ["live", "Online classes", "bi-camera-video"],
    ["timetable", "Timetable", "bi-calendar3"],
    ["attendance", "Attendance", "bi-check2-square"],
    ["assignments", "Homework", "bi-file-earmark-text"],
    ["quizzes", "Quizzes & exams", "bi-ui-checks"],
    ["materials", "Study materials", "bi-folder2-open"],
    ["students", "Students", "bi-people"],
    ["fees", "Fees & receipts", "bi-credit-card"],
    ["classes", "Grades & subjects", "bi-book"],
    ["notices", "Announcements", "bi-megaphone"],
    ["chat", "Messages", "bi-chat-left-text"],
    ["reports", "Performance", "bi-bar-chart"]
  ],
  student: [
    ["home", "Home", "bi-house-door"],
    ["live", "Classes", "bi-camera-video"],
    ["assignments", "Homework", "bi-journal-check"],
    ["materials", "Study", "bi-book"],
    ["family", "For Parents", "bi-people"]
  ]
};

const TEACHER_NAV_GROUPS = [
  {label: "Daily", keys: new Set(["home", "live", "timetable", "attendance"])},
  {label: "Teaching", keys: new Set(["assignments", "quizzes", "materials"])},
  {label: "Centre", keys: new Set(["students", "fees", "classes"])},
  {label: "Comms & reports", keys: new Set(["notices", "chat", "reports"])}
];

const EXTRA_ROUTES = {
  teacher: ["student-profile", "notifications"],
  student: ["timetable", "quizzes", "chat", "profile"]
};

const ROUTE_TITLES = {
  teacher: {
    "student-profile": "Student Profile",
    notifications: "Notifications"
  },
  student: {
    home: "Home",
    timetable: "Class Schedule",
    assignments: "My Homework",
    materials: "Study Materials",
    quizzes: "Practice Quiz",
    live: "Live Classes",
    family: "Family Information",
    chat: "Contact Teacher",
    profile: "Guardian Contact Details"
  }
};

const ROUTE_SUBTITLES = {
  teacher: {
    home: "",
    students: "Create, filter, edit, and manage active student accounts",
    "student-profile": "Individual student attendance, assessments, and fee history",
    classes: "Organize grades 1–10 and subject assignments",
    timetable: "Weekly class timings with automatic clash detection",
    attendance: "Manual daily attendance entry and monthly class reports",
    materials: "Upload study notes and manage recorded class videos",
    assignments: "Create homework tasks and evaluate student submissions",
    quizzes: "Manage MCQ quizzes, online exams, and published results",
    live: "Schedule, manage, and start Google Meet live classroom sessions",
    fees: "Create student fees, record payments, and send reminders",
    reports: "Class-wide attendance, quiz, exam, and assignment progress",
    chat: "Direct messaging with students",
    notices: "Publish centre-wide or class-specific announcements",
    notifications: "Alerts and notification delivery preferences"
  },
  student: {
    home: "",
    timetable: "Your weekly class timings and schedule",
    assignments: "View tasks, send answers, and read teacher feedback",
    materials: "Notes, worksheets, and recorded video lessons for your class",
    quizzes: "Practice quizzes and scheduled examinations",
    live: "Join live classes shared by your teacher",
    family: "Attendance summary, academic progress, fees, and teacher updates",
    chat: "Send questions directly to your teacher",
    profile: "Student account details and guardian contact information"
  }
};

const PAGES = {
  home: () => homePage,
  students: () => import("./pages/students.js").then((m) => m.studentsPage),
  "student-profile": () => import("./pages/student-profile.js").then((m) => m.studentProfilePage),
  classes: () => import("./pages/classes.js").then((m) => m.classesPage),
  timetable: () => import("./pages/timetable.js").then((m) => m.timetablePage),
  attendance: () => import("./pages/attendance.js").then((m) => m.attendancePage),
  materials: () => import("./pages/materials.js").then((m) => m.materialsPage),
  assignments: () => import("./pages/assignments.js").then((m) => m.assignmentsPage),
  quizzes: () => import("./pages/quizzes.js").then((m) => m.quizzesPage),
  live: () => import("./pages/live.js").then((m) => m.livePage),
  fees: () => import("./pages/fees.js").then((m) => m.feesPage),
  reports: () => import("./pages/reports.js").then((m) => m.reportsPage),
  chat: () => import("./pages/chat.js").then((m) => m.chatPage),
  notices: () => import("./pages/notices.js").then((m) => m.noticesPage),
  profile: () => import("./pages/profile.js").then((m) => m.profilePage),
  notifications: () => import("./pages/notifications.js").then((m) => m.notificationsPage),
  family: () => import("./pages/family.js").then((m) => m.familyPage)
};

let activeCleanup = null;
const GROUP = {timetable: "live", quizzes: "materials", chat: "family", profile: "family"};
const PREFETCHED = new Set();

function prefetchRoutes(role) {
  const targets =
    role === "student"
      ? ["live", "assignments", "materials", "family", "quizzes", "timetable"]
      : ["live", "timetable", "attendance", "fees", "assignments", "students"];
  const run = () => {
    targets.forEach((key) => {
      if (!PREFETCHED.has(key) && PAGES[key]) {
        PREFETCHED.add(key);
        PAGES[key]().catch(() => {});
      }
    });
  };
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(run, {timeout: 1000});
  } else {
    setTimeout(run, 300);
  }
}

function renderSidebarNav(role, key, activeKey) {
  const map = new Map(NAV[role].map(([k, label, icon]) => [k, {k, label, icon}]));
  const linkHtml = ({k, label, icon}) => {
    const isActive =
      k === activeKey || (role === "teacher" && key === "student-profile" && k === "students");
    return (
      `<a class="nav-i ${isActive ? "on" : ""}" href="#${k}" ${isActive ? 'aria-current="page"' : ""} title="${label}">` +
      `<i class="bi ${icon}" aria-hidden="true"></i><span>${label}</span></a>`
    );
  };

  let bodyHtml = "";
  if (role === "teacher") {
    bodyHtml = TEACHER_NAV_GROUPS.map((grp) => {
      const items = [...grp.keys].map((k) => map.get(k)).filter(Boolean).map(linkHtml).join("");
      return `<div class="side-group"><div class="side-group-label">${grp.label}</div>${items}</div>`;
    }).join("");
  } else {
    bodyHtml = NAV[role].map(([k, label, icon]) => linkHtml({k, label, icon})).join("");
  }

  return (
    `<div class="side-brand-wrap"><a class="brand" href="#home" title="Tution X"><i>X</i><span class="side-brand-text">Tution X</span></a></div>` +
    `<div class="side-links">${bodyHtml}</div>`
  );
}

function renderTeacherMobileBar(role, activeKey) {
  const bar = el("teacher-mob-bar");
  if (!bar) return;
  if (role !== "teacher") {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  bar.hidden = false;
  const quick = [
    ["home", "Home", "bi-house-door"],
    ["live", "Classes", "bi-camera-video"],
    ["attendance", "Attendance", "bi-check2-square"],
    ["fees", "Fees", "bi-credit-card"]
  ];
  bar.innerHTML =
    quick
      .map(([k, label, icon]) => {
        const on = k === activeKey;
        return `<a class="nav-i${on ? " on" : ""}" href="#${k}"${on ? ' aria-current="page"' : ""}><i class="bi ${icon}" aria-hidden="true"></i><span>${label}</span></a>`;
      })
      .join("") +
    `<button type="button" class="nav-i" id="teacher-mob-more" aria-controls="nav" aria-expanded="false"><i class="bi bi-grid" aria-hidden="true"></i><span>More</span></button>`;

  el("teacher-mob-more")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = document.body.classList.toggle("nav-open");
    el("mobile-menu")?.setAttribute("aria-expanded", String(open));
    el("teacher-mob-more")?.setAttribute("aria-expanded", String(open));
    if (open) el("nav")?.querySelector(".on")?.focus();
  });
}

export function createRouter(getContext) {
  let revision = 0;
  async function navigate() {
    const current = ++revision;
    const ctx = getContext();
    if (!ctx.role || !NAV[ctx.role]) return;

    const allowedKeys = new Set([
      ...NAV[ctx.role].map(([k]) => k),
      ...(EXTRA_ROUTES[ctx.role] || [])
    ]);
    const requested = (location.hash || "#home").slice(1).split("?")[0];

    if (requested && requested !== "home" && !allowedKeys.has(requested)) {
      toast("You do not have access to that section.", "bad");
      location.hash = "#home";
      return;
    }

    const key = allowedKeys.has(requested) ? requested : "home";

    if (typeof activeCleanup === "function") {
      try {
        activeCleanup();
      } catch {
        // ignore cleanup error
      }
      activeCleanup = null;
    }

    document.body.classList.remove("nav-open");
    el("mobile-menu")?.setAttribute("aria-expanded", "false");
    const activeKey = ctx.role === "student" ? GROUP[key] || key : key;

    el("nav").innerHTML = renderSidebarNav(ctx.role, key, activeKey);
    renderTeacherMobileBar(ctx.role, activeKey);

    const roleTitles = ROUTE_TITLES[ctx.role] || {};
    const roleSubs = ROUTE_SUBTITLES[ctx.role] || {};
    const navItem = NAV[ctx.role].find(([k]) => k === key);
    let pageTitle = roleTitles[key] || (navItem ? navItem[1] : "Dashboard");
    if (ctx.role === "student" && key === "home" && Number.isInteger(Number(ctx.profile?.classId))) {
      pageTitle = `Class ${ctx.profile.classId} · Home`;
    }
    el("title").textContent = pageTitle;
    const subEl = el("subtitle");
    if (subEl) subEl.textContent = key === "home" ? "" : roleSubs[key] || "";
    const existingView = el("view");
    if (key !== "home") {
      existingView.innerHTML = renderLoading("Loading...");
    } else if (!existingView.innerHTML.trim()) {
      existingView.innerHTML = renderLoading("Checking your classes...");
    }

    try {
      const page = await PAGES[key]();
      if (revision !== current) return;
      const html = await page.render(ctx);
      if (revision !== current) return;
      const groupLinks = {
        live: [["live", "Online classes"], ["timetable", "Timetable"]],
        materials: [["materials", "Notes & videos"], ["quizzes", "Practice quizzes"]]
      };
      const links = ctx.role === "student" && groupLinks[activeKey];
      const tabs = links
        ? `<nav aria-label="Section pages" class="tx-section-tabs">${links
            .map(([route, label]) => `<a class="tx-subtab${route === key ? " on" : ""}" href="#${route}"${route === key ? ' aria-current="page"' : ""}>${label}</a>`)
            .join("")}</nav>`
        : "";
      el("view").innerHTML = tabs + html;
      if (typeof page.wire === "function") {
        const cleanup = await page.wire(ctx, navigate);
        if (typeof cleanup === "function") {
          if (revision === current) activeCleanup = cleanup;
          else cleanup();
        }
      }
      if (key === "home" && revision === current) {
        prefetchRoutes(ctx.role);
      }
    } catch (err) {
      if (revision !== current) return;
      console.error(`Failed to load page "${key}":`, err);
      const code = String(err?.code || "");
      const status = Number(err?.status || 0);
      const isAuthErr =
        code === "permission-denied" ||
        code === "unauthenticated" ||
        code === "42501" ||
        code === "PGRST301" ||
        status === 401 ||
        status === 403;
      const message = isAuthErr
        ? "Your session could not access this page. Your account is safe — try again or sign in again."
        : "We couldn't load your learning information. Your account is safe. Please try again.";

      el("view").innerHTML = renderErrorPanel(message, {
        title: "Couldn't load this page",
        showRetry: true,
        showHome: key !== "home",
        showSignOut: isAuthErr
      });
      el("tx-retry-btn")?.addEventListener("click", () => navigate());
      el("tx-relogin-btn")?.addEventListener("click", async () => {
        await signOutAccount();
        location.replace("index.html");
      });
    }
  }

  return {navigate};
}
