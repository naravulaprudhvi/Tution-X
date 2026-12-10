import {callFn, esc, getSupabase} from "../fb.js";
import {
  confirmAction,
  el,
  emptyState,
  fetchRows,
  field,
  fmtDateTime,
  openModal,
  selectField,
  textareaField,
  toast,
  toMs
} from "../ui.js";

export const noticesPage = {
  async render({role, profile}) {
    const isTeacher = role === "teacher";

    if (!isTeacher) {
      const cId = Number(profile.classId);
      const hasClass = Number.isInteger(cId) && cId >= 1 && cId <= 10;
      const notices = hasClass
        ? await fetchRows("announcements", (q) => q.in("target_class_id", ["all", String(cId)]).limit(30))
        : await fetchRows("announcements", (q) => q.eq("target_class_id", "all").limit(30));
      notices.sort((a, b) => (toMs(b.createdAt) || 0) - (toMs(a.createdAt) || 0));

      const noticeRows = notices.length
        ? notices
            .map(
              (n) =>
                `<div class="p-3 border-bottom">` +
                `<strong>${esc(n.title)}</strong>` +
                `<div class="mt-1">${esc(n.body)}</div>` +
                `<div class="small text-muted mt-1">${esc(n.createdByName || "Teacher")} · ${esc(fmtDateTime(n.createdAt))}</div>` +
                `</div>`
            )
            .join("")
        : emptyState("No teacher announcements posted yet.");

      return `<div class="mb-3"><a class="btn btn-outline-secondary btn-sm" href="#home">Back to Home</a></div><div class="tbl">${noticeRows}</div>`;
    }

    const notices = await fetchRows("announcements", (q) => q.order("created_at", {ascending: false}).limit(40));
    const listHtml = notices.length
      ? notices
          .map(
            (n) =>
              `<div class="p-3 border-bottom d-flex justify-content-between align-items-start gap-3">` +
              `<div>` +
              `<strong>${esc(n.title)}</strong> ` +
              `<span class="pill ${n.targetClassId === "all" || !n.targetClassId ? "ok" : "warn"} ms-1">${n.targetClassId === "all" || !n.targetClassId ? "All classes" : "Class " + esc(n.targetClassId)}</span>` +
              `<div class="mt-1">${esc(n.body)}</div>` +
              `<div class="small text-muted mt-1">${esc(n.createdByName || "Teacher")} · ${esc(fmtDateTime(n.createdAt))}</div>` +
              `</div>` +
              `<button type="button" class="btn btn-outline-danger btn-sm btn-del-notice" data-id="${esc(n.id)}" data-title="${esc(n.title)}">Delete</button>` +
              `</div>`
          )
          .join("")
      : emptyState("No announcements posted yet.");

    return `<div class="mb-3"><button type="button" class="btn btn-mark" id="add-notice">New announcement</button></div><div class="tbl">${listHtml}</div>`;
  },

  wire({role}, navigate) {
    if (role !== "teacher") return;

    const targetOpts = [
      {value: "all", label: "Everyone (Classes 1-10)"},
      ...Array.from({length: 10}, (_, i) => ({value: i + 1, label: `Class ${i + 1} only`}))
    ];

    el("add-notice")?.addEventListener("click", () => {
      openModal({
        title: "New announcement",
        submitLabel: "Publish announcement",
        successMessage: "Announcement published and notifications sent.",
        html:
          selectField("targetClassId", "Audience", targetOpts, "all") +
          field("title", "Title", "text", 'maxlength="140"') +
          textareaField("body", "Message", "", 'maxlength="2000"'),
        onSubmit: async (data) => {
          await callFn("createAnnouncement", {
            targetClassId: data.targetClassId,
            title: data.title,
            body: data.body
          });
        }
      });
    });

    document.querySelectorAll(".btn-del-notice").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await confirmAction({
          title: "Delete announcement",
          message: `Delete "${btn.dataset.title}"?`,
          confirmLabel: "Delete",
          danger: true
        });
        if (!ok) return;
        const supabase = await getSupabase();
        const {error} = await supabase.from("announcements").delete().eq("id", btn.dataset.id);
        if (error) {
          toast(error.message || "Could not delete announcement.", "bad");
          return;
        }
        toast("Announcement deleted.", "ok");
        await navigate();
      });
    });
  }
};
