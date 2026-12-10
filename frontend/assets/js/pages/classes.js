import {esc, getSupabase} from "../fb.js";
import {confirmAction, el, fetchRows, field, openModal, renderTable, selectField, toast} from "../ui.js";

export const classesPage = {
  async render() {
    const [classes, subjects] = await Promise.all([
      fetchRows("classes", (q) => q.order("name", {ascending: true})),
      fetchRows("subjects", (q) => q.order("class_id", {ascending: true}).order("name", {ascending: true}))
    ]);

    const classRows = classes
      .map(
        (c) =>
          `<tr>` +
          `<td><strong>${esc(c.name)}</strong></td>` +
          `<td>${c.classId ? `Class ${esc(c.classId)}` : "—"}</td>` +
          `<td>${esc(c.section || "—")}</td>` +
          `<td class="text-nowrap">` +
          `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-edit-class" data-id="${esc(c.id)}" data-name="${esc(c.name)}" data-section="${esc(c.section || "")}">Edit</button>` +
          `<button type="button" class="btn btn-outline-danger btn-sm btn-del-class" data-id="${esc(c.id)}" data-name="${esc(c.name)}">Delete</button>` +
          `</td>` +
          `</tr>`
      )
      .join("");

    const subjectRows = subjects
      .map(
        (s) =>
          `<tr>` +
          `<td>Class ${esc(s.classId)}</td>` +
          `<td><strong>${esc(s.name)}</strong></td>` +
          `<td>${esc(s.code || "—")}</td>` +
          `<td>${esc(s.teacherName || "—")}</td>` +
          `<td class="text-nowrap">` +
          `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-edit-subject" data-id="${esc(s.id)}" data-class="${esc(s.classId)}" data-name="${esc(s.name)}" data-code="${esc(s.code || "")}" data-teacher="${esc(s.teacherName || "")}">Edit</button>` +
          `<button type="button" class="btn btn-outline-danger btn-sm btn-del-subject" data-id="${esc(s.id)}" data-name="${esc(s.name)}">Delete</button>` +
          `</td>` +
          `</tr>`
      )
      .join("");

    return `
      <div class="row g-4">
        <div class="col-lg-5">
          <div class="tx-toolbar">
            <h2 class="h5 m-0">Classes</h2>
            <button type="button" class="btn btn-mark btn-sm" id="add-class">Add class</button>
          </div>
          ${renderTable(["Class name", "Grade", "Section", "Action"], classRows, "No classes created yet.")}
        </div>

        <div class="col-lg-7">
          <div class="tx-toolbar">
            <h2 class="h5 m-0">Subjects</h2>
            <button type="button" class="btn btn-mark btn-sm" id="add-subject">Add subject</button>
          </div>
          ${renderTable(["Class", "Subject", "Code", "Teacher", "Action"], subjectRows, "No subjects assigned yet.")}
        </div>
      </div>
    `;
  },

  wire({user, profile}, navigate) {
    const classOptions = Array.from({length: 10}, (_, i) => ({
      value: i + 1,
      label: `Class ${i + 1}`
    }));

    el("add-class")?.addEventListener("click", () => {
      openModal({
        title: "Add class",
        submitLabel: "Save class",
        successMessage: "Class saved.",
        html:
          selectField("classId", "Grade (1-10)", classOptions, 5) +
          field("name", "Display name", "text", 'maxlength="60" placeholder="Class 5 - Foundation"') +
          field("section", "Batch / Section (optional)", "text", 'maxlength="20" placeholder="Morning Batch"', "", false),
        onSubmit: async (data) => {
          const name = String(data.name || "").trim();
          const c = Number(data.classId);
          if (!name) throw new Error("Enter a class name.");
          const supabase = await getSupabase();
          const {error} = await supabase.from("classes").upsert({
            id: `class_${c}`,
            class_id: c,
            name,
            section: String(data.section || "").trim(),
            teacher_uid: user.id
          });
          if (error) throw new Error(error.message || "Could not save class.");
        }
      });
    });

    el("add-subject")?.addEventListener("click", () => {
      openModal({
        title: "Add subject",
        submitLabel: "Save subject",
        successMessage: "Subject added.",
        html:
          selectField("classId", "Class (1-10)", classOptions, 5) +
          field("name", "Subject name", "text", 'maxlength="60" placeholder="Mathematics"') +
          field("code", "Subject code (optional)", "text", 'maxlength="20" placeholder="MATH-05"', "", false) +
          field("teacherName", "Assigned teacher", "text", 'maxlength="80"', profile?.name || "Teacher"),
        onSubmit: async (data) => {
          const name = String(data.name || "").trim();
          const c = Number(data.classId);
          if (!name) throw new Error("Enter a subject name.");
          const supabase = await getSupabase();
          const {error} = await supabase.from("subjects").insert({
            class_id: c,
            name,
            code: String(data.code || "").trim(),
            teacher_uid: user.id,
            teacher_name: String(data.teacherName || profile?.name || "Teacher").trim()
          });
          if (error) throw new Error(error.message || "Could not add subject.");
        }
      });
    });

    document.querySelectorAll(".btn-edit-class").forEach((btn) => {
      btn.addEventListener("click", () => {
        openModal({
          title: "Edit class",
          submitLabel: "Save changes",
          successMessage: "Class updated.",
          html:
            field("name", "Display name", "text", 'maxlength="60"', btn.dataset.name) +
            field("section", "Batch / Section (optional)", "text", 'maxlength="20"', btn.dataset.section, false),
          onSubmit: async (data) => {
            const name = String(data.name || "").trim();
            if (!name) throw new Error("Enter a class name.");
            const supabase = await getSupabase();
            const {error} = await supabase
              .from("classes")
              .update({name, section: String(data.section || "").trim()})
              .eq("id", btn.dataset.id);
            if (error) throw new Error(error.message || "Could not update class.");
          }
        });
      });
    });

    document.querySelectorAll(".btn-edit-subject").forEach((btn) => {
      btn.addEventListener("click", () => {
        openModal({
          title: "Edit subject",
          submitLabel: "Save changes",
          successMessage: "Subject updated.",
          html:
            selectField("classId", "Class (1-10)", classOptions, Number(btn.dataset.class || 5)) +
            field("name", "Subject name", "text", 'maxlength="60"', btn.dataset.name) +
            field("code", "Subject code (optional)", "text", 'maxlength="20"', btn.dataset.code, false) +
            field("teacherName", "Assigned teacher", "text", 'maxlength="80"', btn.dataset.teacher || profile?.name || "Teacher"),
          onSubmit: async (data) => {
            const name = String(data.name || "").trim();
            if (!name) throw new Error("Enter a subject name.");
            const supabase = await getSupabase();
            const {error} = await supabase
              .from("subjects")
              .update({
                class_id: Number(data.classId),
                name,
                code: String(data.code || "").trim(),
                teacher_name: String(data.teacherName || profile?.name || "Teacher").trim()
              })
              .eq("id", btn.dataset.id);
            if (error) throw new Error(error.message || "Could not update subject.");
          }
        });
      });
    });

    document.querySelectorAll(".btn-del-class").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await confirmAction({
          title: "Delete class",
          message: `Remove "${btn.dataset.name}" from the classes list? Student accounts will keep their grade number.`,
          confirmLabel: "Delete class",
          danger: true
        });
        if (!ok) return;
        const supabase = await getSupabase();
        const {error} = await supabase.from("classes").delete().eq("id", btn.dataset.id);
        if (error) {
          toast(error.message || "Could not delete class.", "bad");
          return;
        }
        toast("Class deleted.", "ok");
        await navigate();
      });
    });

    document.querySelectorAll(".btn-del-subject").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await confirmAction({
          title: "Delete subject",
          message: `Delete subject "${btn.dataset.name}"?`,
          confirmLabel: "Delete subject",
          danger: true
        });
        if (!ok) return;
        const supabase = await getSupabase();
        const {error} = await supabase.from("subjects").delete().eq("id", btn.dataset.id);
        if (error) {
          toast(error.message || "Could not delete subject.", "bad");
          return;
        }
        toast("Subject deleted.", "ok");
        await navigate();
      });
    });
  }
};
