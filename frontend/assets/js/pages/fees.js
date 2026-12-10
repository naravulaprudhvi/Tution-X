import {callFn, esc} from "../fb.js";
import {
  downloadCsv,
  el,
  fetchRows,
  field,
  fmtDate,
  moneyInr,
  openModal,
  pageGuide,
  renderSegmentedTabs,
  renderTable,
  selectField,
  statCard,
  toast,
  todayIso
} from "../ui.js";

const uiState = {
  tab: "records",
  statusFilter: "all",
  remTypeFilter: "all",
  fromDate: "",
  toDate: "",
  paymentNotice: null // { kind: "ok" | "bad" | "info", text: string }
};

let paymentInFlight = false;

export function clearPaymentNotice() {
  uiState.paymentNotice = null;
}

export function getPaymentNoticeHtml() {
  if (!uiState.paymentNotice) return "";
  const cls =
    uiState.paymentNotice.kind === "ok"
      ? "border-success"
      : uiState.paymentNotice.kind === "bad"
        ? "border-danger"
        : "";
  return (
    `<div class="panel mb-3 ${cls} d-flex justify-content-between align-items-center gap-2" role="status">` +
    `<span class="small">${esc(uiState.paymentNotice.text)}</span>` +
    `<button type="button" class="btn btn-outline-secondary btn-sm" id="dismiss-pay-notice">Dismiss</button>` +
    `</div>`
  );
}

export async function openRazorpayForFee(feeId, profile, onPaid, btn = null) {
  if (paymentInFlight) {
    toast("A payment checkout is already in progress.", "info");
    return;
  }
  paymentInFlight = true;
  const origText = btn ? btn.textContent : "";
  const restoreBtn = () => {
    paymentInFlight = false;
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  };

  if (btn) {
    btn.disabled = true;
    btn.textContent = "Opening checkout...";
  }

  try {
    const order = await callFn("createPaymentOrder", {feeId});
    if (typeof window.Razorpay !== "function") {
      throw new Error("Razorpay Checkout script failed to load. Check your connection.");
    }

    const rzp = new window.Razorpay({
      key: order.keyId,
      amount: order.amountPaise,
      currency: order.currency || "INR",
      name: "Tution X",
      description: order.feeTitle,
      order_id: order.orderId,
      prefill: {
        name: profile?.name || "",
        email: profile?.email || "",
        contact: profile?.phoneNumber || profile?.guardianPhone || ""
      },
      theme: {color: "#4f46e5"},
      handler: async (resp) => {
        if (btn && btn.isConnected) {
          btn.textContent = "Verifying...";
        }
        try {
          const ver = await callFn("verifyPayment", {
            feeId,
            razorpayOrderId: resp.razorpay_order_id,
            razorpayPaymentId: resp.razorpay_payment_id,
            razorpaySignature: resp.razorpay_signature
          });
          uiState.paymentNotice = {
            kind: "ok",
            text: `Payment verified! Receipt ${ver.receiptNumber || ""} · Transaction ID ${ver.paymentId || resp.razorpay_payment_id}.`
          };
          toast("Payment verified and receipt generated.", "ok");
          paymentInFlight = false;
          if (onPaid) await onPaid();
        } catch (verErr) {
          uiState.paymentNotice = {
            kind: "bad",
            text: verErr?.message || "Payment verification failed. Contact your teacher if debited."
          };
          toast(verErr?.message || "Payment verification failed.", "bad");
          restoreBtn();
          if (onPaid) await onPaid();
        }
      },
      modal: {
        ondismiss: () => {
          restoreBtn();
        }
      }
    });

    rzp.on("payment.failed", (failResp) => {
      const reason = failResp?.error?.description || failResp?.error?.reason || "Payment could not be completed.";
      uiState.paymentNotice = {kind: "bad", text: `Payment failed: ${reason}`};
      toast(`Payment failed: ${reason}`, "bad");
      restoreBtn();
    });

    rzp.open();
  } catch (err) {
    uiState.paymentNotice = {kind: "bad", text: err?.message || "Could not start online payment."};
    toast(err?.message || "Could not start online payment.", "bad");
    restoreBtn();
  }
}

