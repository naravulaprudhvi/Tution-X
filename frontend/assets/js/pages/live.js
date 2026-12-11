import {loadSessions, sessionState} from "../services/classSessions.js";
import {callFn, esc} from "../fb.js";
import {
  confirmAction,
  el,
  emptyState,
  field,
  fmtDateTime,
  openModal,
  pageGuide,
  renderTable,
  selectField,
  toast
} from "../ui.js";

export const hostInstructions = "Open Jitsi and sign in as moderator to admit students.";

const uiState = {
  classFilter: "all"
};

export const livePage = {
  async render({ role, profile }) {
    const isTeacher = role === "teacher";
    const cFilter = isTeacher
      ? uiState.classFilter === "all"
        ? null
        : Number(uiState.classFilter)
      : Number(profile.classId);

    if (!isTeacher && (!Number.isInteger(cFilter) || cFilter < 1 || cFilter > 10)) {
      return `${pageGuide("Live Classes", "Join scheduled online classes shared by your teacher.")}${emptyState("Your class is not assigned yet. Ask your teacher to assign your class.")}`;
    }

    const classes = await loadSessions(cFilter, {limit: 40, history: true});
    const rowsHtml = classes.map((l) => {
        const {url, live, expired, joinWindow, label} = sessionState(l);
        const badge = `<span class="pill ${live ? "ok" : expired ? "bad" : "warn"}">${label}</span>`;
        const actions = isTeacher
          ? `<td class="text-nowrap">` +
            (l.status !== "ended"
              ? `${l.status !== "live" ? `<button type="button" class="btn btn-mark btn-sm me-1 btn-live-status" data-id="${esc(l.id)}" data-status="live">Start class</button>` : ""}` +
                (url ? `<a class="btn btn-outline-dark btn-sm me-1" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open Jitsi</a>` : "Meeting link unavailable ") +
                `<button type="button" class="btn btn-outline-danger btn-sm btn-live-end" data-id="${esc(l.id)}" data-title="${esc(l.title)}">End</button>`
              : `<span class="small text-muted">Completed</span>`) +
            `</td>`
          : `<td>${
              joinWindow && url
                ? `<a class="btn btn-mark btn-sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${live ? "Join class" : "Enter waiting room"}</a>`
                : `<span class="small text-muted">${expired ? "Session ended" : joinWindow ? "Meeting link unavailable" : "Not started yet"}</span>`
            }</td>`;

        return (
          `<tr>` +
          `<td><strong>${esc(l.title)}</strong><div class="small text-muted">${esc(l.subjectName || "General")} · ${esc(l.teacherName || "Teacher")}</div></td>` +
          `${isTeacher ? `<td>Class ${esc(l.classId)}</td>` : ""}` +
          `<td>${esc(fmtDateTime(l.scheduledAt))}</td>` +
          `<td>${esc(l.durationMinutes || 45)} min</td>` +
          `<td>${badge}</td>` +
          `${actions}` +
          `</tr>`
        );
      })
      .join("");

    const classOpts = [
      `<option value="all"${uiState.classFilter === "all" ? " selected" : ""}>All classes</option>`,
      ...Array.from({ length: 10 }, (_, i) => i + 1).map(
        (c) => `<option value="${c}"${String(uiState.classFilter) === String(c) ? " selected" : ""}>Class ${c}</option>`
      )
    ].join("");

    const toolbar = isTeacher
      ? `<div class="tx-toolbar">` +
        `<select id="live-class" class="form-select" style="max-width:170px" aria-label="Filter by class">${classOpts}</select>` +
        `<button type="button" class="btn btn-mark" id="add-live">Schedule live class</button>` +
        `</div>`
      : pageGuide("Live Classes", "Join your online class when it is Live now. You do not need to enter any meeting code.");

    const headers = isTeacher
      ? ["Session", "Class", "Scheduled", "Duration", "Status", "Actions"]
      : ["Session", "Scheduled", "Duration", "Status", "Join"];

    return (
      toolbar +
      renderTable(headers, rowsHtml, "No live classes scheduled.") +
      (isTeacher ? `<p class="small text-muted mt-2">${hostInstructions}</p>` : "")
    );
  },

  wire({ role }, navigate) {
    if (role !== "teacher") {
      const timer = setTimeout(navigate, 15000);
      return () => clearTimeout(timer);
    }

    const classOptions = Array.from({ length: 10 }, (_, i) => ({
      value: i + 1,
      label: `Class ${i + 1}`
    }));

    el("live-class")?.addEventListener("change", async (e) => {
      uiState.classFilter = e.target.value;
      await navigate();
    });

    el("add-live")?.addEventListener("click", () => {
      openModal({
        title: "Schedule live class",
        submitLabel: "Create live class",
        successMessage: "Live class scheduled and students notified.",
        html:
          selectField("classId", "Class (1-10)", classOptions, 5) +
          field("subjectName", "Subject", "text", 'maxlength="60" placeholder="Mathematics"') +
          field("title", "Topic / Title", "text", 'maxlength="120" placeholder="Linear Equations Doubt Session"') +
          field("scheduledAt", "Date & time", "datetime-local") +
          field("durationMinutes", "Duration (minutes)", "number", 'min="10" max="180"', "45"),
        onSubmit: async (data) => {
          await callFn("createLiveClass", {
            classId: Number(data.classId),
            subjectName: data.subjectName,
            title: data.title,
            scheduledAt: new Date(data.scheduledAt).toISOString(),
            durationMinutes: Number(data.durationMinutes)
          });
        }
      });
    });

    livePage.wireSessionActions(document, navigate);
  },

  wireSessionActions(root, navigate) {
    root.querySelectorAll(".btn-live-status").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await callFn("updateLiveClassStatus", {
            liveClassId: btn.dataset.id,
            status: btn.dataset.status
          });
          toast(`Class marked live. ${hostInstructions}`, "ok");
          await navigate();
        } catch (err) {
          toast(err?.message || "Could not start class.", "bad");
          btn.disabled = false;
        }
      });
    });

    root.querySelectorAll(".btn-live-end").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await confirmAction({
          title: "End live class",
          message: `Mark "${btn.dataset.title}" as ended? Students will no longer see the join button.`,
          confirmLabel: "End session",
          danger: true
        });
        if (!ok) return;
        btn.disabled = true;
        try {
          await callFn("updateLiveClassStatus", {
            liveClassId: btn.dataset.id,
            status: "ended"
          });
          toast("Live class ended.", "ok");
          await navigate();
        } catch (err) {
          toast(err?.message || "Could not end class.", "bad");
          btn.disabled = false;
        }
      });
    });
  }
};
