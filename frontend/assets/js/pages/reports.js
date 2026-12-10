import { limit, orderBy, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { esc } from "../fb.js";
import {
  downloadCsv,
  el,
  fetchRows,
  renderBar,
  renderTable,
  statCard,
  toast
} from "../ui.js";

const uiState = {
  classId: 5
};

export const reportsPage = {
  async render() {
    const c = Number(uiState.classId);
    const [students, attendance, attempts, quizzes, assignments, submissions] = await Promise.all([
      fetchRows("users", where("role", "==", "student"), where("classId", "==", c), where("active", "==", true), orderBy("name")),
      fetchRows("attendance", where("classId", "==", c), limit(500)),
      fetchRows("quiz_attempts", where("classId", "==", c), limit(500)),
      fetchRows("quizzes", where("classId", "==", c)),
      fetchRows("assignments", where("classId", "==", c)),
      fetchRows("assignment_submissions", where("classId", "==", c), limit(500))
    ]);

    const quizMap = new Map(quizzes.map((q) => [q.id, q]));
    const assignMap = new Map(assignments.map((a) => [a.id, a]));

    const rows = students.map((s) => {
      const stuAtt = attendance.filter((a) => a.studentUid === s.id && (a.status === "present" || a.status === "absent"));
      const attPct = stuAtt.length
        ? Math.round((stuAtt.filter((a) => a.status === "present").length / stuAtt.length) * 100)
        : null;

      const stuAttempts = attempts.filter((a) => a.studentUid === s.id && typeof a.score === "number" && Number(a.total) > 0);
      const quizItems = stuAttempts.filter((a) => (a.type || quizMap.get(a.quizId)?.type || "quiz") === "quiz");
      const examItems = stuAttempts.filter((a) => (a.type || quizMap.get(a.quizId)?.type) === "exam");

      const avgPct = (items) =>
        items.length
          ? Math.round(items.reduce((acc, x) => acc + (x.score / x.total) * 100, 0) / items.length)
          : null;

      const stuSubs = submissions.filter((sub) => sub.studentUid === s.id && sub.status === "graded");
      const assignPct = stuSubs.length
        ? Math.round(
            stuSubs.reduce((acc, sub) => {
              const max = Number(assignMap.get(sub.assignmentId)?.maxMarks || 100);
              return acc + (Number(sub.marks || 0) / max) * 100;
            }, 0) / stuSubs.length
          )
        : null;

      return {
        uid: s.id,
        name: s.name,
        attPct,
        quizPct: avgPct(quizItems),
        examPct: avgPct(examItems),
        assignPct
      };
    });

    // Subject-wise performance aggregation across quizzes/exams + graded assignments
    const subjMap = new Map();
    for (const att of attempts) {
      if (typeof att.score !== "number" || !Number(att.total)) continue;
      const qz = quizMap.get(att.quizId);
      const subj = qz?.subjectName || "General";
      const cur = subjMap.get(subj) || { sum: 0, count: 0 };
      cur.sum += (att.score / att.total) * 100;
      cur.count += 1;
      subjMap.set(subj, cur);
    }
    for (const sub of submissions) {
      if (sub.status !== "graded") continue;
      const asg = assignMap.get(sub.assignmentId);
      const subj = asg?.subjectName || "General";
      const max = Number(asg?.maxMarks || 100);
      const cur = subjMap.get(subj) || { sum: 0, count: 0 };
      cur.sum += (Number(sub.marks || 0) / max) * 100;
      cur.count += 1;
      subjMap.set(subj, cur);
    }

    const classOpts = Array.from({ length: 10 }, (_, i) => i + 1)
      .map((x) => `<option value="${x}"${x === c ? " selected" : ""}>Class ${x}</option>`)
      .join("");

    const avgAll = (arr) => {
      const vals = arr.filter((v) => v !== null);
      return vals.length ? `${Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)}%` : "No data";
    };

    const studentRowsHtml = rows
      .map(
        (r) =>
          `<tr>` +
          `<td><a href="#student-profile?uid=${encodeURIComponent(r.uid)}"><strong>${esc(r.name)}</strong></a></td>` +
          `<td>${r.attPct !== null ? `${r.attPct}% ${renderBar(r.attPct)}` : "No data"}</td>` +
          `<td>${r.quizPct !== null ? `${r.quizPct}%` : "No data"}</td>` +
          `<td>${r.examPct !== null ? `${r.examPct}%` : "No data"}</td>` +
          `<td>${r.assignPct !== null ? `${r.assignPct}%` : "No data"}</td>` +
          `</tr>`
      )
      .join("");

    const subjRowsHtml = Array.from(subjMap.entries())
      .map(([subj, d]) => {
        const pct = Math.round(d.sum / d.count);
        return `<tr><td><strong>${esc(subj)}</strong></td><td>${d.count}</td><td style="min-width:140px">${pct}% ${renderBar(pct)}</td></tr>`;
      })
      .join("");

    return `
      <div class="tx-toolbar">
        <select id="rep-class" class="form-select" style="max-width:160px" aria-label="Select class">${classOpts}</select>
        <div class="d-flex gap-2">
          <button type="button" class="btn btn-outline-dark btn-sm" id="rep-csv">Export CSV</button>
          <button type="button" class="btn btn-outline-dark btn-sm no-print" id="rep-print">Print report</button>
        </div>
      </div>

      <div class="row g-3 mb-4">
        ${statCard(students.length, `Class ${c} students`)}
        ${statCard(avgAll(rows.map((r) => r.attPct)), "Avg attendance")}
        ${statCard(avgAll(rows.map((r) => r.quizPct)), "Avg quiz score")}
        ${statCard(avgAll(rows.map((r) => r.examPct)), "Avg exam score")}
      </div>

      <div class="row g-4">
        <div class="col-lg-8">
          <h2 class="h6">Student performance summary</h2>
          ${renderTable(["Student", "Attendance", "Quizzes", "Exams", "Assignments"], studentRowsHtml, `No active students in Class ${c}.`)}
        </div>
        <div class="col-lg-4">
          <h2 class="h6">Subject-wise averages</h2>
          ${renderTable(["Subject", "Evaluations", "Average"], subjRowsHtml, "No graded assessments yet.")}
        </div>
      </div>
    `;
  },

  wire(_ctx, navigate) {
    el("rep-class")?.addEventListener("change", async (e) => {
      uiState.classId = Number(e.target.value);
      await navigate();
    });

    el("rep-print")?.addEventListener("click", () => window.print());

    el("rep-csv")?.addEventListener("click", () => {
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
        `performance_class_${uiState.classId}.csv`,
        ["Student", "Attendance", "Quizzes", "Exams", "Assignments"],
        rows
      );
    });
  }
};
