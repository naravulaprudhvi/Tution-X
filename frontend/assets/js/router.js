import {signOutAccount} from "./services/authService.js";
import {el, renderErrorPanel, renderLoading, toast} from "./ui.js";
import { homePage } from "./pages/home.js";
import { studentsPage } from "./pages/students.js";
import { studentProfilePage } from "./pages/student-profile.js";
import { classesPage } from "./pages/classes.js";
import { timetablePage } from "./pages/timetable.js";
import { attendancePage } from "./pages/attendance.js";
import { materialsPage } from "./pages/materials.js";
import { assignmentsPage } from "./pages/assignments.js";
import { quizzesPage } from "./pages/quizzes.js";
import { livePage } from "./pages/live.js";
import { feesPage } from "./pages/fees.js";
import { chatPage } from "./pages/chat.js";
import { noticesPage } from "./pages/notices.js";
import { reportsPage } from "./pages/reports.js";
import { profilePage } from "./pages/profile.js";
import { notificationsPage } from "./pages/notifications.js";
import { familyPage } from "./pages/family.js";

export const NAV = {
  teacher: [
    ["home", "Dashboard", "bi-grid"],
    ["students", "Students", "bi-people"],
    ["classes", "Classes & Subjects", "bi-book"],
    ["timetable", "Timetable", "bi-calendar3"],
    ["attendance", "Attendance", "bi-check2-square"],
    ["materials", "Materials & Videos", "bi-folder2-open"],
    ["assignments", "Assignments", "bi-file-earmark-text"],
    ["quizzes", "Quizzes & Exams", "bi-ui-checks"],
    ["live", "Live Classes", "bi-camera-video"],
    ["fees", "Fees & Reports", "bi-credit-card"],
    ["reports", "Performance", "bi-bar-chart"],
    ["chat", "Messages", "bi-chat-left-text"],
    ["notices", "Announcements", "bi-megaphone"]
  ],
  student: [
    ["home", "Home", "bi-house-door"],
    ["live", "Classes", "bi-camera-video"],
    ["assignments", "Homework", "bi-journal-check"],
    ["materials", "Study", "bi-book"],
    ["family", "For Parents", "bi-people"]
  ]
};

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
    home: "Daily classes, student summary, and recent centre activity",
    students: "Create, filter, edit, and manage active student accounts",
    "student-profile": "Individual student attendance, assessments, and fee history",
    classes: "Organize grades 1–10 and subject assignments",
    timetable: "Weekly class timings with automatic clash detection",
    attendance: "Manual daily attendance entry and monthly class reports",
    materials: "Upload study notes and manage recorded class videos",
    assignments: "Create homework tasks and evaluate student submissions",
    quizzes: "Manage MCQ quizzes, online exams, and published results",
    live: "Schedule and start secure Jitsi live classroom sessions",
    fees: "Create student fees, verify payments, and run due reminders",
    reports: "Class-wide attendance, quiz, exam, and assignment progress",
    chat: "Direct messaging with students",
    notices: "Publish centre-wide or class-specific announcements",
    notifications: "Alerts and notification delivery preferences"
  },
  student: {
    home: "Start learning, join live classes, or check homework",
    timetable: "Your weekly class timings and room schedule",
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
  home: homePage,
  students: studentsPage,
  "student-profile": studentProfilePage,
  classes: classesPage,
  timetable: timetablePage,
  attendance: attendancePage,
  materials: materialsPage,
  assignments: assignmentsPage,
  quizzes: quizzesPage,
  live: livePage,
  fees: feesPage,
  reports: reportsPage,
  chat: chatPage,
  notices: noticesPage,
  profile: profilePage,
  notifications: notificationsPage,
  family: familyPage
};

let activeCleanup = null;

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

    const group = {timetable: "live", quizzes: "materials", chat: "family", profile: "family"};
    const activeKey = ctx.role === "student" ? group[key] || key : key;
    el("nav").innerHTML =
      `<div class="side-brand-wrap"><a class="brand" href="#home" title="Tution X"><i>X</i><span class="side-brand-text">Tution X</span></a></div>` +
      `<div class="side-links">` +
      NAV[ctx.role]
        .map(([k, label, icon]) => {
          const isActive =
            k === activeKey || (ctx.role === "teacher" && key === "student-profile" && k === "students");
          return (
            `<a class="nav-i ${isActive ? "on" : ""}" href="#${k}" title="${label}">` +
            `<i class="bi ${icon}" aria-hidden="true"></i><span>${label}</span></a>`
          );
        })
        .join("") +
      `</div>`;

    const roleTitles = ROUTE_TITLES[ctx.role] || {};
    const roleSubs = ROUTE_SUBTITLES[ctx.role] || {};
    const navItem = NAV[ctx.role].find(([k]) => k === key);
    el("title").textContent = roleTitles[key] || (navItem ? navItem[1] : "Dashboard");
    const subEl = el("subtitle");
    if (subEl) subEl.textContent = roleSubs[key] || "";
    el("view").innerHTML = renderLoading("Loading...");

    try {
      const page = PAGES[key];
      const html = await page.render(ctx);
      if (revision !== current) return;
      const groupLinks = {
        live: [["live", "Online classes"], ["timetable", "Timetable"]],
        materials: [["materials", "Materials"], ["quizzes", "Quizzes"]]
      };
      const links = ctx.role === "student" && groupLinks[activeKey];
      const tabs = links ? `<nav aria-label="Section pages" class="d-flex gap-2 mb-3">${links.map(([route, label]) =>
        `<a class="btn ${route === key ? "btn-mark" : "btn-outline-dark"}" href="#${route}">${label}</a>`).join("")}</nav>` : "";
      el("view").innerHTML = tabs + html;
      if (typeof page.wire === "function") {
        const cleanup = await page.wire(ctx, navigate);
        if (typeof cleanup === "function") {
          if (revision === current) activeCleanup = cleanup;
          else cleanup();
        }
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

  return { navigate };
}
