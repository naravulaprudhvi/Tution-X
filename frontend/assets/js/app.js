import {esc, getSupabase} from "./fb.js";
import {
  getCurrentSession,
  fetchOwnProfile,
  signOutAccount,
  subscribeAuthChanges
} from "./services/authService.js";
import {loginOneSignal} from "./services/onesignalService.js";
import {subscribeTableChanges, unsubscribeAllChannels} from "./services/realtimeService.js";
import {el, initModal, renderErrorPanel} from "./ui.js";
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

async function clearSessionCaches() {
  try {
    if (typeof sessionStorage === "undefined") return;
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith("tx_home_cache_")) sessionStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

async function initSession(session) {
  if (!session?.user) {
    initializedUid = "";
    await clearSessionCaches();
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

  } else {
    const text = `${label} · Class ${state.profile.classId}`;
    if (whoEl) whoEl.textContent = text;
    if (whoWrap) {
      whoWrap.innerHTML = `<a href="#profile" class="tx-user-chip" title="Profile and guardian contact"><i class="bi bi-person-circle" aria-hidden="true"></i><span>${esc(text)}</span></a>`;
    }
  }

  await router.navigate();

  // Defer third-party push SDK & badge listeners slightly so primary content paints first
  setTimeout(() => {
    if (initializedUid !== u.id) return;
    loginOneSignal(u.id).catch(() => {});
    if (role === "teacher") startNotifListener(u.id).catch(() => {});
  }, 150);
}

el("skip-main")?.addEventListener("click", event => {
  event.preventDefault();
  el("main-content").focus();
});
el("mobile-menu")?.addEventListener("click", () => {
  const open = document.body.classList.toggle("nav-open");
  el("mobile-menu").setAttribute("aria-expanded", String(open));
  if (open) el("nav")?.querySelector(".on")?.focus();
});
document.addEventListener("click", event => {
  if (!event.target.closest("#account-menu")) el("account-menu").open = false;
  if (!event.target.closest("#mobile-menu, #teacher-mob-more, #nav") && document.body.classList.contains("nav-open")) {
    document.body.classList.remove("nav-open");
    el("mobile-menu").setAttribute("aria-expanded", "false");
    el("teacher-mob-more")?.setAttribute("aria-expanded", "false");
  }
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (el("account-menu").open) {
    el("account-menu").open = false;
    el("account-menu").querySelector("summary").focus();
  }
  if (document.body.classList.contains("nav-open")) {
    document.body.classList.remove("nav-open");
    el("mobile-menu").setAttribute("aria-expanded", "false");
    el("mobile-menu").focus();
  }
});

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
    el("account-menu").open = false;
    el("main-content").focus({preventScroll: true});
    router.navigate();
  }
});

el("out")?.addEventListener("click", async () => {
  await clearSessionCaches();
  await stopNotifListener();
  await unsubscribeAllChannels();
  await signOutAccount();
  location.replace("index.html");
});
