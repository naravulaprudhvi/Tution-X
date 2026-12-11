import {
  getCurrentSession,
  fetchOwnProfile,
  isLocalHost,
  sendPasswordReset,
  signInWithEmail,
  signOutAccount,
  subscribeAuthChanges,
  updatePassword
} from "../services/authService.js";

const el = (id) => document.getElementById(id);

let authCheckInFlight = false;
let signInInFlight = false;
let recoveryMode = false;

function setFeedback(text, isSuccess = false) {
  const node = el("msg");
  if (!node) return;
  node.className = isSuccess ? "text-success small mb-2" : "text-danger small mb-2";
  node.textContent = text;
}

function resolveLoginEmail(rawIdentifier) {
  const trimmed = String(rawIdentifier || "").trim();
  if (!trimmed) return "";
  if (trimmed.includes("@")) return trimmed.toLowerCase();
  if (isLocalHost && /^[a-z0-9._-]+$/i.test(trimmed)) {
    return `${trimmed.toLowerCase()}@tutionx.test`;
  }
  return trimmed;
}

function mapSupabaseAuthError(err) {
  const msg = String(err?.message || "").toLowerCase();
  const status = Number(err?.status || 0);
  if (msg.includes("supabase is not configured")) {
    return "Supabase configuration is missing. Set SUPABASE_URL and SUPABASE_ANON_KEY in .env or services/supabaseConfig.js.";
  }
  if (msg.includes("failed to fetch") || msg.includes("network") || status === 0) {
    return "Network error while contacting authentication server. Check your connection and try again.";
  }
  if (msg.includes("rate limit") || status === 429) {
    return "Too many failed attempts. Wait a few minutes and try again.";
  }
  if (msg.includes("banned") || msg.includes("disabled")) {
    return "Your account has been disabled. Contact your teacher.";
  }
  if (msg.includes("invalid login credentials")) {
    return "Incorrect email or password. Check both and try again.";
  }
  if (msg.includes("email not confirmed")) {
    return "Your account email is not confirmed yet. Contact your teacher.";
  }
  return err?.message || "Sign-in failed. Check your credentials and try again.";
}

async function verifyActiveProfileAndRole(session) {
  const user = session?.user;
  if (!user) return {ok: false, reason: "Session expired."};
  const roleFromToken = user.app_metadata?.role || null;
  const profile = await fetchOwnProfile(user.id);
  if (!profile) {
    return {ok: false, reason: "Account profile is missing. Contact your teacher."};
  }
  const effectiveRole = profile.role || roleFromToken;
  if (effectiveRole !== "teacher" && effectiveRole !== "student") {
    return {ok: false, reason: "This account is not provisioned by a teacher. Contact your teacher."};
  }
  if (roleFromToken && profile.role !== roleFromToken) {
    return {ok: false, reason: "Account role mismatch. Contact your teacher."};
  }
  if (profile.active !== true) {
    return {ok: false, reason: "Your account is inactive. Contact your teacher."};
  }
  return {ok: true, role: effectiveRole};
}

function enterRecoveryUi() {
  if (recoveryMode) return;
  recoveryMode = true;
  const form = el("login-form");
  if (!form) return;
  form.innerHTML = `
    <div class="mb-3">
      <label class="form-label" for="new-pw">New password</label>
      <input id="new-pw" type="password" class="form-control" minlength="6" autocomplete="new-password" required>
      <div class="form-text">Minimum 6 characters.</div>
    </div>
    <div id="msg" class="text-danger small mb-2" role="alert" aria-live="polite"></div>
    <button type="submit" class="btn btn-mark w-100" id="save-new-pw">Update password &amp; continue</button>
  `;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const newPw = el("new-pw")?.value || "";
    if (newPw.length < 6) {
      setFeedback("Password must be at least 6 characters.");
      return;
    }
    const btn = el("save-new-pw");
    btn.disabled = true;
    btn.textContent = "Updating...";
    try {
      await updatePassword(newPw);
      recoveryMode = false;
      setFeedback("Password updated. Opening your dashboard...", true);
      const session = await getCurrentSession();
      if (session) {
        location.href = "dashboard.html";
      } else {
        location.reload();
      }
    } catch (err) {
      setFeedback(err?.message || "Could not update password.");
      btn.disabled = false;
      btn.textContent = "Update password & continue";
    }
  });
}

async function handleAuthenticatedSession(session) {
  if (!session?.user || authCheckInFlight || recoveryMode) return;
  authCheckInFlight = true;
  try {
    const check = await verifyActiveProfileAndRole(session);
    if (check.ok) {
      location.href = "dashboard.html";
      return;
    }
    await signOutAccount();
    setFeedback(check.reason);
  } catch (err) {
    await signOutAccount();
    setFeedback(mapSupabaseAuthError(err));
  } finally {
    authCheckInFlight = false;
  }
}

(async () => {
  try {
    if (location.hash.includes("type=recovery")) {
      enterRecoveryUi();
    }
    const initial = await getCurrentSession();
    if (initial && !recoveryMode) {
      await handleAuthenticatedSession(initial);
    }
    await subscribeAuthChanges((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        enterRecoveryUi();
        return;
      }
      if (event === "SIGNED_IN" && session && !recoveryMode) {
        handleAuthenticatedSession(session);
      }
    });
  } catch (err) {
    setFeedback(mapSupabaseAuthError(err));
  }
})();

el("login-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (signInInFlight || recoveryMode) return;
  setFeedback("");
  const identifier = el("em")?.value || "";
  const password = el("pw")?.value || "";
  const resolvedEmail = resolveLoginEmail(identifier);

  if (!resolvedEmail || !password) {
    setFeedback("Enter both email/username and password.");
    return;
  }
  if (!isLocalHost && !resolvedEmail.includes("@")) {
    setFeedback("Enter your full email address to sign in (e.g. name@example.com).");
    return;
  }

  signInInFlight = true;
  const btn = el("go");
  btn.disabled = true;
  btn.textContent = "Signing in...";

  try {
    const data = await signInWithEmail(resolvedEmail, password);
    if (data?.session) {
      await handleAuthenticatedSession(data.session);
    }
  } catch (err) {
    setFeedback(mapSupabaseAuthError(err));
    btn.disabled = false;
    btn.textContent = "Sign in";
  } finally {
    signInInFlight = false;
  }
});

el("reset")?.addEventListener("click", async () => {
  const resolvedEmail = resolveLoginEmail(el("em")?.value || "");
  if (!resolvedEmail || !resolvedEmail.includes("@")) {
    setFeedback("Enter your email first, then select Forgot password.");
    return;
  }
  try {
    await sendPasswordReset(resolvedEmail);
  } catch {
    // Intentionally suppress user-enumeration errors
  }
  setFeedback("If that email has an account, a reset link is on its way.", true);
});
document.documentElement.dataset.txLoginReady = "1";
