import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc,
  getFirestore,
  connectFirestoreEmulator,
  serverTimestamp,
  setDoc,
  arrayUnion
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getFunctions, connectFunctionsEmulator, httpsCallable } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js";
import { getStorage, connectStorageEmulator } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
export const fns = getFunctions(app, "asia-south1");
export const storage = getStorage(app);

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
export const isLocalEmulator = LOCAL_HOSTS.has(location.hostname);
export const AUTH_EMULATOR_URL = "http://127.0.0.1:9099";

if (isLocalEmulator) {
  connectAuthEmulator(auth, AUTH_EMULATOR_URL, { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectFunctionsEmulator(fns, "127.0.0.1", 5001);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
}

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

export async function callFn(name, data = {}) {
  const fn = httpsCallable(fns, name);
  const res = await fn(data);
  return res.data;
}

export async function enablePushNotifications(uid) {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    return { ok: false, reason: "Browser push notifications are not supported on this device." };
  }
  if (!firebaseConfig.messagingSenderId || !firebaseConfig.vapidKey) {
    return {
      ok: false,
      reason: "Push notifications require Firebase messagingSenderId and vapidKey in firebase-config.js."
    };
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    return { ok: false, reason: "Notification permission was not granted." };
  }
  try {
    const reg = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
    const { getMessaging, getToken } = await import(
      "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js"
    );
    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey: firebaseConfig.vapidKey,
      serviceWorkerRegistration: reg
    });
    if (!token) {
      return { ok: false, reason: "Could not obtain an FCM device token." };
    }
    await setDoc(
      doc(db, "user_devices", uid),
      { fcmTokens: arrayUnion(token), updatedAt: serverTimestamp() },
      { merge: true }
    );
    return { ok: true, token };
  } catch (err) {
    return { ok: false, reason: err?.message || "Push registration unavailable." };
  }
}
