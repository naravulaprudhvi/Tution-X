import {loadPublicConfig} from "./supabaseConfig.js";
import {apiCall} from "./supabaseClient.js";

let initPromise = null;
let initializedAppId = "";

function withOneSignal(fn) {
  return new Promise((resolve, reject) => {
    window.OneSignalDeferred = window.OneSignalDeferred || [];
    window.OneSignalDeferred.push(async (OneSignal) => {
      try {
        resolve(await fn(OneSignal));
      } catch (err) {
        reject(err);
      }
    });
  });
}

export async function initOneSignal() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const cfg = await loadPublicConfig();
    if (!cfg.onesignalAppId) {
      return {ok: false, reason: "OneSignal App ID is not configured yet."};
    }
    if (!window.OneSignalDeferred && !window.OneSignal) {
      return {ok: false, reason: "OneSignal Web SDK script is not loaded on this page."};
    }
    await withOneSignal(async (OneSignal) => {
      if (initializedAppId === cfg.onesignalAppId) return;
      await OneSignal.init({
        appId: cfg.onesignalAppId,
        allowLocalhostAsSecureOrigin: true,
        serviceWorkerPath: "/OneSignalSDKWorker.js",
        serviceWorkerParam: {scope: "/"}
      });
      OneSignal.Notifications.addEventListener("click", (event) => {
        const linkHash = event?.result?.data?.linkHash || event?.notification?.additionalData?.linkHash;
        if (linkHash && location.pathname.endsWith("dashboard.html")) {
          location.hash = linkHash;
        }
      });
      initializedAppId = cfg.onesignalAppId;
    });
    return {ok: true};
  })();
  return initPromise;
}

export async function loginOneSignal(supabaseUid) {
  if (!supabaseUid) return {ok: false, reason: "Missing user ID."};
  const initRes = await initOneSignal().catch((e) => ({ok: false, reason: e?.message}));
  if (!initRes?.ok) return initRes;
  await withOneSignal(async (OneSignal) => {
    await OneSignal.login(String(supabaseUid));
  });
  return {ok: true};
}

export async function logoutOneSignal() {
  if (!initializedAppId) return;
  await withOneSignal(async (OneSignal) => {
    await OneSignal.logout();
  });
}

export async function requestPushPermission(supabaseUid) {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    return {ok: false, reason: "Browser push notifications are not supported on this device."};
  }
  const initRes = await initOneSignal().catch((e) => ({ok: false, reason: e?.message}));
  if (!initRes?.ok) {
    return {ok: false, reason: initRes?.reason || "OneSignal is not configured."};
  }

  let subId = "";
  let granted = false;
  await withOneSignal(async (OneSignal) => {
    if (supabaseUid) {
      await OneSignal.login(String(supabaseUid));
    }
    await OneSignal.Notifications.requestPermission();
    granted = Notification.permission === "granted" || Boolean(OneSignal.Notifications.permission);
    subId = OneSignal.User?.PushSubscription?.id || "";
  });

  if (!granted) {
    return {ok: false, reason: "Notification permission was denied in browser settings."};
  }

  await apiCall("updateNotificationPreferences", {
    push_enabled: true,
    ...(subId ? {onesignal_subscription_id: subId} : {})
  }).catch(() => {});

  return {ok: true, subscriptionId: subId};
}

export async function getNotificationDiagnostics() {
  const cfg = await loadPublicConfig();
  const browserSupport = "Notification" in window && "serviceWorker" in navigator;
  const permission = browserSupport ? Notification.permission : "unsupported";
  let subscriptionId = "";
  let externalId = "";
  let optedIn = false;

  if (initializedAppId) {
    await withOneSignal(async (OneSignal) => {
      subscriptionId = OneSignal.User?.PushSubscription?.id || "";
      optedIn = Boolean(OneSignal.User?.PushSubscription?.optedIn);
      externalId = OneSignal.User?.onesignalId || "";
    }).catch(() => {});
  }

  return {
    configured: Boolean(cfg.onesignalAppId),
    browserSupport,
    permission,
    optedIn,
    subscriptionId,
    externalId
  };
}
