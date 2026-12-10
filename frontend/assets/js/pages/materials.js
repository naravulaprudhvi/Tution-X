import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  orderBy,
  serverTimestamp,
  updateDoc,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  deleteObject,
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
  fmtDate,
  openModal,
  pageGuide,
  renderSegmentedTabs,
  renderTable,
  selectField,
  textareaField,
  toast,
  toMs
} from "../ui.js";

const uiState = {
  tab: "materials",
  classFilter: "all",
  subjectFilter: "all"
};

const MAX_MATERIAL_BYTES = 25 * 1024 * 1024;
const ALLOWED_MATERIAL_MIMES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "text/plain",
  "application/msword",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
]);

const EXT_TO_MIME = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  txt: "text/plain",
  doc: "application/msword",
  ppt: "application/vnd.ms-powerpoint",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
};

function inferMaterialMime(file) {
  if (file.type && ALLOWED_MATERIAL_MIMES.has(file.type)) return file.type;
  const ext = String(file.name || "").split(".").pop().toLowerCase();
  return EXT_TO_MIME[ext] || file.type || "";
}

function friendlyFileType(mime, fileName) {
  const m = String(mime || "").toLowerCase();
  const ext = String(fileName || "").split(".").pop().toLowerCase();
  if (m.includes("pdf") || ext === "pdf") return "PDF document (opens in browser)";
  if (m.startsWith("image/") || ["png", "jpg", "jpeg"].includes(ext)) return "Image worksheet";
  if (m.includes("word") || ["doc", "docx"].includes(ext)) return "Word document";
  if (m.includes("presentation") || ["ppt", "pptx"].includes(ext)) return "Slide presentation";
  if (m.includes("sheet") || ext === "xlsx") return "Spreadsheet";
  if (m === "text/plain" || ext === "txt") return "Text notes";
  return "Study file";
}

