import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  orderBy,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  getDownloadURL,
  ref,
  uploadBytes
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";
import { callFn, db, esc, storage } from "../fb.js";
import {
  confirmAction,
  el,
  emptyState,
  fetchRows,
  field,
  fmtDateTime,
  openModal,
  pageGuide,
  renderTable,
  selectField,
  textareaField,
  toast,
  toLocalInputValue,
  toMs
} from "../ui.js";

const MAX_STUDENT_BYTES = 5 * 1024 * 1024;
const ALLOWED_STUDENT_MIMES = new Set(["application/pdf", "image/jpeg", "image/png"]);

const uiState = {
  classFilter: "all",
  inspectAssignment: null,
  drafts: new Map()
};

export const assignmentsPage = {
  async render({ role, user, profile }) {
    const isTeacher = role === "teacher";

    if (isTeacher && uiState.inspectAssignment) {
      const assign = uiState.inspectAssignment;
      const subs = await fetchRows(
        "assignment_submissions",
        where("assignmentId", "==", assign.id),
        orderBy("submittedAt", "desc")
      );

      const rowsHtml = subs
        .map(
          (s) =>
            `<tr>` +
            `<td><strong>${esc(s.studentName || s.studentUid)}</strong></td>` +
            `<td>${esc(fmtDateTime(s.submittedAt))} ${s.isLate ? '<span class="pill warn">Late</span>' : '<span class="pill ok">On time</span>'}</td>` +
            `<td>${s.textAnswer ? `<div class="small">${esc(s.textAnswer)}</div>` : ""}${s.fileUrl ? `<a class="small" href="${esc(s.fileUrl)}" target="_blank" rel="noopener">${esc(s.fileName || "Download attachment")}</a>` : (!s.textAnswer ? "—" : "")}</td>` +
            `<td>${s.status === "graded" ? `<strong>${esc(s.marks)} / ${esc(assign.maxMarks || 100)}</strong><div class="small text-muted">${esc(s.feedback || "")}</div>` : '<span class="pill warn">Pending</span>'}</td>` +
            `<td><button type="button" class="btn btn-mark btn-sm btn-grade-sub" data-id="${esc(s.id)}" data-name="${esc(s.studentName)}" data-marks="${esc(s.marks ?? "")}" data-feedback="${esc(s.feedback || "")}" data-max="${esc(assign.maxMarks || 100)}">${s.status === "graded" ? "Edit grade" : "Grade"}</button></td>` +
            `</tr>`
        )
        .join("");

      return `
        <div class="mb-3">
          <button type="button" class="btn btn-outline-dark btn-sm" id="back-assign">← Back to assignments</button>
        </div>
        <div class="panel mb-3">
          <h2 class="h5 mb-1">${esc(assign.title)} (Class ${esc(assign.classId)} · ${esc(assign.subjectName || "General")})</h2>
          <div class="small text-muted">Deadline: ${esc(fmtDateTime(assign.deadline))} · Max marks: ${esc(assign.maxMarks || 100)}</div>
        </div>
        ${renderTable(["Student", "Submitted", "Work", "Evaluation", "Action"], rowsHtml, "No submissions received yet.")}
      `;
    }

    const cFilter = isTeacher
      ? uiState.classFilter === "all"
        ? null
        : Number(uiState.classFilter)
      : Number(profile.classId);

    if (!isTeacher && (!Number.isInteger(cFilter) || cFilter < 1 || cFilter > 10)) {
      return `${pageGuide("My Homework", "Here you can see work given by your teacher.")}${emptyState("Your class is not assigned yet. Ask your teacher to assign your class.")}`;
    }

    const assignments = cFilter
      ? await fetchRows("assignments", where("classId", "==", cFilter), orderBy("deadline", "asc"), limit(50))
      : await fetchRows("assignments", orderBy("deadline", "asc"), limit(50));

    let mySubMap = new Map();
    if (!isTeacher) {
      const subs = await fetchRows("assignment_submissions", where("studentUid", "==", user.uid));
      mySubMap = new Map(subs.map((s) => [s.assignmentId, s]));
    }

    const nowMs = Date.now();
    if (!isTeacher) {
      // Show pending work first, then submitted waiting review, then reviewed/closed
      const studentSorted = [...assignments].sort((a, b) => {
        const rank = (item) => {
          const sub = mySubMap.get(item.id);
          if (sub) return sub.status === "graded" ? 3 : 2;
          const dMs = toMs(item.deadline);
          const overdue = dMs !== null && nowMs > dMs;
          if (!overdue || item.allowLateSubmission) return 0;
          return 4;
        };
        return rank(a) - rank(b);
      });

      const cardsHtml = studentSorted.length
        ? studentSorted
            .map((a) => {
              const deadlineMs = toMs(a.deadline);
              const pastDue = deadlineMs !== null && nowMs > deadlineMs;
              const sub = mySubMap.get(a.id);
              const canSubmit = !sub && (!pastDue || a.allowLateSubmission);

              let statusPill = `<span class="pill warn">Pending — needs your answer</span>`;
              if (sub) {
                statusPill =
                  sub.status === "graded"
                    ? `<span class="pill ok">Reviewed: ${esc(sub.marks)} / ${esc(a.maxMarks || 100)}</span>`
                    : `<span class="pill ok">Submitted${sub.isLate ? " (Late)" : ""}</span>`;
              } else if (pastDue && !a.allowLateSubmission) {
                statusPill = `<span class="pill bad">Past due (Closed)</span>`;
              } else if (pastDue && a.allowLateSubmission) {
                statusPill = `<span class="pill warn">Overdue (Late upload allowed)</span>`;
              }

              return `
                <div class="panel mb-3">
                  <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
                    <div>
                      <span class="small text-muted">${esc(a.subjectName || "Class homework")} · Max ${esc(a.maxMarks || 100)} marks</span>
                      <h2 class="h6 mb-1">${esc(a.title)}</h2>
                    </div>
                    ${statusPill}
                  </div>
                  ${a.instructions ? `<p class="small mb-2">${esc(a.instructions)}</p>` : ""}
                  <div class="small text-muted mb-3">Due date: <strong>${esc(fmtDateTime(a.deadline))}</strong></div>
                  ${sub?.feedback ? `<div class="p-2 border rounded small mb-3" style="background:var(--bg)"><strong>Teacher feedback:</strong> ${esc(sub.feedback)}</div>` : ""}
                  <div class="d-flex flex-wrap gap-2">
                    ${a.attachmentUrl ? `<a class="btn btn-outline-dark btn-sm" href="${esc(a.attachmentUrl)}" target="_blank" rel="noopener">Open teacher file</a>` : ""}
                    ${canSubmit ? `<button type="button" class="btn btn-mark btn-sm btn-submit-assign" data-id="${esc(a.id)}" data-title="${esc(a.title)}">Send homework</button>` : ""}
                  </div>
                </div>
              `;
            })
            .join("")
        : emptyState("No homework assigned yet. Enjoy your day!");

      return `${pageGuide("My Homework", "Here you can see work given by your teacher. Pending homework is shown at the top.")}${cardsHtml}`;
    }

    const rowsHtml = assignments
      .map((a) => {
        const deadlineMs = toMs(a.deadline);
        const pastDue = deadlineMs !== null && nowMs > deadlineMs;

        return (
          `<tr>` +
          `<td><strong>${esc(a.title)}</strong>${a.instructions ? `<div class="small text-muted">${esc(a.instructions.slice(0, 120))}</div>` : ""}${a.attachmentUrl ? `<a class="small d-block mt-1" href="${esc(a.attachmentUrl)}" target="_blank" rel="noopener">Attachment: ${esc(a.attachmentName || "File")}</a>` : ""}</td>` +
          `<td>Class ${esc(a.classId)}</td>` +
          `<td>${esc(a.subjectName || "—")}</td>` +
          `<td>${esc(fmtDateTime(a.deadline))}${pastDue ? ' <span class="pill warn">Past due</span>' : ""}<div class="small text-muted">${a.allowLateSubmission ? "Late allowed" : "Strict deadline"}</div></td>` +
          `<td class="text-nowrap">` +
          `<button type="button" class="btn btn-mark btn-sm me-1 btn-view-subs" data-id="${esc(a.id)}">Submissions</button>` +
          `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-edit-assign" data-id="${esc(a.id)}">Edit</button>` +
          `<button type="button" class="btn btn-outline-danger btn-sm btn-del-assign" data-id="${esc(a.id)}" data-title="${esc(a.title)}">Delete</button>` +
          `</td>` +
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

    const toolbar =
      `<div class="tx-toolbar">` +
      `<select id="asg-class" class="form-select" style="max-width:170px" aria-label="Filter by class">${classOpts}</select>` +
      `<button type="button" class="btn btn-mark" id="add-assign">New assignment</button>` +
      `</div>`;

    return `${toolbar}${renderTable(["Assignment", "Class", "Subject", "Deadline", "Actions"], rowsHtml, "No assignments found.")}`;
  },

  wire({ role, user, profile }, navigate) {
    const classOptions = Array.from({ length: 10 }, (_, i) => ({
      value: i + 1,
      label: `Class ${i + 1}`
    }));

    el("back-assign")?.addEventListener("click", async () => {
      uiState.inspectAssignment = null;
      await navigate();
    });

    document.querySelectorAll(".btn-grade-sub").forEach((btn) => {
      btn.addEventListener("click", () => {
        const max = Number(btn.dataset.max || 100);
        openModal({
          title: `Evaluate — ${btn.dataset.name}`,
          submitLabel: "Save evaluation",
          successMessage: "Evaluation saved.",
          html:
            field("marks", `Marks (0 - ${max})`, "number", `min="0" max="${max}" step="0.5"`, btn.dataset.marks) +
            textareaField("feedback", "Teacher feedback", btn.dataset.feedback, 'maxlength="2000"', false),
          onSubmit: async (data) => {
            await callFn("gradeAssignment", {
              submissionId: btn.dataset.id,
              marks: Number(data.marks),
              feedback: data.feedback
            });
          }
        });
      });
    });

    if (role === "teacher") {
      el("asg-class")?.addEventListener("change", async (e) => {
        uiState.classFilter = e.target.value;
        await navigate();
      });

      el("add-assign")?.addEventListener("click", () => {
        openModal({
          title: "Create assignment",
          submitLabel: "Publish assignment",
          successMessage: "Assignment published.",
          html:
            selectField("classId", "Class (1-10)", classOptions, 5) +
            field("subjectName", "Subject", "text", 'maxlength="60" placeholder="Mathematics"') +
            field("title", "Title", "text", 'maxlength="140"') +
            textareaField("instructions", "Instructions", "", 'maxlength="2000"') +
            `<div class="row g-2">` +
            `<div class="col-7">${field("deadline", "Deadline", "datetime-local")}</div>` +
            `<div class="col-5">${field("maxMarks", "Max marks", "number", 'min="1" max="500"', "100")}</div>` +
            `</div>` +
            `<div class="form-check mb-3"><input class="form-check-input" type="checkbox" id="allowLate" name="allowLate"><label class="form-check-label" for="allowLate">Allow late submissions</label></div>` +
            `<label class="form-label" for="asg-file">Optional attachment (max 10 MB)</label>` +
            `<input class="form-control mb-2" id="asg-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx">`,
          onSubmit: async (data, formEl) => {
            const c = Number(data.classId);
            const assignRef = doc(collection(db, "assignments"));
            const file = formEl.querySelector("#asg-file")?.files?.[0];
            let attachmentUrl = "";
            let attachmentPath = "";
            let attachmentName = "";

            if (file) {
              if (file.size > 10 * 1024 * 1024) throw new Error("Attachment must be 10 MB or less.");
              const safe = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
              attachmentPath = `assignments/${c}/${assignRef.id}/teacher/${safe}`;
              const sRef = ref(storage, attachmentPath);
              await uploadBytes(sRef, file, { contentType: file.type || "application/pdf" });
              attachmentUrl = await getDownloadURL(sRef);
              attachmentName = file.name;
            }

            const deadlineIso = new Date(data.deadline).toISOString();
            await setDoc(assignRef, {
              classId: c,
              subjectName: String(data.subjectName || "").trim(),
              title: String(data.title || "").trim(),
              instructions: String(data.instructions || "").trim(),
              deadline: deadlineIso,
              maxMarks: Number(data.maxMarks || 100),
              allowLateSubmission: Boolean(formEl.querySelector("#allowLate")?.checked),
              attachmentUrl,
              attachmentPath,
              attachmentName,
              createdBy: user.uid,
              createdAt: serverTimestamp()
            });
          }
        });
      });

      document.querySelectorAll(".btn-view-subs").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const snap = await getDoc(doc(db, "assignments", btn.dataset.id));
          if (snap.exists()) {
            uiState.inspectAssignment = { id: snap.id, ...snap.data() };
            await navigate();
          }
        });
      });

      document.querySelectorAll(".btn-edit-assign").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const snap = await getDoc(doc(db, "assignments", btn.dataset.id));
          if (!snap.exists()) return;
          const a = snap.data();
          openModal({
            title: "Edit assignment",
            submitLabel: "Save changes",
            successMessage: "Assignment updated.",
            html:
              selectField("classId", "Class (1-10)", classOptions, a.classId || 5) +
              field("subjectName", "Subject", "text", 'maxlength="60"', a.subjectName || "") +
              field("title", "Title", "text", 'maxlength="140"', a.title || "") +
              textareaField("instructions", "Instructions", a.instructions || "", 'maxlength="2000"') +
              `<div class="row g-2">` +
              `<div class="col-7">${field("deadline", "Deadline", "datetime-local", "", toLocalInputValue(a.deadline))}</div>` +
              `<div class="col-5">${field("maxMarks", "Max marks", "number", 'min="1" max="500"', a.maxMarks || 100)}</div>` +
              `</div>` +
              `<div class="form-check mb-2"><input class="form-check-input" type="checkbox" id="editAllowLate" ${a.allowLateSubmission ? "checked" : ""}><label class="form-check-label" for="editAllowLate">Allow late submissions</label></div>`,
            onSubmit: async (data, formEl) => {
              await updateDoc(doc(db, "assignments", btn.dataset.id), {
                classId: Number(data.classId),
                subjectName: String(data.subjectName || "").trim(),
                title: String(data.title || "").trim(),
                instructions: String(data.instructions || "").trim(),
                deadline: new Date(data.deadline).toISOString(),
                maxMarks: Number(data.maxMarks || 100),
                allowLateSubmission: Boolean(formEl.querySelector("#editAllowLate")?.checked),
                updatedAt: serverTimestamp()
              });
            }
          });
        });
      });

      document.querySelectorAll(".btn-del-assign").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const ok = await confirmAction({
            title: "Delete assignment",
            message: `Delete "${btn.dataset.title}"?`,
            confirmLabel: "Delete assignment",
            danger: true
          });
          if (!ok) return;
          await deleteDoc(doc(db, "assignments", btn.dataset.id));
          toast("Assignment deleted.", "ok");
          await navigate();
        });
      });
      return;
    }

    // Student submit flow (preserves draft text across temporary errors + confirms clearly)
    document.querySelectorAll(".btn-submit-assign").forEach((btn) => {
      btn.addEventListener("click", () => {
        const assignmentId = btn.dataset.id;
        const savedDraft = uiState.drafts.get(assignmentId) || "";
        openModal({
          title: `Send homework — ${btn.dataset.title}`,
          submitLabel: "Send to teacher",
          successMessage: "Your homework has been sent to your teacher!",
          html:
            `<p class="small text-muted mb-3">Step 1: Type your answer or attach a photo/PDF of your notebook. Step 2: Click <strong>Send to teacher</strong>.</p>` +
            textareaField("textAnswer", "Your written answer (optional if you attach a file)", savedDraft, 'maxlength="5000"', false) +
            `<label class="form-label" for="sub-file">Attach photo or PDF (optional, max 5 MB)</label>` +
            `<input class="form-control mb-2" id="sub-file" type="file" accept="application/pdf,image/jpeg,image/png">`,
          onSubmit: async (data, formEl) => {
            const textAnswer = String(data.textAnswer || "").trim();
            uiState.drafts.set(assignmentId, data.textAnswer || "");
            const file = formEl.querySelector("#sub-file")?.files?.[0];
            if (!textAnswer && !file) {
              throw new Error("Please write your answer or attach a PDF/JPG/PNG file first.");
            }

            let filePayload = {};
            if (file) {
              if (file.size > MAX_STUDENT_BYTES) {
                throw new Error("That file is larger than 5 MB. Choose a smaller photo or PDF.");
              }
              if (!ALLOWED_STUDENT_MIMES.has(file.type)) {
                throw new Error("Only PDF, JPG, or PNG files are allowed.");
              }
              const safe = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
              const storagePath = `assignments/${Number(profile.classId)}/${assignmentId}/submissions/${user.uid}/${safe}`;
              const sRef = ref(storage, storagePath);
              await uploadBytes(sRef, file, { contentType: file.type });
              const fileUrl = await getDownloadURL(sRef);
              filePayload = {
                fileUrl,
                storagePath,
                fileName: file.name,
                mimeType: file.type,
                sizeBytes: file.size
              };
            }

            await callFn("submitAssignment", {
              assignmentId,
              textAnswer,
              ...filePayload
            });
            uiState.drafts.delete(assignmentId);
          }
        });
      });
    });
  }
};
