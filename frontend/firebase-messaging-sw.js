// Firebase Cloud Messaging background notification handler.
// Configure firebaseConfig in assets/js/firebase-config.js and VAPID key to enable in production.
self.addEventListener("push", (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { notification: { title: "Tution X", body: event.data.text() } };
  }
  const title = payload.notification?.title || "Tution X";
  const body = payload.notification?.body || "You have a new update.";
  const linkHash = payload.data?.linkHash || "#notifications";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      data: { url: `/dashboard.html${linkHash}` }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/dashboard.html";
  event.waitUntil(self.clients.openWindow(targetUrl));
});
