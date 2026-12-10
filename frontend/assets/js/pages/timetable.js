import { deleteDoc, doc, orderBy, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { callFn, db, esc } from "../fb.js";
import {
  confirmAction,
  el,
  emptyState,
  fetchRows,
  field,
  openModal,
  pageGuide,
  renderTable,
  selectField,
  toast
} from "../ui.js";

const DAYS = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" }
];

const DAY_MAP = Object.fromEntries(DAYS.map((d) => [d.value, d.label]));

const uiState = {
  classFilter: "all"
};

export const timetablePage = {
  async render({ role, profile }) {
    const isTeacher = role === "teacher";
    const classId = isTeacher
      ? uiState.classFilter === "all"
        ? null
        : Number(uiState.classFilter)
      : Number(profile.classId);

    if (!isTeacher && (!Number.isInteger(classId) || classId < 1 || classId > 10)) {
      return `${pageGuide("Weekly Timetable", "See your daily class timings and subjects.")}${emptyState("Your class is not assigned yet. Ask your teacher to assign your class.")}`;
    }

    const slots = classId
      ? await fetchRows("timetable", where("classId", "==", classId), orderBy("dayOfWeek"), orderBy("startTime"))
      : await fetchRows("timetable", orderBy("dayOfWeek"), orderBy("startTime"));

    const rowsHtml = slots
      .map(
        (s) =>
          `<tr>` +
          `<td><strong>${esc(DAY_MAP[s.dayOfWeek] || s.dayOfWeek)}</strong></td>` +
          `<td>${esc(s.startTime)} – ${esc(s.endTime)}</td>` +
          `${isTeacher ? `<td>Class ${esc(s.classId)}</td>` : ""}` +
          `<td>${esc(s.subjectName)}</td>` +
          `<td>${esc(s.teacherName || "—")}</td>` +
          `<td>${esc(s.room || "—")}</td>` +
          `${
            isTeacher
              ? `<td class="text-nowrap">` +
                `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-edit-slot" data-id="${esc(s.id)}">Edit</button>` +
                `<button type="button" class="btn btn-outline-danger btn-sm btn-del-slot" data-id="${esc(s.id)}" data-name="${esc(s.subjectName)}">Delete</button>` +
                `</td>`
              : ""
          }` +
          `</tr>`
      )
      .join("");

    const classOpts = [
      `<option value="all"${uiState.classFilter === "all" ? " selected" : ""}>All classes</option>`,
      ...Array.from({ length: 10 }, (_, i) => i + 1).map(
        (c) =>
          `<option value="${c}"${String(uiState.classFilter) === String(c) ? " selected" : ""}>Class ${c}</option>`
      )
    ].join("");

    const toolbar = isTeacher
      ? `<div class="tx-toolbar">` +
        `<select id="tt-class" class="form-select" style="max-width:180px" aria-label="Filter timetable by class">${classOpts}</select>` +
        `<button type="button" class="btn btn-mark" id="add-slot">Add timetable slot</button>` +
        `</div>`
      : pageGuide("Weekly Timetable", `Class schedule and timings for Class ${classId}.`);

    const headers = isTeacher
      ? ["Day", "Time", "Class", "Subject", "Teacher", "Room", "Actions"]
      : ["Day", "Time", "Subject", "Teacher", "Room"];

    return `${toolbar}${renderTable(headers, rowsHtml, "No timetable slots scheduled yet.")}`;
  },

  wire({ role, user, profile }, navigate) {
    if (role !== "teacher") return;

    const openSlotModal = async (existing = null) => {
      const subjects = await fetchRows("subjects", orderBy("classId"), orderBy("name"));
      const classOptions = Array.from({ length: 10 }, (_, i) => ({
        value: i + 1,
        label: `Class ${i + 1}`
      }));

      const subjectHint = subjects.length
        ? `<div class="form-text mb-3">Existing subjects: ${esc(subjects.map((s) => `${s.name} (C${s.classId})`).join(", "))}</div>`
        : "";

      openModal({
        title: existing ? "Edit timetable slot" : "Add timetable slot",
        submitLabel: "Save slot",
        successMessage: "Timetable saved.",
        html:
          selectField("classId", "Class (1-10)", classOptions, existing ? existing.classId : 5) +
          selectField("dayOfWeek", "Day", DAYS, existing ? existing.dayOfWeek : 1) +
          field("subjectName", "Subject", "text", 'maxlength="60" placeholder="Mathematics"', existing?.subjectName || "") +
          subjectHint +
          `<div class="row g-2">` +
          `<div class="col-6">${field("startTime", "Start time", "time", "", existing?.startTime || "16:00")}</div>` +
          `<div class="col-6">${field("endTime", "End time", "time", "", existing?.endTime || "17:00")}</div>` +
          `</div>` +
          field("teacherName", "Teacher name", "text", 'maxlength="80"', existing?.teacherName || profile.name || "Teacher") +
          field("room", "Room / Hall (optional)", "text", 'maxlength="40" placeholder="Room 2"', existing?.room || "", false),
        onSubmit: async (data) => {
          await callFn("saveTimetableSlot", {
            ...(existing ? { slotId: existing.id } : {}),
            classId: Number(data.classId),
            dayOfWeek: Number(data.dayOfWeek),
            subjectName: data.subjectName,
            startTime: data.startTime,
            endTime: data.endTime,
            teacherUid: user.uid,
            teacherName: data.teacherName,
            room: data.room
          });
        }
      });
    };

    el("tt-class")?.addEventListener("change", async (e) => {
      uiState.classFilter = e.target.value;
      await navigate();
    });

    el("add-slot")?.addEventListener("click", () => openSlotModal(null));

    document.querySelectorAll(".btn-edit-slot").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const all = await fetchRows("timetable", orderBy("dayOfWeek"), orderBy("startTime"));
        const found = all.find((x) => x.id === btn.dataset.id);
        if (found) await openSlotModal(found);
      });
    });

    document.querySelectorAll(".btn-del-slot").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await confirmAction({
          title: "Delete timetable slot",
          message: `Remove "${btn.dataset.name}" from the timetable?`,
          confirmLabel: "Delete slot",
          danger: true
        });
        if (!ok) return;
        await deleteDoc(doc(db, "timetable", btn.dataset.id));
        toast("Timetable slot deleted.", "ok");
        await navigate();
      });
    });
  }
};
