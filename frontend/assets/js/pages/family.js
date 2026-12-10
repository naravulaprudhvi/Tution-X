import {callFn, esc} from "../fb.js";
import {
  el,
  emptyState,
  fetchRows,
  fmtDate,
  fmtDateTime,
  moneyInr,
  pageGuide,
  renderBar,
  renderErrorPanel,
  renderSegmentedTabs,
  settledFetch,
  statCard,
  toast,
  todayIso,
  toMs
} from "../ui.js";
import {clearPaymentNotice, getFeeBalance, getPaymentNoticeHtml, openPaymentAmountDialog} from "./fees.js";

const uiState = {
  tab: "summary",
  feesCache: []
};

export const familyPage = {
  async render({user, profile}) {
    const classId = Number(profile.classId);
    const hasClass = Number.isInteger(classId) && classId >= 1 && classId <= 10;
    const errors = [];

    const [attendance, assignments, submissions, attempts, quizzes, fees, payments, reminders, notices, notifs] =
      await Promise.all([
        settledFetch("attendance", fetchRows("attendance", (q) => q.eq("student_uid", user.id).order("date", {ascending: false}).limit(120)), [], errors),
        hasClass
          ? settledFetch("assignments", fetchRows("assignments", (q) => q.eq("class_id", classId).limit(50)), [], errors)
          : Promise.resolve([]),
        settledFetch("submissions", fetchRows("assignment_submissions", (q) => q.eq("student_uid", user.id)), [], errors),
        settledFetch("attempts", fetchRows("quiz_attempts", (q) => q.eq("student_uid", user.id).order("submitted_at", {ascending: false}).limit(40)), [], errors),
        hasClass
          ? settledFetch("quizzes", fetchRows("quizzes", (q) => q.eq("class_id", classId).eq("published", true).limit(50)), [], errors)
          : Promise.resolve([]),
        settledFetch("fees", fetchRows("fee_records", (q) => q.eq("student_uid", user.id).order("due_date", {ascending: false}).limit(100)), [], errors),
        settledFetch("payments", fetchRows("fee_payments", (q) => q.eq("student_uid", user.id).order("paid_at", {ascending: false}).limit(100)), [], errors),
        settledFetch("reminders", fetchRows("fee_reminders", (q) => q.eq("student_uid", user.id).order("sent_at", {ascending: false}).limit(50)), [], errors),
        hasClass
          ? settledFetch("notices", fetchRows("announcements", (q) => q.in("target_class_id", ["all", String(classId)]).limit(25)), [], errors)
          : settledFetch("notices", fetchRows("announcements", (q) => q.eq("target_class_id", "all").limit(25)), [], errors),
        settledFetch("notifs", fetchRows("notifications", (q) => q.eq("user_id", user.id).order("created_at", {ascending: false}).limit(30)), [], errors)
      ]);

    if (errors.length === 10) {
      return renderErrorPanel("We couldn't load Family Information right now. Your account is safe. Please try again.");
    }

    notices.sort((a, b) => (toMs(b.createdAt) || 0) - (toMs(a.createdAt) || 0));

    const workDays = attendance.filter((a) => a.status === "present" || a.status === "absent");
    const presentDays = workDays.filter((a) => a.status === "present").length;
    const absentDays = workDays.filter((a) => a.status === "absent").length;
    const holidayDays = attendance.filter((a) => a.status === "holiday").length;
    const attPct = workDays.length ? Math.round((presentDays / workDays.length) * 100) : null;

    const assignMap = new Map(assignments.map((a) => [a.id, a]));
    const subMap = new Map(submissions.map((s) => [s.assignmentId, s]));
    const completedHw = assignments.filter((a) => subMap.has(a.id)).length;
    const pendingHw = Math.max(0, assignments.length - completedHw);
    const hwPct = assignments.length ? Math.round((completedHw / assignments.length) * 100) : null;

    const quizMap = new Map(quizzes.map((q) => [q.id, q]));
    const scoredAttempts = attempts.filter((a) => typeof a.score === "number" && Number(a.total) > 0);
    const quizAvg = scoredAttempts.length
      ? Math.round(scoredAttempts.reduce((acc, a) => acc + (a.score / a.total) * 100, 0) / scoredAttempts.length)
      : null;

    uiState.feesCache = fees;
    const totalFeePaise = fees.reduce((s, f) => s + Number(f.amountPaise || 0), 0);
    const paidFeePaise = fees.reduce((s, f) => s + getFeeBalance(f).paidPaise, 0);
    const dueFeePaise = Math.max(0, totalFeePaise - paidFeePaise);
    const overdueCount = fees.filter((f) => {
      const bal = getFeeBalance(f);
      return bal.remainingPaise > 0 && (f.status === "overdue" || f.dueDate < todayIso());
    }).length;

    const tabsHtml = `
      <div class="tx-toolbar">
        ${renderSegmentedTabs(
          [
            {id: "summary", label: "Summary & Updates"},
            {id: "progress", label: "Attendance & Progress"},
            {id: "fees", label: "Fees & Payments"}
          ],
          uiState.tab,
          "fam-tab"
        )}
        <div class="d-flex flex-wrap gap-2">
          <a class="btn btn-outline-dark btn-sm" href="#chat">Message teacher</a>
          <a class="btn btn-outline-dark btn-sm" href="#profile">Guardian contact</a>
          <a class="btn btn-outline-secondary btn-sm" href="#home">Back to Student Home</a>
        </div>
      </div>
    `;

    let bodyHtml = "";
    if (uiState.tab === "summary") {
      const notifHtml = notifs.length
        ? notifs
            .slice(0, 12)
            .map(
              (n) =>
                `<div class="tx-action-row">` +
                `<div><strong>${esc(n.title)}</strong>${!n.read ? ' <span class="pill warn ms-1">New</span>' : ""}<div class="small text-muted">${esc(n.body)}</div><div class="small text-muted">${esc(fmtDateTime(n.createdAt))}</div></div>` +
                `${!n.read ? `<button type="button" class="btn btn-outline-secondary btn-sm btn-fam-read" data-id="${esc(n.id)}">Mark read</button>` : ""}` +
                `</div>`
            )
            .join("")
        : emptyState("No notifications yet.");

      const noticeHtml = notices.length
        ? notices
            .slice(0, 8)
            .map(
              (n) =>
                `<div class="tx-action-row"><div><strong>${esc(n.title)}</strong><div class="small text-muted">${esc(n.body)}</div><div class="small text-muted">${esc(n.createdByName || "Teacher")} · ${esc(fmtDate(n.createdAt))}</div></div></div>`
            )
            .join("")
        : emptyState("No announcements posted yet.");

      bodyHtml = `
        <div class="row g-3 mb-3">
          ${statCard(attPct !== null ? `${attPct}%` : "No data", `Attendance (${presentDays}/${workDays.length})`)}
          ${statCard(assignments.length ? `${completedHw} / ${assignments.length}` : "No tasks", "Homework completed")}
          ${statCard(quizAvg !== null ? `${quizAvg}%` : "No quizzes", "Quiz performance")}
          ${statCard(moneyInr({amountPaise: dueFeePaise}), dueFeePaise === 0 ? "Fees paid" : "Remaining fees")}
        </div>

        <div class="row g-3">
          <div class="col-lg-6">
            <div class="panel">
              <div class="d-flex justify-content-between align-items-center mb-2">
                <h2 class="h6 m-0">Teacher updates &amp; reminders</h2>
                ${notifs.some((n) => !n.read) ? `<button type="button" class="btn btn-outline-dark btn-sm" id="fam-mark-all">Mark all read</button>` : ""}
              </div>
              ${notifHtml}
            </div>
          </div>
          <div class="col-lg-6">
            <div class="panel">
              <h2 class="h6 mb-2">Class &amp; centre announcements</h2>
              ${noticeHtml}
            </div>
          </div>
        </div>
      `;
    } else if (uiState.tab === "progress") {
      const subjMap = new Map();
      for (const a of scoredAttempts) {
        const subj = quizMap.get(a.quizId)?.subjectName || "General";
        const cur = subjMap.get(subj) || {sum: 0, count: 0};
        cur.sum += (a.score / a.total) * 100;
        cur.count += 1;
        subjMap.set(subj, cur);
      }
      for (const sub of submissions) {
        if (sub.status !== "graded") continue;
        const asg = assignMap.get(sub.assignmentId);
        const subj = asg?.subjectName || "General";
        const max = Number(asg?.maxMarks || 100);
        const cur = subjMap.get(subj) || {sum: 0, count: 0};
        cur.sum += (Number(sub.marks || 0) / max) * 100;
        cur.count += 1;
        subjMap.set(subj, cur);
      }

      const subjHtml = subjMap.size
        ? Array.from(subjMap.entries())
            .map(([subj, d]) => {
              const pct = Math.round(d.sum / d.count);
              return `<div class="mb-2"><div class="d-flex justify-content-between small mb-1"><span><strong>${esc(subj)}</strong> (${d.count} graded)</span><span>${pct}%</span></div>${renderBar(pct)}</div>`;
            })
            .join("")
        : emptyState("Subject averages will appear once quizzes or homework are graded.");

      const attRows = attendance.length
        ? attendance
            .slice(0, 20)
            .map(
              (a) =>
                `<div class="tx-action-row"><div><strong>${esc(a.date)}</strong>${a.note ? `<div class="small text-muted">${esc(a.note)}</div>` : ""}</div><span class="pill ${a.status === "present" ? "ok" : a.status === "holiday" ? "warn" : "bad"}">${esc(a.status)}</span></div>`
            )
            .join("")
        : emptyState("No attendance marked yet.");

      const quizRows = scoredAttempts.length
        ? scoredAttempts
            .slice(0, 10)
            .map((a) => {
              const q = quizMap.get(a.quizId);
              const pct = Math.round((a.score / a.total) * 100);
              return `<div class="tx-action-row"><div><strong>${esc(q?.title || "Quiz")}</strong><div class="small text-muted">${esc(q?.subjectName || "")}${a.submittedAt ? ` · ${esc(fmtDate(a.submittedAt))}` : ""}</div></div><strong>${esc(a.score)} / ${esc(a.total)} (${pct}%)</strong></div>`;
            })
            .join("")
        : emptyState("No quiz scores recorded yet.");

      const hwRows = assignments.length
        ? assignments
            .slice(0, 10)
            .map((a) => {
              const sub = subMap.get(a.id);
              const badge = sub
                ? sub.status === "graded"
                  ? `<span class="pill ok">Graded: ${esc(sub.marks)}/${esc(a.maxMarks || 100)}</span>`
                  : `<span class="pill ok">Submitted</span>`
                : `<span class="pill warn">Pending</span>`;
              return `<div class="tx-action-row"><div><strong>${esc(a.title)}</strong><div class="small text-muted">${esc(a.subjectName || "")} · Due ${esc(fmtDate(a.deadline))}</div>${sub?.feedback ? `<div class="small text-muted">Feedback: "${esc(sub.feedback)}"</div>` : ""}</div>${badge}</div>`;
            })
            .join("")
        : emptyState("No homework assigned yet.");

      bodyHtml = `
        <div class="row g-3 mb-3">
          ${statCard(attPct !== null ? `${attPct}%` : "No data", `Present ${presentDays}, Absent ${absentDays}, Holidays ${holidayDays}`)}
          ${statCard(hwPct !== null ? `${hwPct}%` : "No tasks", `${completedHw} completed · ${pendingHw} pending`)}
          ${statCard(quizAvg !== null ? `${quizAvg}%` : "No quizzes", `Across ${scoredAttempts.length} quiz(zes)`)}
          ${statCard(workDays.length, "Total working days")}
        </div>
        <div class="row g-3">
          <div class="col-lg-6">
            <div class="panel mb-3">
              <h2 class="h6 mb-2">Academic progress by subject</h2>
              ${subjHtml}
            </div>
            <div class="panel">
              <h2 class="h6 mb-2">Attendance summary &amp; history</h2>
              ${attRows}
            </div>
          </div>
          <div class="col-lg-6">
            <div class="panel mb-3">
              <h2 class="h6 mb-2">Quiz &amp; exam performance</h2>
              ${quizRows}
            </div>
            <div class="panel">
              <h2 class="h6 mb-2">Homework completion</h2>
              ${hwRows}
            </div>
          </div>
        </div>
      `;
    } else {
      const feeRows = fees.length
        ? fees
            .map((f) => {
              const bal = getFeeBalance(f);
              const isPaid = f.status === "paid" || bal.remainingPaise === 0;
              const isPartial = !isPaid && f.status !== "refunded" && bal.paidPaise > 0;
              const isOverdue = !isPaid && f.status !== "refunded" && (f.status === "overdue" || f.dueDate < todayIso());
              const pillCls = isPaid ? "ok" : f.status === "refunded" ? "warn" : isOverdue ? "bad" : "warn";
              const statusTxt = isPaid
                ? "Paid"
                : f.status === "refunded"
                  ? "Refunded"
                  : isPartial
                    ? isOverdue
                      ? "Partially paid · Overdue"
                      : "Partially paid"
                    : isOverdue
                      ? "Overdue"
                      : "Pending";
              return (
                `<div class="tx-action-row flex-wrap">` +
                `<div class="flex-grow-1 me-2">` +
                `<strong>${esc(f.title)}</strong> <span class="pill ${pillCls} ms-1">${statusTxt}</span>` +
                `<div class="small text-muted">Due ${esc(f.dueDate)} · Remaining: <strong>${esc(moneyInr({amountPaise: bal.remainingPaise}))}</strong> (Paid ${esc(moneyInr({amountPaise: bal.paidPaise}))} of ${esc(moneyInr({amountPaise: bal.totalPaise}))})</div>` +
                `${renderBar(bal.pct)}` +
                `</div>` +
                `${
                  isPaid
                    ? `<a class="btn btn-outline-dark btn-sm" target="_blank" rel="noopener" href="receipt.html?feeId=${encodeURIComponent(f.id)}">Receipt</a>`
                    : f.status === "refunded"
                      ? `<span class="small text-muted">Refunded</span>`
                      : `<div class="d-flex flex-wrap gap-1 mt-1"><button type="button" class="btn btn-mark btn-sm btn-fam-pay" data-id="${esc(f.id)}">Pay online</button><button type="button" class="btn btn-outline-dark btn-sm btn-fam-qr" data-id="${esc(f.id)}">Scan UPI QR</button></div>`
                }` +
                `</div>`
              );
            })
            .join("")
        : emptyState("No fee records assigned yet.");

      const payRows = payments.length
        ? payments
            .map(
              (p) =>
                `<div class="tx-action-row">` +
                `<div><strong>${esc(p.title || "Tuition Fee")}</strong><div class="small text-muted">Receipt <code>${esc(p.receiptNumber || p.id)}</code> · Txn <code>${esc(p.razorpayPaymentId || p.id)}</code> · ${esc(p.method || "razorpay")} · ${esc(p.paidDate || fmtDate(p.paidAt))}${p.refund_status ? ` · <span class="pill warn">Refund: ${esc(p.refund_status)}</span>` : ""}</div></div>` +
                `<div class="d-flex align-items-center gap-2"><strong>${esc(moneyInr(p))}</strong><a class="btn btn-outline-dark btn-sm" target="_blank" rel="noopener" href="receipt.html?paymentId=${encodeURIComponent(p.id)}&feeId=${encodeURIComponent(p.feeId)}">Receipt</a></div>` +
                `</div>`
            )
            .join("")
        : emptyState("No payments recorded yet.");

      const remRows = reminders.length
        ? reminders
            .map(
              (r) =>
                `<div class="tx-action-row"><div><strong>${esc(r.title)}</strong><div class="small text-muted">Due ${esc(r.dueDate)} · Sent ${esc(r.date)}</div></div><span class="pill warn">${esc(r.type)}</span></div>`
            )
            .join("")
        : emptyState("No due reminders sent yet.");

      bodyHtml = `
        <div class="row g-3 mb-3">
          ${statCard(moneyInr({amountPaise: totalFeePaise}), "Total fees")}
          ${statCard(moneyInr({amountPaise: paidFeePaise}), "Amount paid")}
          ${statCard(moneyInr({amountPaise: dueFeePaise}), "Remaining dues")}
          ${statCard(dueFeePaise === 0 ? "All paid" : (overdueCount ? `${overdueCount} overdue` : "Pending"), "Fee status")}
        </div>
        <div class="row g-3">
          <div class="col-lg-6">
            <div class="panel">
              <h2 class="h6 mb-2">Fee dues &amp; invoices</h2>
              ${feeRows}
            </div>
          </div>
          <div class="col-lg-6">
            <div class="panel mb-3">
              <h2 class="h6 mb-2">Payment history</h2>
              ${payRows}
            </div>
            <div class="panel">
              <h2 class="h6 mb-2">Fee reminders</h2>
              ${remRows}
            </div>
          </div>
        </div>
      `;
    }

    return `
      ${pageGuide(
        `Family Information — ${profile.name || "Student"}`,
        `${hasClass ? `Class ${classId}` : "Class pending"}${profile.studentId ? ` · Student ID: ${profile.studentId}` : ""} · Parent & guardian summary for attendance, academic progress, fees, and teacher updates.`
      )}
      ${tabsHtml}
      ${getPaymentNoticeHtml()}
      ${bodyHtml}
    `;
  },

  wire({profile}, navigate) {
    el("dismiss-pay-notice")?.addEventListener("click", async () => {
      clearPaymentNotice();
      await navigate();
    });

    document.querySelectorAll(".fam-tab").forEach((btn) => {
      btn.addEventListener("click", async () => {
        uiState.tab = btn.dataset.tab;
        await navigate();
      });
    });

    document.querySelectorAll(".btn-fam-read").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        await callFn("markNotificationsRead", {notifId: btn.dataset.id});
        await navigate();
      });
    });

    el("fam-mark-all")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      await callFn("markNotificationsRead", {});
      toast("All updates marked as read.", "ok");
      await navigate();
    });

    const feeMap = new Map(uiState.feesCache.map((f) => [f.id, f]));
    document.querySelectorAll(".btn-fam-pay").forEach((btn) => {
      btn.addEventListener("click", () => {
        openPaymentAmountDialog(feeMap.get(btn.dataset.id), profile, navigate, "checkout", btn);
      });
    });

    document.querySelectorAll(".btn-fam-qr").forEach((btn) => {
      btn.addEventListener("click", () => {
        openPaymentAmountDialog(feeMap.get(btn.dataset.id), profile, navigate, "qr", btn);
      });
    });
  }
};
