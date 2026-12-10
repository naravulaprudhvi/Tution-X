import { AUTH_EMULATOR_URL, auth, db, isLocalEmulator } from "../fb.js";
import {
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const el = (id) => document.getElementById(id);

let authCheckInFlight = false;
let signInInFlight = false;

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
  if (isLocalEmulator && /^[a-z0-9._-]+$/i.test(trimmed)) {
    return `${trimmed.toLowerCase()}@tutionx.test`;
  }
  return trimmed;
}

async function isAuthEmulatorReachable() {
  if (!isLocalEmulator) return true;
  try {
    const res = await fetch(`${AUTH_EMULATOR_URL}/`, { method: "GET" });
    return res.ok;
  } catch {
    return false;
  }
}

async function mapSignInError(err) {
  const code = err?.code || "unknown";
  console.warn("[TutionX Auth] Sign-in failed", { code, isLocalEmulator });
  if (code.startsWith("auth/api-key-not-valid") || code === "auth/invalid-api-key") {
    return "Firebase web configuration is invalid for this environment. Update frontend/assets/js/firebase-config.js with your production Firebase config.";
  }
  if (code === "auth/unauthorized-domain") {
    return "This domain is not authorized in Firebase Authentication. Add it under Authentication > Settings > Authorized domains.";
  }
  if (code === "auth/operation-not-allowed") {
    return "Email/Password sign-in is not enabled in Firebase Authentication.";
  }
  if (code === "auth/network-request-failed") {
    if (isLocalEmulator && !(await isAuthEmulatorReachable())) {
      return "Cannot reach the local Firebase Auth Emulator (127.0.0.1:9099). Start local services with \"npm run dev\" and try again.";
    }
    return "Network error. Check your connection and try again.";
  }
  if (code === "auth/too-many-requests") {
    return "Too many failed attempts. Wait a few minutes and try again.";
  }
  if (code === "auth/user-disabled") {
    return "Your account has been disabled. Contact your teacher.";
  }
  if (code === "auth/invalid-email") {
    return isLocalEmulator
      ? "Enter a valid email address or student username."
      : "Enter your full email address (e.g. name@example.com).";
  }
  if (code === "auth/user-not-found") {
    return "No account found for this email or username. Contact your teacher.";
  }
  if (code === "auth/wrong-password" || code === "auth/invalid-credential") {
    return "Incorrect email or password. Check both and try again.";
  }
  return "Sign-in failed. Check your credentials and try again.";
}

async function verifyActiveProfileAndRole(user) {
  const tokenResult = await user.getIdTokenResult(true);
  const role = tokenResult?.claims?.role;
  if (role !== "teacher" && role !== "student") {
    return { ok: false, reason: "This account is not provisioned by a teacher. Contact your teacher." };
  }
  const snap = await getDoc(doc(db, "users", user.uid));
  console.info("[TutionX Auth] Role/profile check", {
    uid: user.uid,
    claimRole: role || null,
    profileFound: snap.exists(),
    profileRole: snap.exists() ? snap.data().role : null,
    active: snap.exists() ? snap.data().active === true : false
  });
  if (!snap.exists()) {
    return { ok: false, reason: "Account profile is missing. Contact your teacher." };
  }
  const profile = snap.data();
  if (profile.role !== role || profile.active !== true) {
    return { ok: false, reason: "Your account is inactive. Contact your teacher." };
  }
  return { ok: true, role };
}

onAuthStateChanged(auth, async (user) => {
  if (!user || authCheckInFlight) return;
  authCheckInFlight = true;
  try {
    const check = await verifyActiveProfileAndRole(user);
    if (check.ok) {
      console.info("[TutionX Auth] Navigating to dashboard.html", { role: check.role });
      location.href = "dashboard.html";
      return;
    }
    await signOut(auth).catch(() => {});
    setFeedback(check.reason);
  } catch (err) {
    const code = err?.code || "";
    await signOut(auth).catch(() => {});
    if (isLocalEmulator && (code === "unavailable" || !navigator.onLine)) {
      setFeedback("Cannot verify your profile because local Firestore Emulator (127.0.0.1:8080) is unreachable. Ensure \"npm run dev\" is running.");
    } else if (code === "unavailable" || !navigator.onLine) {
      setFeedback("Network error while verifying your profile. Check your connection and try again.");
    } else {
      setFeedback("Could not verify account access. Sign in again or contact your teacher.");
    }
  } finally {
    authCheckInFlight = false;
  }
});

el("login-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (signInInFlight) return;
  setFeedback("");
  const identifier = el("em").value;
  const password = el("pw").value;
  const resolvedEmail = resolveLoginEmail(identifier);

  if (!resolvedEmail || !password) {
    setFeedback("Enter both email/username and password.");
    return;
  }
  if (!isLocalEmulator && !resolvedEmail.includes("@")) {
    setFeedback("Enter your full email address to sign in (e.g. name@example.com).");
    return;
  }

  signInInFlight = true;
  const btn = el("go");
  btn.disabled = true;
  btn.textContent = "Signing in...";
  console.info("[TutionX Auth] Sign-in start", { isLocalEmulator, hasAtSymbol: resolvedEmail.includes("@") });

  try {
    const cred = await signInWithEmailAndPassword(auth, resolvedEmail, password);
    console.info("[TutionX Auth] Firebase Auth succeeded", { uid: cred.user?.uid });
  } catch (err) {
    setFeedback(await mapSignInError(err));
    btn.disabled = false;
    btn.textContent = "Sign in";
  } finally {
    signInInFlight = false;
  }
});

el("reset")?.addEventListener("click", async () => {
  const resolvedEmail = resolveLoginEmail(el("em").value);
  if (!resolvedEmail || !resolvedEmail.includes("@")) {
    setFeedback("Enter your email first, then select Forgot password.");
    return;
  }
  try {
    await sendPasswordResetEmail(auth, resolvedEmail);
  } catch {
    // Intentionally suppress user-enumeration errors
  }
  setFeedback("If that email has an account, a reset link is on its way.", true);
});
