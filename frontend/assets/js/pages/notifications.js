import { limit, orderBy } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { callFn, enablePushNotifications, esc } from "../fb.js";
import { el, emptyState, fetchRows, fmtDateTime, toast } from "../ui.js";

export const notificationsPage = {
  async render({ user }) {
    const items = await fetchRows("notifications", user.uid, "items", orderBy("createdAt", "desc"), limit(50));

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

    return `
      <div class="tx-toolbar">
        <button type="button" class="btn btn-outline-dark btn-sm" id="btn-enable-push">Enable browser push (FCM)</button>
        <button type="button" class="btn btn-mark btn-sm" id="btn-mark-all">Mark all read</button>
      </div>
      <div class="tbl">${listHtml}</div>
    `;
  },

  wire({ user }, navigate) {
    el("btn-enable-push")?.addEventListener("click", async () => {
      const res = await enablePushNotifications(user.uid);
      toast(res.ok ? "Push notifications enabled." : res.reason, res.ok ? "ok" : "info");
    });

    el("btn-mark-all")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      await callFn("markNotificationsRead", {});
      toast("All notifications marked as read.", "ok");
      await navigate();
    });

    document.querySelectorAll(".btn-mark-read").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        await callFn("markNotificationsRead", { notifId: btn.dataset.id });
        await navigate();
      });
    });
  }
};
