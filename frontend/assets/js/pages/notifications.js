import {esc} from "../fb.js";
import {getNotificationDiagnostics, requestPushPermission} from "../services/onesignalService.js";
import {
  fetchNotificationPreferences,
  fetchUserNotifications,
  markNotificationRead,
  saveNotificationPreferences
} from "../services/notificationService.js";
import {el, emptyState, fmtDateTime, toast} from "../ui.js";

export const notificationsPage = {
  async render({user}) {
    const [items, prefs, diag] = await Promise.all([
      fetchUserNotifications(user.id, 50),
      fetchNotificationPreferences(user.id),
      getNotificationDiagnostics()
    ]);

    const pushStatusLabel = !diag.configured
      ? "OneSignal App ID missing"
      : !diag.browserSupport
        ? "Browser unsupported"
        : diag.permission === "granted"
          ? diag.optedIn
            ? "Subscribed"
            : "Allowed"
          : diag.permission === "denied"
            ? "Blocked in browser"
            : "Not enabled";

    const listHtml = items.length
      ? items
          .map(
            (n) =>
              `<div class="p-3 border-bottom d-flex flex-wrap justify-content-between align-items-start gap-2" ${n.read ? "" : 'style="background:var(--accent-soft)"'}>` +
              `<div>` +
              `<strong>${esc(n.title)}</strong>` +
              `${!n.read ? ' <span class="pill warn ms-1">Unread</span>' : ""}` +
              `<div class="small mt-1">${esc(n.body)}</div>` +
              `<div class="small text-muted mt-1">${esc(fmtDateTime(n.createdAt))}</div>` +
              `</div>` +
              `<div class="d-flex gap-2">` +
              `${n.linkHash ? `<a class="btn btn-outline-dark btn-sm" href="${esc(n.linkHash)}">Open</a>` : ""}` +
              `${!n.read ? `<button type="button" class="btn btn-outline-secondary btn-sm btn-mark-read" data-id="${esc(n.id)}">Mark read</button>` : ""}` +
              `</div>` +
              `</div>`
          )
          .join("")
      : emptyState("No notifications yet.");

    const prefRow = (key, label) => `
      <label class="form-check small me-3 mb-2">
        <input type="checkbox" class="form-check-input np-check" data-key="${key}" ${prefs[key] !== false ? "checked" : ""}>
        <span class="form-check-label">${esc(label)}</span>
      </label>`;

    return `
      <div class="tx-toolbar justify-content-between">
        <div class="d-flex flex-wrap align-items-center gap-2">
          <button type="button" class="btn btn-outline-dark btn-sm" id="btn-enable-push">Enable browser push (OneSignal)</button>
          <span class="pill ${diag.permission === "granted" ? "ok" : "warn"}">${esc(pushStatusLabel)}</span>
          ${diag.subscriptionId ? `<code class="small text-muted">ID: ${esc(diag.subscriptionId.slice(0, 12))}...</code>` : ""}
        </div>
        <button type="button" class="btn btn-mark btn-sm" id="btn-mark-all">Mark all read</button>
      </div>

      <div class="panel mb-3">
        <div class="d-flex flex-wrap justify-content-between align-items-center mb-2 gap-2">
          <h2 class="h6 m-0">Notification preferences</h2>
          <button type="button" class="btn btn-outline-dark btn-sm" id="btn-save-prefs">Save preferences</button>
        </div>
        <div class="d-flex flex-wrap">
          ${prefRow("push_enabled", "Push notifications")}
          ${prefRow("attendance_alerts", "Attendance")}
          ${prefRow("fee_reminders", "Fee reminders")}
          ${prefRow("assignment_updates", "Assignments")}
          ${prefRow("quiz_updates", "Quizzes & exams")}
          ${prefRow("announcements", "Announcements")}
          ${prefRow("chat_messages", "Chat messages")}
          ${prefRow("timetable_changes", "Timetable & live classes")}
        </div>
      </div>

      <div class="tbl">${listHtml}</div>
    `;
  },

  wire({user}, navigate) {
    el("btn-enable-push")?.addEventListener("click", async () => {
      const res = await requestPushPermission(user.id);
      toast(res.ok ? "OneSignal push notifications enabled." : res.reason, res.ok ? "ok" : "info");
      if (res.ok) await navigate();
    });

    el("btn-save-prefs")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const payload = {};
        document.querySelectorAll(".np-check").forEach((box) => {
          payload[box.dataset.key] = box.checked;
        });
        await saveNotificationPreferences(payload);
        toast("Notification preferences saved.", "ok");
      } catch (err) {
        toast(err?.message || "Could not save preferences.", "bad");
      } finally {
        btn.disabled = false;
      }
    });

    el("btn-mark-all")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      await markNotificationRead("");
      toast("All notifications marked as read.", "ok");
      await navigate();
    });

    document.querySelectorAll(".btn-mark-read").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        await markNotificationRead(btn.dataset.id);
        await navigate();
      });
    });
  }
};
