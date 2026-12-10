import { limit, orderBy, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { callFn, esc } from "../fb.js";
import {
  downloadCsv,
  el,
  emptyState,
  fetchRows,
  pageGuide,
  renderBar,
  renderSegmentedTabs,
  renderTable,
  statCard,
  toast,
  todayIso
} from "../ui.js";

const teacherState = {
  classId: 5,
  date: todayIso(),
  month: todayIso().slice(0, 7),
  tab: "mark"
};

const studentState = {
  month: "all"
};

export const attendancePage = {
  async render({ role, user, profile }) {
    if (role !== "teacher") {
      const records = await fetchRows(
        "attendance",
        where("studentUid", "==", user.uid),
        orderBy("date", "desc"),
        limit(120)
      );

      const months = Array.from(new Set(records.map((r) => String(r.date || "").slice(0, 7)).filter(Boolean))).sort().reverse();
      const filtered =
        studentState.month === "all"
          ? records
          : records.filter((r) => String(r.date || "").startsWith(studentState.month));

      const present = filtered.filter((a) => a.status === "present").length;
      const absent = filtered.filter((a) => a.status === "absent").length;
      const holidays = filtered.filter((a) => a.status === "holiday").length;
      const working = present + absent;
      const pctNum = working ? Math.round((present / working) * 100) : null;
      const pct = pctNum !== null ? `${pctNum}%` : "No data";

      const monthSummary = months.map((m) => {
        const mRecs = records.filter((r) => String(r.date || "").startsWith(m));
        const mp = mRecs.filter((a) => a.status === "present").length;
        const ma = mRecs.filter((a) => a.status === "absent").length;
        const mw = mp + ma;
        const mpct = mw ? Math.round((mp / mw) * 100) : 0;
        return `<tr><td><strong>${esc(m)}</strong></td><td>${mw}</td><td>${mp}</td><td>${ma}</td><td>${mw ? `${mpct}%` : "No data"}</td></tr>`;
      }).join("");

      const statusMeta = {
        present: { cls: "ok", label: "Present" },
        absent: { cls: "bad", label: "Absent" },
        holiday: { cls: "warn", label: "Holiday" }
      };

      const monthOpts = [
        `<option value="all"${studentState.month === "all" ? " selected" : ""}>All months</option>`,
        ...months.map((m) => `<option value="${esc(m)}"${studentState.month === m ? " selected" : ""}>${esc(m)}</option>`)
      ].join("");

      const historyHtml = filtered.length
        ? `<div class="panel mb-3"><h2 class="h6 mb-2">Attendance history</h2>${filtered
            .map((a) => {
              const meta = statusMeta[a.status] || { cls: "warn", label: a.status };
              return (
                `<div class="tx-action-row">` +
                `<div><strong>${esc(a.date)}</strong>${a.note ? `<div class="small text-muted">${esc(a.note)}</div>` : ""}</div>` +
                `<span class="pill ${meta.cls}">${esc(meta.label)}</span>` +
                `</div>`
              );
            })
            .join("")}</div>`
        : emptyState("No attendance recorded for this period yet.");

      return `
        ${pageGuide("Attendance", `Monthly attendance summary and class history for ${profile.name}.`)}
        <div class="mb-3"><a class="btn btn-outline-secondary btn-sm" href="#family">Back to Family Information</a></div>
        <div class="row g-3 mb-3">
          ${statCard(pct, "Attendance percentage")}
          ${statCard(working, "Total working days")}
          ${statCard(present, "Days present")}
          ${statCard(absent, `Days absent (${holidays} holiday)`)}
        </div>
        <div class="panel mb-3">
          <div class="small mb-2">${pctNum !== null ? `${esc(profile.name)} attended ${present} of ${working} classes (${pctNum}%).` : "No attendance records yet."}</div>
          ${pctNum !== null ? renderBar(pctNum) : ""}
        </div>
        <div class="tx-toolbar">
          <select id="stu-att-month" class="form-select" style="max-width:190px" aria-label="Filter by month">${monthOpts}</select>
          <span class="small text-muted">Attendance is marked by teachers.</span>
        </div>
        <div class="row g-3">
          <div class="col-lg-6">${historyHtml}</div>
          <div class="col-lg-6">
            <h2 class="h6 mb-2">Monthly summary</h2>
            ${renderTable(["Month", "Working", "Present", "Absent", "Rate"], monthSummary, "No monthly data yet.")}
          </div>
        </div>
      `;
    }

    // Teacher view
    const classOpts = Array.from({ length: 10 }, (_, i) => i + 1)
      .map((c) => `<option value="${c}"${c === Number(teacherState.classId) ? " selected" : ""}>Class ${c}</option>`)
      .join("");

    if (teacherState.tab === "report") {
      const startDate = `${teacherState.month}-01`;
      const endDate = `${teacherState.month}-31`;
      const [students, records] = await Promise.all([
        fetchRows("users", where("role", "==", "student"), where("classId", "==", Number(teacherState.classId)), where("active", "==", true), orderBy("name")),
        fetchRows("attendance", where("classId", "==", Number(teacherState.classId)), orderBy("date", "desc"), limit(500))
      ]);

      const monthRecs = records.filter((r) => r.date >= startDate && r.date <= endDate);
      const byStudent = new Map();
      for (const s of students) {
        byStudent.set(s.id, { name: s.name, present: 0, absent: 0, holiday: 0 });
      }
      for (const r of monthRecs) {
        const entry = byStudent.get(r.studentUid) || { name: r.studentName || r.studentUid, present: 0, absent: 0, holiday: 0 };
        if (r.status === "present") entry.present += 1;
        else if (r.status === "absent") entry.absent += 1;
        else if (r.status === "holiday") entry.holiday += 1;
        byStudent.set(r.studentUid, entry);
      }

      const reportRows = Array.from(byStudent.values()).map((r) => {
        const work = r.present + r.absent;
        const pct = work ? Math.round((r.present / work) * 100) : 0;
        return { ...r, work, pct };
      });

      const rowsHtml = reportRows
        .map(
          (r) =>
            `<tr>` +
            `<td><strong>${esc(r.name)}</strong></td>` +
            `<td>${r.present}</td>` +
            `<td>${r.absent}</td>` +
            `<td>${r.holiday}</td>` +
            `<td style="min-width:140px">${r.work ? `${r.pct}% ${renderBar(r.pct)}` : "No data"}</td>` +
            `</tr>`
        )
        .join("");

      return `
        <div class="tx-toolbar">
          ${renderSegmentedTabs(
            [
              { id: "mark", label: "Mark daily attendance" },
              { id: "report", label: "Monthly report" }
            ],
            teacherState.tab,
            "att-tab"
          )}
          <div class="d-flex flex-wrap gap-2">
            <select id="att-class" class="form-select" style="max-width:150px" aria-label="Class">${classOpts}</select>
            <input id="att-month" type="month" class="form-control" style="max-width:170px" value="${esc(teacherState.month)}" aria-label="Month">
            <button type="button" class="btn btn-outline-dark btn-sm" id="export-att-csv">Export CSV</button>
          </div>
        </div>
        ${renderTable(["Student", "Present", "Absent", "Holidays", "Attendance %"], rowsHtml, "No students in this class.")}
      `;
    }

    // Mark daily attendance tab
    const [students, dayDocs] = await Promise.all([
      fetchRows("users", where("role", "==", "student"), where("classId", "==", Number(teacherState.classId)), where("active", "==", true), orderBy("name")),
      fetchRows("attendance", where("classId", "==", Number(teacherState.classId)), where("date", "==", teacherState.date))
    ]);

    const existingMap = new Map(dayDocs.map((d) => [d.studentUid, d]));

    const rowsHtml = students
      .map((s) => {
        const cur = existingMap.get(s.id);
        const st = cur ? cur.status : "";
        const note = cur ? cur.note || "" : "";
        return (
          `<tr data-uid="${esc(s.id)}" data-name="${esc(s.name)}">` +
          `<td><strong>${esc(s.name)}</strong></td>` +
          `<td>` +
          `<div class="btn-group btn-group-sm" role="group" aria-label="Attendance for ${esc(s.name)}">` +
          `<input type="radio" class="btn-check att-radio" name="st_${esc(s.id)}" id="p_${esc(s.id)}" value="present" ${st === "present" ? "checked" : ""}>` +
          `<label class="btn btn-outline-success" for="p_${esc(s.id)}">Present</label>` +
          `<input type="radio" class="btn-check att-radio" name="st_${esc(s.id)}" id="a_${esc(s.id)}" value="absent" ${st === "absent" ? "checked" : ""}>` +
          `<label class="btn btn-outline-danger" for="a_${esc(s.id)}">Absent</label>` +
          `<input type="radio" class="btn-check att-radio" name="st_${esc(s.id)}" id="h_${esc(s.id)}" value="holiday" ${st === "holiday" ? "checked" : ""}>` +
          `<label class="btn btn-outline-secondary" for="h_${esc(s.id)}">Holiday</label>` +
          `</div>` +
          `</td>` +
          `<td><input type="text" class="form-control form-control-sm att-note" placeholder="Optional note" maxlength="200" value="${esc(note)}" aria-label="Note for ${esc(s.name)}"></td>` +
          `</tr>`
        );
      })
      .join("");

    return `
      <div class="tx-toolbar">
        ${renderSegmentedTabs(
          [
            { id: "mark", label: "Mark daily attendance" },
            { id: "report", label: "Monthly report" }
          ],
          teacherState.tab,
          "att-tab"
        )}
        <div class="d-flex flex-wrap gap-2">
          <select id="att-class" class="form-select" style="max-width:150px" aria-label="Class">${classOpts}</select>
          <input id="att-date" type="date" class="form-control" style="max-width:170px" value="${esc(teacherState.date)}" aria-label="Date">
        </div>
      </div>

      ${
        students.length
          ? `<div class="d-flex flex-wrap gap-2 mb-3">
               <button type="button" class="btn btn-outline-dark btn-sm" id="mark-all-present">Set all present</button>
               <button type="button" class="btn btn-outline-secondary btn-sm" id="mark-all-holiday">Set all holiday</button>
             </div>
             ${renderTable(["Student", "Status (select manually)", "Note"], rowsHtml, "")}
             <div class="mt-3 d-flex justify-content-between align-items-center flex-wrap gap-2">
               <span class="small text-muted">Changes to existing records are logged in audit logs.</span>
               <button type="button" class="btn btn-mark" id="save-att">Save attendance</button>
             </div>`
          : emptyState(`No active students in Class ${teacherState.classId}.`)
      }
    `;
  },

  wire({ role }, navigate) {
    if (role !== "teacher") {
      el("stu-att-month")?.addEventListener("change", async (e) => {
        studentState.month = e.target.value;
        await navigate();
      });
      return;
    }

    document.querySelectorAll(".att-tab").forEach((btn) => {
      btn.addEventListener("click", async () => {
        teacherState.tab = btn.dataset.tab;
        await navigate();
      });
    });

    el("att-class")?.addEventListener("change", async (e) => {
      teacherState.classId = Number(e.target.value);
      await navigate();
    });

    el("att-date")?.addEventListener("change", async (e) => {
      teacherState.date = e.target.value;
      await navigate();
    });

    el("att-month")?.addEventListener("change", async (e) => {
      teacherState.month = e.target.value;
      await navigate();
    });

    el("mark-all-present")?.addEventListener("click", () => {
      document.querySelectorAll('#tb input[value="present"]').forEach((r) => {
        r.checked = true;
      });
    });

    el("mark-all-holiday")?.addEventListener("click", () => {
      document.querySelectorAll('#tb input[value="holiday"]').forEach((r) => {
        r.checked = true;
      });
    });

    el("save-att")?.addEventListener("click", async () => {
      const entries = [];
      let missing = false;
      document.querySelectorAll("#tb tr").forEach((tr) => {
        const uid = tr.dataset.uid;
        const name = tr.dataset.name;
        const checked = tr.querySelector(`input[name="st_${uid}"]:checked`);
        if (!checked) {
          missing = true;
          return;
        }
        const note = tr.querySelector(".att-note")?.value || "";
        entries.push({
          studentUid: uid,
          studentName: name,
          status: checked.value,
          note
        });
      });

      if (missing) {
        toast("Select Present, Absent, or Holiday for every student before saving.", "bad");
        return;
      }

      const btn = el("save-att");
      btn.disabled = true;
      btn.textContent = "Saving...";
      try {
        const res = await callFn("saveAttendance", {
          classId: Number(teacherState.classId),
          date: teacherState.date,
          entries
        });
        toast(
          `Attendance saved (${res.saved} students${res.corrections ? `, ${res.corrections} corrected` : ""}).`,
          "ok"
        );
        await navigate();
      } catch (err) {
        toast(err?.message || "Could not save attendance.", "bad");
        btn.disabled = false;
        btn.textContent = "Save attendance";
      }
    });

    el("export-att-csv")?.addEventListener("click", () => {
      const rows = [];
      document.querySelectorAll("#tb tr").forEach((tr) => {
        const cells = Array.from(tr.querySelectorAll("td")).map((td) => td.textContent.trim());
        if (cells.length) rows.push(cells);
      });
      if (!rows.length) {
        toast("No report rows to export.", "info");
        return;
      }
      downloadCsv(
        `attendance_class_${teacherState.classId}_${teacherState.month}.csv`,
        ["Student", "Present", "Absent", "Holidays", "Attendance %"],
        rows
      );
    });
  }
};