export const feesPage = {
  async render({ role, user }) {
    const isTeacher = role === "teacher";

    const [fees, payments, reminders] = await Promise.all([
      isTeacher
        ? fetchRows("fee_records", (q) => q.order("due_date", {ascending: false}).limit(100))
        : fetchRows("fee_records", (q) => q.eq("student_uid", user.id).order("due_date", {ascending: false}).limit(100)),
      isTeacher
        ? fetchRows("fee_payments", (q) => q.order("paid_at", {ascending: false}).limit(100))
        : fetchRows("fee_payments", (q) => q.eq("student_uid", user.id).order("paid_at", {ascending: false}).limit(100)),
      isTeacher
        ? fetchRows("fee_reminders", (q) => q.order("sent_at", {ascending: false}).limit(50))
        : fetchRows("fee_reminders", (q) => q.eq("student_uid", user.id).order("sent_at", {ascending: false}).limit(50))
    ]);

    const totalPaise = fees.reduce((s, f) => s + Number(f.amountPaise || 0), 0);
    const paidPaise = fees.filter((f) => f.status === "paid").reduce((s, f) => s + Number(f.amountPaise || 0), 0);
    const duePaise = totalPaise - paidPaise;
    const overdueCount = fees.filter((f) => f.status === "overdue" || (f.status === "pending" && f.dueDate < todayIso())).length;

    const statsHtml = isTeacher
      ? `
        <div class="row g-3 mb-3">
          ${statCard(moneyInr({ amountPaise: totalPaise }), "Total billed")}
          ${statCard(moneyInr({ amountPaise: paidPaise }), "Collected")}
          ${statCard(moneyInr({ amountPaise: duePaise }), "Outstanding")}
          ${statCard(overdueCount, "Overdue records")}
        </div>
      `
      : `
        ${pageGuide("Fees & Payments", "View total fees, paid amount, remaining dues, payment history, and receipts.")}
        <div class="row g-3 mb-3">
          ${statCard(moneyInr({ amountPaise: totalPaise }), "Total fees")}
          ${statCard(moneyInr({ amountPaise: paidPaise }), "Amount paid")}
          ${statCard(moneyInr({ amountPaise: duePaise }), "Remaining amount")}
          ${statCard(duePaise === 0 ? "All paid" : (overdueCount ? `${overdueCount} overdue` : "Pending"), "Fee status")}
        </div>
      `;

    let bodyHtml = "";
    if (uiState.tab === "records") {
      const visibleFees =
        uiState.statusFilter === "all"
          ? fees
          : fees.filter((f) => {
              const effStatus = f.status === "pending" && f.dueDate < todayIso() ? "overdue" : f.status;
              return effStatus === uiState.statusFilter;
            });

      const rowsHtml = visibleFees
        .map((f) => {
          const isOverdue = f.status === "overdue" || (f.status === "pending" && f.dueDate < todayIso());
          const pillClass = f.status === "paid" ? "ok" : f.status === "refunded" ? "warn" : isOverdue ? "bad" : "warn";
          const statusLabel = f.status === "paid" ? "paid" : f.status === "refunded" ? "refunded" : isOverdue ? "overdue" : "pending";

          const actionCell =
            f.status === "paid"
              ? `<a class="btn btn-outline-dark btn-sm" target="_blank" rel="noopener" href="receipt.html?feeId=${encodeURIComponent(f.id)}">Receipt</a>`
              : f.status === "refunded"
                ? `<span class="small text-muted">Refunded</span>`
                : isTeacher
                  ? `<button type="button" class="btn btn-outline-dark btn-sm btn-offline-pay" data-id="${esc(f.id)}" data-title="${esc(f.title)}" data-amt="${esc(moneyInr(f))}">Record offline</button>`
                  : `<button type="button" class="btn btn-mark btn-sm btn-pay-online" data-id="${esc(f.id)}">Pay online</button>`;

          return (
            `<tr>` +
            `${isTeacher ? `<td><strong>${esc(f.studentName || f.studentUid)}</strong><div class="small text-muted">Class ${esc(f.classId || "—")}</div></td>` : ""}` +
            `<td>${esc(f.title)}</td>` +
            `<td>${esc(f.dueDate)}</td>` +
            `<td>${esc(moneyInr(f))}</td>` +
            `<td><span class="pill ${pillClass}">${esc(statusLabel)}</span></td>` +
            `<td>${actionCell}</td>` +
            `</tr>`
          );
        })
        .join("");

      const headers = isTeacher
        ? ["Student", "Description", "Due date", "Amount", "Status", "Action"]
        : ["Description", "Due date", "Amount", "Status", "Action"];

      bodyHtml = `
        <div class="tx-toolbar">
          <select id="fee-status-filter" class="form-select" style="max-width:170px" aria-label="Filter fee status">
            <option value="all"${uiState.statusFilter === "all" ? " selected" : ""}>All statuses</option>
            <option value="pending"${uiState.statusFilter === "pending" ? " selected" : ""}>Pending</option>
            <option value="overdue"${uiState.statusFilter === "overdue" ? " selected" : ""}>Overdue</option>
            <option value="paid"${uiState.statusFilter === "paid" ? " selected" : ""}>Paid</option>
          </select>
          ${
            isTeacher
              ? `<div class="d-flex flex-wrap gap-2">
                   <button type="button" class="btn btn-outline-dark btn-sm" id="export-fee-csv">Export CSV</button>
                   <button type="button" class="btn btn-outline-dark btn-sm" id="run-reminders">Send due reminders now</button>
                   <button type="button" class="btn btn-mark btn-sm" id="add-fee">Create fee record</button>
                 </div>`
              : ""
          }
        </div>
        ${renderTable(headers, rowsHtml, "No fee records found.")}
        <p class="small text-muted mt-2">Online payments use Razorpay Test Mode when Razorpay keys are configured on the server; offline payments can be recorded by teachers.</p>
      `;
    } else if (uiState.tab === "payments") {
      const filteredPays = payments.filter((p) => {
        const pDate = p.paidDate || (p.paidAt ? String(p.paidAt).slice(0, 10) : "");
        if (uiState.fromDate && pDate && pDate < uiState.fromDate) return false;
        if (uiState.toDate && pDate && pDate > uiState.toDate) return false;
        return true;
      });

      const rowsHtml = filteredPays
        .map(
          (p) =>
            `<tr>` +
            `<td><code>${esc(p.receiptNumber || p.id)}</code></td>` +
            `${isTeacher ? `<td>${esc(p.studentName || p.studentUid)}</td>` : ""}` +
            `<td>${esc(p.title || "Tuition Fee")}<div class="small text-muted">Txn: <code>${esc(p.razorpayPaymentId || p.id)}</code>${p.refund_status ? ` · <span class="pill warn">Refund: ${esc(p.refund_status)}</span>` : ""}</div></td>` +
            `<td>${esc(moneyInr(p))}</td>` +
            `<td>${esc(p.method || "razorpay")}</td>` +
            `<td>${esc(p.paidDate || fmtDate(p.paidAt))}</td>` +
            `<td><a class="btn btn-outline-dark btn-sm" target="_blank" rel="noopener" href="receipt.html?feeId=${encodeURIComponent(p.feeId)}">Receipt</a></td>` +
            `</tr>`
        )
        .join("");

      const headers = isTeacher
        ? ["Receipt #", "Student", "Description", "Amount", "Method", "Paid date", "Receipt"]
        : ["Receipt #", "Description", "Amount", "Method", "Paid date", "Receipt"];

      bodyHtml = `
        <div class="tx-toolbar">
          <div class="d-flex flex-wrap gap-2 align-items-center">
            <label class="small text-muted" for="pay-from">From</label>
            <input id="pay-from" type="date" class="form-control" style="max-width:160px" value="${esc(uiState.fromDate)}">
            <label class="small text-muted" for="pay-to">To</label>
            <input id="pay-to" type="date" class="form-control" style="max-width:160px" value="${esc(uiState.toDate)}">
          </div>
          ${isTeacher ? `<button type="button" class="btn btn-outline-dark btn-sm" id="export-pay-csv">Export CSV</button>` : ""}
        </div>
        ${renderTable(headers, rowsHtml, "No completed payments yet.")}
      `;
    } else {
      const visibleRems =
        uiState.remTypeFilter === "all"
          ? reminders
          : reminders.filter((r) => r.type === uiState.remTypeFilter);

      const rowsHtml = visibleRems
        .map(
          (r) =>
            `<tr>` +
            `${isTeacher ? `<td>${esc(r.studentName || r.studentUid)}</td>` : ""}` +
            `<td>${esc(r.title)}</td>` +
            `<td>${esc(moneyInr(r))}</td>` +
            `<td>${esc(r.dueDate)}</td>` +
            `<td><span class="pill warn">${esc(r.type)}</span></td>` +
            `<td>${esc(r.date)}</td>` +
            `</tr>`
        )
        .join("");

      const headers = isTeacher
        ? ["Student", "Fee", "Amount", "Due date", "Reminder type", "Sent date"]
        : ["Fee", "Amount", "Due date", "Reminder type", "Sent date"];

      bodyHtml = `
        <div class="tx-toolbar">
          <select id="rem-type-filter" class="form-select" style="max-width:200px" aria-label="Filter reminder type">
            <option value="all"${uiState.remTypeFilter === "all" ? " selected" : ""}>All reminder types</option>
            <option value="upcoming_3d"${uiState.remTypeFilter === "upcoming_3d" ? " selected" : ""}>Upcoming (3 days)</option>
            <option value="due_today"${uiState.remTypeFilter === "due_today" ? " selected" : ""}>Due today</option>
            <option value="overdue_3d"${uiState.remTypeFilter === "overdue_3d" ? " selected" : ""}>Overdue (every 3 days)</option>
          </select>
          <span class="small text-muted">Daily automatic check runs at 09:00 AM IST with deduplication.</span>
        </div>
        ${renderTable(headers, rowsHtml, "No fee reminders sent yet.")}
      `;
    }

    return `
      ${getPaymentNoticeHtml()}
      ${statsHtml}
      <div class="mb-3">
        ${renderSegmentedTabs(
          [
            { id: "records", label: "Fee records" },
            { id: "payments", label: "Payment history" },
            { id: "reminders", label: "Reminders log" }
          ],
          uiState.tab,
          "fee-tab"
        )}
      </div>
      ${bodyHtml}
    `;
  },

  wire({ role, profile }, navigate) {
    el("dismiss-pay-notice")?.addEventListener("click", async () => {
      clearPaymentNotice();
      await navigate();
    });

    document.querySelectorAll(".fee-tab").forEach((b) => {
      b.addEventListener("click", async () => {
        uiState.tab = b.dataset.tab;
        await navigate();
      });
    });

    el("fee-status-filter")?.addEventListener("change", async (e) => {
      uiState.statusFilter = e.target.value;
      await navigate();
    });

    el("rem-type-filter")?.addEventListener("change", async (e) => {
      uiState.remTypeFilter = e.target.value;
      await navigate();
    });

    el("pay-from")?.addEventListener("change", async (e) => {
      uiState.fromDate = e.target.value;
      await navigate();
    });

    el("pay-to")?.addEventListener("change", async (e) => {
      uiState.toDate = e.target.value;
      await navigate();
    });

    if (role === "teacher") {
      el("add-fee")?.addEventListener("click", async () => {
        const students = await fetchRows("profiles", (q) => q.eq("role", "student").eq("active", true).order("name", {ascending: true}));
        const stuOpts = students.map((s) => ({
          value: s.id,
          label: `${s.name} (Class ${s.classId})`
        }));
        const classOpts = Array.from({ length: 10 }, (_, i) => ({
          value: i + 1,
          label: `Class ${i + 1}`
        }));

        openModal({
          title: "Create fee record",
          submitLabel: "Create fees",
          successMessage: "Fee record(s) created.",
          html:
            selectField("mode", "Assign to", [{ value: "student", label: "Single student" }, { value: "class", label: "Entire class" }], "student") +
            `<div id="fee-stu-wrap">${stuOpts.length ? selectField("studentUid", "Student", stuOpts) : '<p class="small text-danger">No active students found.</p>'}</div>` +
            `<div id="fee-cls-wrap" hidden>${selectField("classId", "Class", classOpts, 5, false)}</div>` +
            field("title", "Fee description", "text", 'maxlength="120" placeholder="January Tuition Fee"') +
            field("amountRupees", "Amount (INR)", "number", 'min="1" max="1000000" step="1" placeholder="2500"') +
            field("dueDate", "Due date", "date", "", todayIso()),
          onSubmit: async (data) => {
            const amountPaise = Math.round(Number(data.amountRupees) * 100);
            await callFn("createFeeRecords", {
              mode: data.mode,
              studentUid: data.studentUid,
              classId: Number(data.classId),
              title: data.title,
              amountPaise,
              dueDate: data.dueDate
            });
          }
        });

        el("mode")?.addEventListener("change", (e) => {
          const isClass = e.target.value === "class";
          el("fee-stu-wrap").hidden = isClass;
          el("fee-cls-wrap").hidden = !isClass;
        });
      });

      document.querySelectorAll(".btn-offline-pay").forEach((btn) => {
        btn.addEventListener("click", () => {
          openModal({
            title: `Record offline payment — ${btn.dataset.title}`,
            submitLabel: "Mark as paid",
            successMessage: "Offline payment recorded.",
            html:
              `<p class="small text-muted">Amount: <strong>${esc(btn.dataset.amt)}</strong></p>` +
              selectField("method", "Payment method", [
                { value: "cash", label: "Cash" },
                { value: "upi", label: "UPI" },
                { value: "bank_transfer", label: "Bank transfer" },
                { value: "cheque", label: "Cheque" }
              ], "cash") +
              field("reference", "Reference / Transaction ID (optional)", "text", 'maxlength="80"', "", false) +
              field("paidDate", "Payment date", "date", "", todayIso()),
            onSubmit: async (data) => {
              await callFn("recordOfflinePayment", {
                feeId: btn.dataset.id,
                method: data.method,
                reference: data.reference,
                paidDate: data.paidDate
              });
            }
          });
        });
      });

      el("run-reminders")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = "Checking...";
        try {
          const res = await callFn("triggerFeeReminders", {});
          toast(`Reminders processed: ${res.sent} sent, ${res.skipped} already sent today.`, "ok");
          await navigate();
        } catch (err) {
          toast(err?.message || "Could not run fee reminders.", "bad");
          btn.disabled = false;
          btn.textContent = "Send due reminders now";
        }
      });

      el("export-fee-csv")?.addEventListener("click", () => {
        const rows = [];
        document.querySelectorAll("#tb tr").forEach((tr) => {
          const cells = Array.from(tr.querySelectorAll("td")).slice(0, 5).map((td) => td.textContent.trim());
          if (cells.length) rows.push(cells);
        });
        if (!rows.length) {
          toast("No fee records to export.", "info");
          return;
        }
        downloadCsv(
          `tutionx_fees_${todayIso()}.csv`,
          ["Student", "Description", "Due date", "Amount", "Status"],
          rows
        );
      });

      el("export-pay-csv")?.addEventListener("click", () => {
        const rows = [];
        document.querySelectorAll("#tb tr").forEach((tr) => {
          const cells = Array.from(tr.querySelectorAll("td")).slice(0, 6).map((td) => td.textContent.trim());
          if (cells.length) rows.push(cells);
        });
        if (!rows.length) {
          toast("No payments to export.", "info");
          return;
        }
        downloadCsv(
          `tutionx_payments_${todayIso()}.csv`,
          ["Receipt #", "Student", "Description", "Amount", "Method", "Paid date"],
          rows
        );
      });
      return;
    }

    // Razorpay online payment flow
    document.querySelectorAll(".btn-pay-online").forEach((btn) => {
      btn.addEventListener("click", () => {
        openRazorpayForFee(btn.dataset.id, profile, navigate, btn);
      });
    });
  }
};
