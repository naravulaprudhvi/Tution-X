import {esc, getSupabase} from "../fb.js";
import {normalizeRow} from "../services/databaseService.js";
import {emptyState, fetchRows, fmtDate, moneyInr, renderTable, statCard} from "../ui.js";

function getQueryUid() {
  const hash = location.hash || "";
  const idx = hash.indexOf("?");
  if (idx === -1) return "";
  return new URLSearchParams(hash.slice(idx + 1)).get("uid") || "";
}

export const studentProfilePage = {
  async render() {
    const uid = getQueryUid();
    if (!uid) {
      return emptyState("No student selected.") + `<div class="text-center"><a class="btn btn-outline-dark btn-sm" href="#students">Back to students</a></div>`;
    }

    const supabase = await getSupabase();
    const {data: stuRaw, error: stuErr} = await supabase.from("profiles").select("*").eq("id", uid).maybeSingle();
    if (stuErr || !stuRaw) {
      return emptyState("Student profile not found.") + `<div class="text-center"><a class="btn btn-outline-dark btn-sm" href="#students">Back to students</a></div>`;
    }
    const s = normalizeRow(stuRaw);

    const [attendance, fees, attempts, submissions] = await Promise.all([
      fetchRows("attendance", (q) => q.eq("student_uid", uid).order("date", {ascending: false}).limit(60)),
      fetchRows("fee_records", (q) => q.eq("student_uid", uid).order("due_date", {ascending: false}).limit(50)),
      fetchRows("quiz_attempts", (q) => q.eq("student_uid", uid).order("submitted_at", {ascending: false}).limit(30)),
      fetchRows("assignment_submissions", (q) => q.eq("student_uid", uid).order("submitted_at", {ascending: false}).limit(30))
    ]);

    const working = attendance.filter((a) => a.status === "present" || a.status === "absent");
    const present = working.filter((a) => a.status === "present").length;
    const attPct = working.length ? `${Math.round((present / working.length) * 100)}%` : "No data";

    const paidPaise = fees.reduce(
      (sum, f) => sum + (f.status === "paid" ? Number(f.amountPaise || 0) : Number(f.paidPaise || 0)),
      0
    );
    const duePaise = fees
      .filter((f) => f.status !== "paid" && f.status !== "refunded")
      .reduce((sum, f) => sum + Math.max(0, Number(f.amountPaise || 0) - Number(f.paidPaise || 0)), 0);

    const quizRows = attempts
      .map(
        (a) =>
          `<tr><td>${esc(a.quizId)}</td><td>${esc(a.type || "quiz")}</td><td>${a.score !== null && a.score !== undefined ? `${esc(a.score)} / ${esc(a.total)}` : "Pending"}</td><td>${esc(fmtDate(a.submittedAt || a.at))}</td></tr>`
      )
      .join("");

    const feeRows = fees
      .map(
        (f) =>
          `<tr><td>${esc(f.title)}</td><td>${esc(f.dueDate)}</td><td>${esc(moneyInr(f))}</td><td><span class="pill ${f.status === "paid" ? "ok" : "bad"}">${esc(f.status)}</span></td><td>${f.status === "paid" ? `<a class="btn btn-outline-dark btn-sm" target="_blank" rel="noopener" href="receipt.html?feeId=${encodeURIComponent(f.id)}">Receipt</a>` : "—"}</td></tr>`
      )
      .join("");

    const attRows = attendance
      .slice(0, 15)
      .map(
        (a) =>
          `<tr><td>${esc(a.date)}</td><td><span class="pill ${a.status === "present" ? "ok" : a.status === "holiday" ? "warn" : "bad"}">${esc(a.status)}</span></td><td>${esc(a.note || "—")}</td></tr>`
      )
      .join("");

    const subRows = submissions
      .map(
        (sub) =>
          `<tr><td>${esc(sub.assignmentId)}</td><td>${sub.isLate ? '<span class="pill warn">Late</span>' : '<span class="pill ok">On time</span>'}</td><td>${sub.status === "graded" ? `${esc(sub.marks)}` : "Pending"}</td><td>${esc(sub.feedback || "—")}</td></tr>`
      )
      .join("");

    return `
      <div class="mb-3">
        <a class="btn btn-outline-dark btn-sm" href="#students">← Back to students</a>
      </div>

      <div class="panel mb-3 d-flex flex-wrap justify-content-between align-items-start gap-3">
        <div>
          <h2 class="h5 mb-1">${esc(s.name)} <span class="pill ${s.active ? "ok" : "bad"} ms-2">${s.active ? "Active" : "Inactive"}</span></h2>
          <div class="small text-muted">Class ${esc(s.classId)}${s.studentId ? ` · ID: <code>${esc(s.studentId)}</code>` : ""} · ${esc(s.email)} · Phone: ${esc(s.phoneNumber || "—")}</div>
          <div class="small text-muted mt-1">Subjects: ${esc((s.subjects || []).join(", ") || "—")}</div>
          ${s.guardianName ? `<div class="small text-muted mt-1">Guardian: ${esc(s.guardianName)} (${esc(s.guardianPhone || "—")})</div>` : ""}
        </div>
        <a class="btn btn-mark btn-sm" href="#chat?uid=${encodeURIComponent(s.id)}">Message student</a>
      </div>

      <div class="row g-3 mb-4">
        ${statCard(attPct, "Attendance")}
        ${statCard(moneyInr({ amountPaise: paidPaise }), "Fees paid")}
        ${statCard(moneyInr({ amountPaise: duePaise }), "Fees due")}
        ${statCard(attempts.length, "Quizzes / Exams")}
      </div>

      <div class="row g-3">
        <div class="col-lg-6">
          <h3 class="h6">Fee records</h3>
          ${renderTable(["Description", "Due", "Amount", "Status", "Receipt"], feeRows, "No fee records.")}
          <h3 class="h6 mt-4">Recent attendance</h3>
          ${renderTable(["Date", "Status", "Note"], attRows, "No attendance recorded.")}
        </div>
        <div class="col-lg-6">
          <h3 class="h6">Quiz &amp; examination scores</h3>
          ${renderTable(["Assessment", "Type", "Score", "Submitted"], quizRows, "No quiz attempts yet.")}
          <h3 class="h6 mt-4">Assignment submissions</h3>
          ${renderTable(["Assignment", "Timeliness", "Marks", "Feedback"], subRows, "No assignment submissions yet.")}
        </div>
      </div>
    `;
  }
};
