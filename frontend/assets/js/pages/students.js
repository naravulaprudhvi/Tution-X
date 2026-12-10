import { orderBy, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { callFn, esc } from "../fb.js";
import {
  confirmAction,
  el,
  fetchPaginated,
  field,
  openModal,
  renderTable,
  selectField,
  toast
} from "../ui.js";

const PAGE_SIZE = 20;

const filterState = {
  classFilter: "all",
  statusFilter: "all",
  search: "",
  cursor: null,
  cursorStack: [],
  currentRows: []
};

async function loadPage(direction = "reset") {
  const constraints = [where("role", "==", "student")];
  if (filterState.classFilter !== "all") {
    constraints.push(where("classId", "==", Number(filterState.classFilter)));
  }
  if (filterState.statusFilter !== "all") {
    constraints.push(where("active", "==", filterState.statusFilter === "active"));
  }
  constraints.push(orderBy("name"));

  if (direction === "reset") {
    filterState.cursor = null;
    filterState.cursorStack = [];
  } else if (direction === "next" && filterState.lastDoc) {
    filterState.cursorStack.push(filterState.cursor);
    filterState.cursor = filterState.lastDoc;
  } else if (direction === "prev") {
    filterState.cursor = filterState.cursorStack.pop() || null;
  }

  const page = await fetchPaginated("users", constraints, PAGE_SIZE, filterState.cursor);
  filterState.currentRows = page.rows;
  filterState.lastDoc = page.lastDoc;
  filterState.hasMore = page.hasMore;
  return page;
}

function renderStudentRows(rows) {
  const q = filterState.search.trim().toLowerCase();
  const visible = q
    ? rows.filter(
        (s) =>
          String(s.name || "").toLowerCase().includes(q) ||
          String(s.email || "").toLowerCase().includes(q) ||
          String(s.phoneNumber || "").toLowerCase().includes(q)
      )
    : rows;

  const rowsHtml = visible
    .map(
      (s) =>
        `<tr>` +
        `<td><a href="#student-profile?uid=${encodeURIComponent(s.id)}"><strong>${esc(s.name)}</strong></a>${s.studentId ? `<div class="small text-muted"><code>${esc(s.studentId)}</code></div>` : ""}</td>` +
        `<td>Class ${esc(s.classId)}</td>` +
        `<td>${esc(s.email)}</td>` +
        `<td>${esc(s.phoneNumber || "—")}</td>` +
        `<td>${esc((s.subjects || []).join(", ") || "—")}</td>` +
        `<td><span class="pill ${s.active ? "ok" : "bad"}">${s.active ? "Active" : "Inactive"}</span></td>` +
        `<td class="text-nowrap">` +
        `<a class="btn btn-outline-dark btn-sm me-1" href="#student-profile?uid=${encodeURIComponent(s.id)}">Profile</a>` +
        `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-edit-student" data-uid="${esc(s.id)}">Edit</button>` +
        `<button type="button" class="btn ${s.active ? "btn-outline-danger" : "btn-outline-success"} btn-sm btn-toggle-student" data-uid="${esc(s.id)}" data-active="${s.active ? "1" : "0"}" data-name="${esc(s.name)}">${s.active ? "Deactivate" : "Activate"}</button>` +
        `</td>` +
        `</tr>`
    )
    .join("");

  return renderTable(
    ["Name", "Class", "Email", "Phone", "Subjects", "Status", "Actions"],
    rowsHtml,
    "No students match your current filter."
  );
}

export const studentsPage = {
  async render() {
    await loadPage("reset");

    const classOpts = [
      `<option value="all"${filterState.classFilter === "all" ? " selected" : ""}>All classes</option>`,
      ...Array.from({ length: 10 }, (_, i) => i + 1).map(
        (c) =>
          `<option value="${c}"${String(filterState.classFilter) === String(c) ? " selected" : ""}>Class ${c}</option>`
      )
    ].join("");

    return `
      <div class="tx-toolbar">
        <div class="d-flex flex-wrap gap-2 flex-grow-1">
          <input id="q" class="form-control" style="max-width:260px" placeholder="Search name, email, phone" aria-label="Search students" value="${esc(filterState.search)}">
          <select id="f-class" class="form-select" style="max-width:150px" aria-label="Filter by class">${classOpts}</select>
          <select id="f-status" class="form-select" style="max-width:150px" aria-label="Filter by status">
            <option value="all"${filterState.statusFilter === "all" ? " selected" : ""}>All status</option>
            <option value="active"${filterState.statusFilter === "active" ? " selected" : ""}>Active</option>
            <option value="inactive"${filterState.statusFilter === "inactive" ? " selected" : ""}>Inactive</option>
          </select>
        </div>
        <button type="button" class="btn btn-mark text-nowrap" id="add-student">Add student</button>
      </div>
      <div id="students-table-wrap">${renderStudentRows(filterState.currentRows)}</div>
      <div class="d-flex justify-content-between align-items-center mt-3">
        <button type="button" class="btn btn-outline-dark btn-sm" id="stu-prev" ${filterState.cursorStack.length ? "" : "disabled"}>Previous</button>
        <span class="small text-muted" id="stu-page-info">Showing ${filterState.currentRows.length} records</span>
        <button type="button" class="btn btn-outline-dark btn-sm" id="stu-next" ${filterState.hasMore ? "" : "disabled"}>Next</button>
      </div>
    `;
  },

  wire(_ctx, navigate) {
    const refreshTable = () => {
      el("students-table-wrap").innerHTML = renderStudentRows(filterState.currentRows);
      el("stu-prev").disabled = filterState.cursorStack.length === 0;
      el("stu-next").disabled = !filterState.hasMore;
      el("stu-page-info").textContent = `Showing ${filterState.currentRows.length} records`;
      bindRowButtons();
    };

    const reload = async (dir = "reset") => {
      await loadPage(dir);
      refreshTable();
    };

    const bindRowButtons = () => {
      document.querySelectorAll(".btn-edit-student").forEach((btn) => {
        btn.addEventListener("click", () => {
          const s = filterState.currentRows.find((r) => r.id === btn.dataset.uid);
          if (!s) return;
          const classOptions = Array.from({ length: 10 }, (_, i) => ({
            value: i + 1,
            label: `Class ${i + 1}`
          }));
          openModal({
            title: `Edit student — ${s.name}`,
            submitLabel: "Save changes",
            successMessage: "Student updated.",
            html:
              field("name", "Full name", "text", 'minlength="2" maxlength="80"', s.name) +
              selectField("classId", "Class", classOptions, s.classId) +
              field("phoneNumber", "Phone number (optional, E.164)", "tel", 'placeholder="+919876543210"', s.phoneNumber || "", false) +
              field("subjects", "Subjects (comma-separated)", "text", 'placeholder="Maths, Science"', (s.subjects || []).join(", "), false) +
              field("guardianName", "Guardian name (optional)", "text", 'maxlength="80"', s.guardianName || "", false) +
              field("guardianPhone", "Guardian phone (optional)", "tel", 'maxlength="20"', s.guardianPhone || "", false),
            onSubmit: async (data) => {
              const subjects = String(data.subjects || "")
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean);
              await callFn("updateStudent", {
                uid: s.id,
                name: data.name,
                classId: Number(data.classId),
                phoneNumber: data.phoneNumber,
                subjects,
                guardianName: data.guardianName,
                guardianPhone: data.guardianPhone
              });
            }
          });
        });
      });

      document.querySelectorAll(".btn-toggle-student").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const uid = btn.dataset.uid;
          const isActive = btn.dataset.active === "1";
          const name = btn.dataset.name;
          const nextActive = !isActive;

          const ok = await confirmAction({
            title: nextActive ? "Activate student" : "Deactivate student",
            message: nextActive
              ? `Restore portal access for ${name}?`
              : `Deactivate ${name}? They will be signed out and unable to log in.`,
            confirmLabel: nextActive ? "Activate student" : "Deactivate student",
            danger: !nextActive
          });
          if (!ok) return;

          btn.disabled = true;
          try {
            await callFn("setStudentStatus", { uid, active: nextActive });
            toast(nextActive ? `${name} activated.` : `${name} deactivated.`, "ok");
            await navigate();
          } catch (err) {
            toast(err?.message || "Could not update student status.", "bad");
            btn.disabled = false;
          }
        });
      });
    };

    el("q")?.addEventListener("input", (e) => {
      filterState.search = e.target.value;
      refreshTable();
    });

    el("f-class")?.addEventListener("change", async (e) => {
      filterState.classFilter = e.target.value;
      await reload("reset");
    });

    el("f-status")?.addEventListener("change", async (e) => {
      filterState.statusFilter = e.target.value;
      await reload("reset");
    });

    el("stu-next")?.addEventListener("click", () => reload("next"));
    el("stu-prev")?.addEventListener("click", () => reload("prev"));

    el("add-student")?.addEventListener("click", () => {
      const classOptions = Array.from({ length: 10 }, (_, i) => ({
        value: i + 1,
        label: `Class ${i + 1}`
      }));
      openModal({
        title: "Add student",
        submitLabel: "Create student",
        successMessage: "Student account created.",
        html:
          field("name", "Full name", "text", 'minlength="2" maxlength="80"') +
          field("email", "Email", "email") +
          field("phoneNumber", "Phone number (optional, E.164)", "tel", 'placeholder="+919876543210" pattern="\\+[1-9][0-9]{6,14}"', "", false) +
          selectField("classId", "Class (1-10)", classOptions, 5) +
          field("subjects", "Subjects (comma-separated, optional)", "text", 'placeholder="Mathematics, Science"', "", false) +
          field("password", "Temporary password (min 8)", "password", 'minlength="8"'),
        onSubmit: async (data) => {
          const subjects = String(data.subjects || "")
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean);
          await callFn("createStudent", {
            name: data.name,
            email: data.email,
            phoneNumber: data.phoneNumber,
            classId: Number(data.classId),
            password: data.password,
            subjects
          });
        }
      });
    });

    bindRowButtons();
  }
};