export const materialsPage = {
  async render({ role, profile }) {
    const isTeacher = role === "teacher";
    const cFilter = isTeacher
      ? uiState.classFilter === "all"
        ? null
        : Number(uiState.classFilter)
      : Number(profile.classId);

    if (!isTeacher && (!Number.isInteger(cFilter) || cFilter < 1 || cFilter > 10)) {
      return `${pageGuide("Study Materials", "Open notes, worksheets, and recorded video lessons shared by your teacher.")}${emptyState("Your class is not assigned yet. Ask your teacher to assign your class.")}`;
    }

    const [materials, lessons] = await Promise.all([
      cFilter
        ? fetchRows("materials", where("classId", "==", cFilter), orderBy("createdAt", "desc"), limit(60))
        : fetchRows("materials", orderBy("createdAt", "desc"), limit(60)),
      cFilter
        ? fetchRows("recorded_lessons", where("classId", "==", cFilter), orderBy("createdAt", "desc"), limit(60))
        : fetchRows("recorded_lessons", orderBy("createdAt", "desc"), limit(60))
    ]);

    const subjectsList = Array.from(
      new Set([...materials, ...lessons].map((x) => x.subjectName).filter(Boolean))
    ).sort();

    const subOpts = [
      `<option value="all"${uiState.subjectFilter === "all" ? " selected" : ""}>All subjects</option>`,
      ...subjectsList.map((s) => `<option value="${esc(s)}"${uiState.subjectFilter === s ? " selected" : ""}>${esc(s)}</option>`)
    ].join("");

    const classOpts = [
      `<option value="all"${uiState.classFilter === "all" ? " selected" : ""}>All classes</option>`,
      ...Array.from({ length: 10 }, (_, i) => i + 1).map(
        (c) => `<option value="${c}"${String(uiState.classFilter) === String(c) ? " selected" : ""}>Class ${c}</option>`
      )
    ].join("");

    const filterItems = (arr) =>
      uiState.subjectFilter === "all"
        ? arr
        : arr.filter((x) => x.subjectName === uiState.subjectFilter);

    const recentThresholdMs = Date.now() - 7 * 86400_000;

    let contentHtml = "";
    if (!isTeacher) {
      if (uiState.tab === "materials") {
        const visible = filterItems(materials);
        contentHtml = visible.length
          ? visible
              .map((m) => {
                const ms = toMs(m.createdAt);
                const isNew = ms !== null && ms >= recentThresholdMs;
                return (
                  `<div class="tx-action-row">` +
                  `<div>` +
                  `<div class="small text-muted">${esc(m.subjectName || "General")} · ${esc(friendlyFileType(m.mimeType, m.fileName))} ${isNew ? '<span class="pill ok ms-1">New</span>' : ""}</div>` +
                  `<strong>${esc(m.title)}</strong>` +
                  `${m.description ? `<div class="small text-muted">${esc(m.description)}</div>` : ""}` +
                  `<div class="small text-muted">Added ${esc(fmtDate(m.createdAt))}</div>` +
                  `</div>` +
                  `${m.fileUrl ? `<a class="btn btn-mark btn-sm" href="${esc(m.fileUrl)}" target="_blank" rel="noopener noreferrer">Open / Download</a>` : `<span class="small text-muted">Added by teacher</span>`}` +
                  `</div>`
                );
              })
              .join("")
          : emptyState("No notes or study files have been shared for this filter yet.");
      } else {
        const visible = filterItems(lessons);
        contentHtml = visible.length
          ? visible
              .map((l) => {
                const ms = toMs(l.createdAt);
                const isNew = ms !== null && ms >= recentThresholdMs;
                return (
                  `<div class="tx-action-row">` +
                  `<div>` +
                  `<div class="small text-muted">${esc(l.subjectName || "Lesson")}${l.durationText ? ` · ${esc(l.durationText)}` : ""} ${isNew ? '<span class="pill ok ms-1">New</span>' : ""}</div>` +
                  `<strong>${esc(l.title)}</strong>` +
                  `${l.description ? `<div class="small text-muted">${esc(l.description)}</div>` : ""}` +
                  `</div>` +
                  `<button type="button" class="btn btn-mark btn-sm btn-watch-lesson" data-id="${esc(l.id)}" data-title="${esc(l.title)}" data-url="${esc(l.videoUrl)}" data-source="${esc(l.sourceType || "link")}">Watch lesson</button>` +
                  `</div>`
                );
              })
              .join("")
          : emptyState("No recorded video lessons are available for this filter yet.");
      }

      return `
        ${pageGuide("Study Materials", "Open notes and learning files shared by your teacher, or watch recorded video lessons.")}
        <div class="tx-toolbar">
          ${renderSegmentedTabs(
            [
              { id: "materials", label: "Notes & Files" },
              { id: "lessons", label: "Recorded Videos" }
            ],
            uiState.tab,
            "mat-tab"
          )}
          <select id="mat-subj" class="form-select" style="max-width:190px" aria-label="Filter by subject">${subOpts}</select>
        </div>
        <div class="panel">${contentHtml}</div>
      `;
    }

    if (uiState.tab === "materials") {
      const visible = filterItems(materials);
      const rowsHtml = visible
        .map(
          (m) =>
            `<tr>` +
            `<td><strong>${esc(m.title)}</strong>${m.description ? `<div class="small text-muted">${esc(m.description)}</div>` : ""}</td>` +
            `<td>Class ${esc(m.classId)}</td>` +
            `<td>${esc(m.subjectName || "—")}</td>` +
            `<td>${esc(m.fileName || "File")}</td>` +
            `<td>${esc(fmtDate(m.createdAt))}</td>` +
            `<td class="text-nowrap">` +
            `<a class="btn btn-outline-dark btn-sm me-1" href="${esc(m.fileUrl)}" target="_blank" rel="noopener">Download</a>` +
            `${isTeacher ? `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-edit-mat" data-id="${esc(m.id)}">Edit</button><button type="button" class="btn btn-outline-danger btn-sm btn-del-mat" data-id="${esc(m.id)}" data-path="${esc(m.storagePath || "")}" data-title="${esc(m.title)}">Delete</button>` : ""}` +
            `</td>` +
            `</tr>`
        )
        .join("");

      contentHtml = renderTable(
        ["Title", "Class", "Subject", "File", "Added", "Action"],
        rowsHtml,
        "No study materials uploaded yet."
      );
    } else {
      const visible = filterItems(lessons);
      const rowsHtml = visible
        .map(
          (l) =>
            `<tr>` +
            `<td><strong>${esc(l.title)}</strong>${l.description ? `<div class="small text-muted">${esc(l.description)}</div>` : ""}</td>` +
            `<td>Class ${esc(l.classId)}</td>` +
            `<td>${esc(l.subjectName || "—")}</td>` +
            `<td>${esc(l.durationText || "—")}</td>` +
            `<td>${esc(l.viewCount || 0)} views</td>` +
            `<td class="text-nowrap">` +
            `<button type="button" class="btn btn-mark btn-sm me-1 btn-watch-lesson" data-id="${esc(l.id)}" data-title="${esc(l.title)}" data-url="${esc(l.videoUrl)}" data-source="${esc(l.sourceType || "link")}">Watch</button>` +
            `${isTeacher ? `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-edit-lesson" data-id="${esc(l.id)}">Edit</button><button type="button" class="btn btn-outline-danger btn-sm btn-del-lesson" data-id="${esc(l.id)}" data-path="${esc(l.storagePath || "")}" data-title="${esc(l.title)}">Delete</button>` : ""}` +
            `</td>` +
            `</tr>`
        )
        .join("");

      contentHtml = renderTable(
        ["Lesson", "Class", "Subject", "Duration", "Views", "Action"],
        rowsHtml,
        "No recorded lessons available yet."
      );
    }

    return `
      <div class="tx-toolbar">
        ${renderSegmentedTabs(
          [
            { id: "materials", label: "Study materials" },
            { id: "lessons", label: "Recorded lessons" }
          ],
          uiState.tab,
          "mat-tab"
        )}
        <div class="d-flex flex-wrap gap-2">
          ${isTeacher ? `<select id="mat-class" class="form-select" style="max-width:150px" aria-label="Filter by class">${classOpts}</select>` : ""}
          <select id="mat-subj" class="form-select" style="max-width:170px" aria-label="Filter by subject">${subOpts}</select>
          ${
            isTeacher
              ? uiState.tab === "materials"
                ? `<button type="button" class="btn btn-mark btn-sm" id="add-mat">Upload material</button>`
                : `<button type="button" class="btn btn-mark btn-sm" id="add-lesson">Add recorded lesson</button>`
              : ""
          }
        </div>
      </div>
      ${contentHtml}
    `;
  },

  wire({ role, user }, navigate) {
    const classOptions = Array.from({ length: 10 }, (_, i) => ({
      value: i + 1,
      label: `Class ${i + 1}`
    }));

    document.querySelectorAll(".mat-tab").forEach((b) => {
      b.addEventListener("click", async () => {
        uiState.tab = b.dataset.tab;
        await navigate();
      });
    });

    el("mat-class")?.addEventListener("change", async (e) => {
      uiState.classFilter = e.target.value;
      await navigate();
    });

    el("mat-subj")?.addEventListener("change", async (e) => {
      uiState.subjectFilter = e.target.value;
      await navigate();
    });

    document.querySelectorAll(".btn-watch-lesson").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const lessonId = btn.dataset.id;
        const url = btn.dataset.url;
        const title = btn.dataset.title;
        const source = btn.dataset.source;

        if (role === "student") {
          callFn("recordLessonView", { lessonId }).catch(() => {});
        }

        if (source === "upload") {
          openModal({
            title,
            submitLabel: "Close",
            successMessage: "",
            html: `<video controls class="w-100" src="${esc(url)}"></video>`,
            onSubmit: async () => {}
          });
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      });
    });

    if (role !== "teacher") return;

    el("add-mat")?.addEventListener("click", () => {
      openModal({
        title: "Upload study material",
        submitLabel: "Upload & publish",
        successMessage: "Study material uploaded.",
        html:
          selectField("classId", "Class (1-10)", classOptions, 5) +
          field("subjectName", "Subject", "text", 'maxlength="60" placeholder="Science"') +
          field("title", "Title", "text", 'maxlength="140" placeholder="Chapter 3 Notes"') +
          textareaField("description", "Description (optional)", "", 'maxlength="500"', false) +
          `<label class="form-label" for="mat-file">File (PDF, Image, Office doc, TXT — max 25 MB)</label>` +
          `<input class="form-control mb-2" id="mat-file" name="file" type="file" required accept=".pdf,.png,.jpg,.jpeg,.txt,.doc,.docx,.ppt,.pptx,.xlsx">`,
        onSubmit: async (data, formEl) => {
          const fileInput = formEl.querySelector("#mat-file");
          const file = fileInput?.files?.[0];
          if (!file) throw new Error("Choose a file to upload.");
          if (file.size > MAX_MATERIAL_BYTES) throw new Error("File size must be 25 MB or less.");
          const mime = inferMaterialMime(file);
          if (!ALLOWED_MATERIAL_MIMES.has(mime)) {
            throw new Error("Unsupported file format. Upload PDF, PNG, JPG, TXT, or Office documents.");
          }

          const c = Number(data.classId);
          const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
          const storagePath = `materials/${c}/${Date.now()}_${safeName}`;
          const storageRef = ref(storage, storagePath);
          await uploadBytes(storageRef, file, { contentType: mime });
          const fileUrl = await getDownloadURL(storageRef);

          await addDoc(collection(db, "materials"), {
            classId: c,
            subjectName: String(data.subjectName || "").trim(),
            title: String(data.title || "").trim(),
            description: String(data.description || "").trim(),
            fileName: file.name,
            storagePath,
            fileUrl,
            mimeType: mime,
            sizeBytes: file.size,
            uploadedBy: user.uid,
            createdAt: serverTimestamp()
          });
        }
      });
    });

    el("add-lesson")?.addEventListener("click", () => {
      openModal({
        title: "Add recorded lesson",
        submitLabel: "Save lesson",
        successMessage: "Recorded lesson saved.",
        html:
          selectField("classId", "Class (1-10)", classOptions, 5) +
          field("subjectName", "Subject", "text", 'maxlength="60" placeholder="Mathematics"') +
          field("title", "Lesson title", "text", 'maxlength="140"') +
          field("durationText", "Duration (optional)", "text", 'maxlength="30" placeholder="32 min"', "", false) +
          textareaField("description", "Summary (optional)", "", 'maxlength="500"', false) +
          field("videoUrl", "Video URL (YouTube/Vimeo/Drive link — or upload file below)", "url", 'placeholder="https://..."', "", false) +
          `<label class="form-label" for="vid-file">Or upload video file (MP4/WebM/MOV, max 100 MB)</label>` +
          `<input class="form-control mb-2" id="vid-file" type="file" accept="video/mp4,video/webm,video/quicktime">`,
        onSubmit: async (data, formEl) => {
          const c = Number(data.classId);
          const file = formEl.querySelector("#vid-file")?.files?.[0];
          let videoUrl = String(data.videoUrl || "").trim();
          let storagePath = "";
          let sourceType = "link";

          if (file) {
            if (file.size > 100 * 1024 * 1024) throw new Error("Video must be 100 MB or less.");
            const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
            storagePath = `recorded_lessons/${c}/${Date.now()}_${safeName}`;
            const sRef = ref(storage, storagePath);
            await uploadBytes(sRef, file, { contentType: file.type || "video/mp4" });
            videoUrl = await getDownloadURL(sRef);
            sourceType = "upload";
          } else if (!/^https?:\/\//i.test(videoUrl)) {
            throw new Error("Provide a valid http(s) video link or upload a video file.");
          }

          await addDoc(collection(db, "recorded_lessons"), {
            classId: c,
            subjectName: String(data.subjectName || "").trim(),
            title: String(data.title || "").trim(),
            durationText: String(data.durationText || "").trim(),
            description: String(data.description || "").trim(),
            sourceType,
            videoUrl,
            storagePath,
            viewCount: 0,
            uploadedBy: user.uid,
            createdAt: serverTimestamp()
          });
        }
      });
    });

    document.querySelectorAll(".btn-edit-mat").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const snap = await getDoc(doc(db, "materials", btn.dataset.id));
        if (!snap.exists()) return;
        const m = snap.data();
        openModal({
          title: "Edit study material",
          submitLabel: "Save changes",
          successMessage: "Material updated.",
          html:
            selectField("classId", "Class (1-10)", classOptions, m.classId || 5) +
            field("subjectName", "Subject", "text", 'maxlength="60"', m.subjectName || "") +
            field("title", "Title", "text", 'maxlength="140"', m.title || "") +
            textareaField("description", "Description (optional)", m.description || "", 'maxlength="500"', false),
          onSubmit: async (data) => {
            await updateDoc(doc(db, "materials", btn.dataset.id), {
              classId: Number(data.classId),
              subjectName: String(data.subjectName || "").trim(),
              title: String(data.title || "").trim(),
              description: String(data.description || "").trim(),
              updatedAt: serverTimestamp()
            });
          }
        });
      });
    });

    document.querySelectorAll(".btn-edit-lesson").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const snap = await getDoc(doc(db, "recorded_lessons", btn.dataset.id));
        if (!snap.exists()) return;
        const l = snap.data();
        openModal({
          title: "Edit recorded lesson",
          submitLabel: "Save changes",
          successMessage: "Recorded lesson updated.",
          html:
            selectField("classId", "Class (1-10)", classOptions, l.classId || 5) +
            field("subjectName", "Subject", "text", 'maxlength="60"', l.subjectName || "") +
            field("title", "Lesson title", "text", 'maxlength="140"', l.title || "") +
            field("durationText", "Duration (optional)", "text", 'maxlength="30"', l.durationText || "", false) +
            textareaField("description", "Summary (optional)", l.description || "", 'maxlength="500"', false) +
            (l.sourceType !== "upload" ? field("videoUrl", "Video URL", "url", 'placeholder="https://..."', l.videoUrl || "") : ""),
          onSubmit: async (data) => {
            const patch = {
              classId: Number(data.classId),
              subjectName: String(data.subjectName || "").trim(),
              title: String(data.title || "").trim(),
              durationText: String(data.durationText || "").trim(),
              description: String(data.description || "").trim(),
              updatedAt: serverTimestamp()
            };
            if (l.sourceType !== "upload") {
              const url = String(data.videoUrl || "").trim();
              if (!/^https?:\/\//i.test(url)) {
                throw new Error("Provide a valid http(s) video link.");
              }
              patch.videoUrl = url;
            }
            await updateDoc(doc(db, "recorded_lessons", btn.dataset.id), patch);
          }
        });
      });
    });

    document.querySelectorAll(".btn-del-mat").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await confirmAction({
          title: "Delete study material",
          message: `Delete "${btn.dataset.title}"?`,
          confirmLabel: "Delete",
          danger: true
        });
        if (!ok) return;
        if (btn.dataset.path) {
          await deleteObject(ref(storage, btn.dataset.path)).catch(() => {});
        }
        await deleteDoc(doc(db, "materials", btn.dataset.id));
        toast("Material deleted.", "ok");
        await navigate();
      });
    });

    document.querySelectorAll(".btn-del-lesson").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await confirmAction({
          title: "Delete recorded lesson",
          message: `Delete "${btn.dataset.title}"?`,
          confirmLabel: "Delete",
          danger: true
        });
        if (!ok) return;
        if (btn.dataset.path) {
          await deleteObject(ref(storage, btn.dataset.path)).catch(() => {});
        }
        await deleteDoc(doc(db, "recorded_lessons", btn.dataset.id));
        toast("Recorded lesson deleted.", "ok");
        await navigate();
      });
    });
  }
};
