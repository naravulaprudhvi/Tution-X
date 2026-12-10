import {esc, getSupabase} from "./fb.js";
import {
  getCurrentSession,
  fetchOwnProfile,
  signOutAccount,
  subscribeAuthChanges
} from "./services/authService.js";
import {loginOneSignal} from "./services/onesignalService.js";
import {subscribeTableChanges, unsubscribeAllChannels} from "./services/realtimeService.js";
import {el, initModal, renderErrorPanel, showStudentOnboarding} from "./ui.js";
import {createRouter, NAV} from "./router.js";

const state = {
  user: null,
  role: null,
  profile: null,
  navigate: null
};

const router = createRouter(() => state);
state.navigate = router.navigate;

let notifCleanup = null;
let initializedUid = "";

async function stopNotifListener() {
  if (notifCleanup) {
    await notifCleanup().catch(() => {});
    notifCleanup = null;
  }
}

async function refreshUnreadBadge(uid) {
  const badge = el("notif-badge");
  if (!badge || !uid) return;
  try {
    const supabase = await getSupabase();
    const {count} = await supabase
      .from("notifications")
      .select("id", {count: "exact", head: true})
      .eq("user_id", uid)
      .eq("read", false);
    const total = count || 0;
    badge.textContent = total > 99 ? "99+" : String(total);
    badge.classList.toggle("d-none", total === 0);
  } catch {
    // ignore transient error
  }
}

async function startNotifListener(uid) {
  await stopNotifListener();
  await refreshUnreadBadge(uid);
  notifCleanup = await subscribeTableChanges(
    `notifications:${uid}`,
    {event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${uid}`},
    () => {
      refreshUnreadBadge(uid);
    }
  );
}

function showBootstrapError(message, retryFn, {allowSignOut = true} = {}) {
  el("title").textContent = "Tution X";
  el("view").innerHTML = renderErrorPanel(message, {
    title: "Unable to load your account",
    showRetry: true,
    showSignOut: allowSignOut
  });
  el("tx-retry-btn")?.addEventListener("click", retryFn);
  el("tx-relogin-btn")?.addEventListener("click", async () => {
    await signOutAccount();
    location.replace("index.html");
  });
}

async function initSession(session) {
  if (!session?.user) {
    initializedUid = "";
    await stopNotifListener();
    await unsubscribeAllChannels();
    location.replace("index.html");
    return;
  }

  const u = session.user;
  if (initializedUid === u.id && state.profile) {
    state.user = u;
    return;
  }

  state.user = u;
  const metaRole = u.app_metadata?.role || null;

  let profile = null;
  try {
    profile = await fetchOwnProfile(u.id);
  } catch (err) {
    console.error("Failed to verify user profile:", err);
    if (!navigator.onLine || /network|fetch/i.test(String(err?.message || ""))) {
      showBootstrapError(
        "We couldn't load your learning profile right now. Your account is safe. Please try again.",
        () => initSession(session)
      );
      return;
    }
    await signOutAccount();
    location.replace("index.html");
    return;
  }

  const role = profile?.role || metaRole;
  if (!profile || profile.active !== true || !NAV[role] || (metaRole && profile.role !== metaRole)) {
    await signOutAccount();
    location.replace("index.html");
    return;
  }

  initializedUid = u.id;
  state.role = role;
  state.profile = profile;

  document.body.classList.toggle("role-student", state.role === "student");
  document.body.classList.toggle("role-teacher", state.role === "teacher");

  const bell = el("notif-bell");
  if (bell) {
    bell.hidden = state.role === "student";
  }

  const label = state.profile.name || u.email || u.phone || "";
  const whoEl = el("who");
  const whoWrap = el("who-wrap");
  if (state.role === "teacher") {
    const text = `${label} · Teacher`;
    if (whoEl) whoEl.textContent = text;
    if (whoWrap) {
      whoWrap.innerHTML = `<span class="tx-user-chip"><i class="bi bi-person-badge" aria-hidden="true"></i><span>${esc(text)}</span></span>`;
    }
    await startNotifListener(u.id);
  } else {
    const text = `${label} · Class ${state.profile.classId}`;
    if (whoEl) whoEl.textContent = text;
    if (whoWrap) {
      whoWrap.innerHTML = `<a href="#profile" class="tx-user-chip" title="Profile and guardian contact"><i class="bi bi-person-circle" aria-hidden="true"></i><span>${esc(text)}</span></a>`;
    }
  }

  // Register user in OneSignal silently if configured and permitted
  loginOneSignal(u.id).catch(() => {});

  await router.navigate();

  if (state.role === "student") {
    showStudentOnboarding(u.id);
  }
}

initModal(() => router.navigate());

try {
  if (localStorage.getItem("tx_side_collapsed") === "1") {
    document.body.classList.add("side-collapsed");
    el("side-toggle")?.setAttribute("aria-expanded", "false");
  }
} catch {
  // ignore storage errors
}

el("side-toggle")?.addEventListener("click", () => {
  const collapsed = document.body.classList.toggle("side-collapsed");
  el("side-toggle")?.setAttribute("aria-expanded", collapsed ? "false" : "true");
  try {
    localStorage.setItem("tx_side_collapsed", collapsed ? "1" : "0");
  } catch {
    // ignore storage errors
  }
});

(async () => {
  try {
    const session = await getCurrentSession();
    await initSession(session);
    await subscribeAuthChanges((_event, nextSession) => {
      initSession(nextSession);
    });
  } catch (err) {
    console.error("Session bootstrap error:", err);
    showBootstrapError(
      "Could not connect to authentication service. Please check your configuration and try again.",
      () => location.reload()
    );
  }
})();

window.addEventListener("hashchange", () => {
  if (state.role && state.profile) {
    router.navigate();
  }
});

el("out")?.addEventListener("click", async () => {
  await stopNotifListener();
  await unsubscribeAllChannels();
  await signOutAccount();
  location.replace("index.html");
});
