import { auth, db, esc } from "./fb.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { el, initModal, renderErrorPanel, showStudentOnboarding } from "./ui.js";
import { createRouter, NAV } from "./router.js";

const state = {
  user: null,
  role: null,
  profile: null,
  navigate: null
};

const router = createRouter(() => state);
state.navigate = router.navigate;

let notifUnsub = null;

function stopNotifListener() {
  if (notifUnsub) {
    notifUnsub();
    notifUnsub = null;
  }
}

function startNotifListener(uid) {
  stopNotifListener();
  const q = query(
    collection(db, "notifications", uid, "items"),
    where("read", "==", false)
  );
  notifUnsub = onSnapshot(
    q,
    (snap) => {
      const badge = el("notif-badge");
      if (!badge) return;
      const count = snap.size;
      badge.textContent = count > 99 ? "99+" : String(count);
      badge.classList.toggle("d-none", count === 0);
    },
    () => {
      // ignore transient listener error on sign-out
    }
  );
}

function showBootstrapError(message, retryFn, { allowSignOut = true } = {}) {
  el("title").textContent = "Tution X";
  el("view").innerHTML = renderErrorPanel(message, {
    title: "Unable to load your account",
    showRetry: true,
    showSignOut: allowSignOut
  });
  el("tx-retry-btn")?.addEventListener("click", retryFn);
  el("tx-relogin-btn")?.addEventListener("click", async () => {
    await signOut(auth).catch(() => {});
    location.replace("index.html");
  });
}

async function initSession(u) {
  stopNotifListener();
  if (!u) {
    location.replace("index.html");
    return;
  }

  state.user = u;
  try {
    const tokenResult = await u.getIdTokenResult(true);
    state.role = tokenResult.claims.role || null;
  } catch (err) {
    console.error("Failed to verify user role claim:", err);
    if (!navigator.onLine || err?.code === "auth/network-request-failed" || err?.code === "unavailable") {
      showBootstrapError(
        "We couldn't reach the server to check your account. Your account is safe. Please try again.",
        () => initSession(u)
      );
      return;
    }
    state.role = null;
  }

  if (!NAV[state.role]) {
    await signOut(auth).catch(() => {});
    location.replace("index.html");
    return;
  }

  try {
    const snap = await getDoc(doc(db, "users", u.uid));
    const profile = snap.exists() ? snap.data() : null;
    if (!profile || profile.active !== true || profile.role !== state.role) {
      await signOut(auth).catch(() => {});
      location.replace("index.html");
      return;
    }
    state.profile = { id: snap.id, ...profile };
  } catch (err) {
    console.error("Failed to verify user profile:", err);
    if (!navigator.onLine || err?.code === "unavailable") {
      showBootstrapError(
        "We couldn't load your learning profile right now. Your account is safe. Please try again.",
        () => initSession(u)
      );
      return;
    }
    await signOut(auth).catch(() => {});
    location.replace("index.html");
    return;
  }

  document.body.classList.toggle("role-student", state.role === "student");
  document.body.classList.toggle("role-teacher", state.role === "teacher");

  const bell = el("notif-bell");
  if (bell) {
    bell.hidden = state.role === "student";
  }

  const label = state.profile.name || u.email || u.phoneNumber || "";
  const whoEl = el("who");
  const whoWrap = el("who-wrap");
  if (state.role === "teacher") {
    const text = `${label} · Teacher`;
    if (whoEl) whoEl.textContent = text;
    if (whoWrap) {
      whoWrap.innerHTML = `<span class="tx-user-chip"><i class="bi bi-person-badge" aria-hidden="true"></i><span>${esc(text)}</span></span>`;
    }
    startNotifListener(u.uid);
  } else {
    const text = `${label} · Class ${state.profile.classId}`;
    if (whoEl) whoEl.textContent = text;
    if (whoWrap) {
      whoWrap.innerHTML = `<a href="#profile" class="tx-user-chip" title="Profile and guardian contact"><i class="bi bi-person-circle" aria-hidden="true"></i><span>${esc(text)}</span></a>`;
    }
  }

  await router.navigate();

  if (state.role === "student") {
    showStudentOnboarding(u.uid);
  }
}

initModal(() => router.navigate());

// Collapsible desktop sidebar state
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

onAuthStateChanged(auth, (u) => {
  initSession(u);
});

window.addEventListener("hashchange", () => {
  if (state.role && state.profile) {
    router.navigate();
  }
});

el("out")?.addEventListener("click", async () => {
  stopNotifListener();
  await signOut(auth);
});
