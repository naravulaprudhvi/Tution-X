import {esc, getSupabase} from "../fb.js";
import {getCurrentSession} from "../services/authService.js";
import {normalizeRow} from "../services/databaseService.js";
import {fmtDateTime, moneyInr} from "../ui.js";

const box = document.getElementById("receipt-box");
document.getElementById("print-receipt")?.addEventListener("click", () => window.print());

(async () => {
  try {
    const session = await getCurrentSession();
    if (!session?.user) {
      location.replace("index.html");
      return;
    }

    const params = new URLSearchParams(location.search);
    const paymentId = params.get("paymentId");
    const feeId = params.get("feeId");
    if (!feeId && !paymentId) {
      box.innerHTML = `<div class="empty">Missing receipt ID.</div>`;
      return;
    }

    const supabase = await getSupabase();
    let payment = null;
    if (paymentId) {
      const {data: pData} = await supabase.from("fee_payments").select("*").eq("id", paymentId).maybeSingle();
      if (pData) payment = normalizeRow(pData);
    }

    const lookupFeeId = payment?.feeId || feeId;
    const {data: feeRaw, error: feeErr} = lookupFeeId
      ? await supabase.from("fee_records").select("*").eq("id", lookupFeeId).maybeSingle()
      : {data: null, error: null};

    if ((feeErr || !feeRaw) && !payment) {
      box.innerHTML = `<div class="empty">Receipt not found or you do not have permission to view it.</div>`;
      return;
    }

    const fee = feeRaw ? normalizeRow(feeRaw) : null;
    const paidAmountPaise = payment ? Number(payment.amountPaise || 0) : Number(fee?.paidPaise || fee?.amountPaise || 0);
    if (!payment && fee && fee.status !== "paid" && Number(fee.paidPaise || 0) <= 0) {
      box.innerHTML = `<div class="empty">This fee record has not been paid yet.</div>`;
      return;
    }

    const totalFeePaise = Number(fee?.amountPaise || paidAmountPaise);
    const totalPaidPaise = fee ? (fee.status === "paid" ? totalFeePaise : Number(fee.paidPaise || paidAmountPaise)) : paidAmountPaise;
    const remainingPaise = Math.max(0, totalFeePaise - totalPaidPaise);

    box.innerHTML = `
      <div class="d-flex justify-content-between align-items-start border-bottom pb-3 mb-3">
        <div>
          <span class="brand">Tution<i>X</i></span>
          <div class="small text-muted mt-1">Official Tuition Fee Receipt</div>
        </div>
        <div class="text-end">
          <div class="small text-muted">Receipt number</div>
          <strong>${esc(payment?.receiptNumber || fee?.receiptNumber || paymentId || feeId)}</strong>
        </div>
      </div>

      <dl class="row mb-4">
        <dt class="col-sm-4 text-muted">Student</dt>
        <dd class="col-sm-8"><strong>${esc(payment?.studentName || fee?.studentName || fee?.studentUid)}</strong></dd>

        <dt class="col-sm-4 text-muted">Class</dt>
        <dd class="col-sm-8">Class ${esc(payment?.classId || fee?.classId || "—")}</dd>

        <dt class="col-sm-4 text-muted">Fee description</dt>
        <dd class="col-sm-8">${esc(payment?.title || fee?.title || "Tuition Fee")}</dd>

        ${fee?.dueDate ? `<dt class="col-sm-4 text-muted">Due date</dt><dd class="col-sm-8">${esc(fee.dueDate)}</dd>` : ""}

        <dt class="col-sm-4 text-muted">Amount paid (this receipt)</dt>
        <dd class="col-sm-8"><strong class="fs-5">${esc(moneyInr({amountPaise: paidAmountPaise}))}</strong></dd>

        <dt class="col-sm-4 text-muted">Total fee / Balance</dt>
        <dd class="col-sm-8">${esc(moneyInr({amountPaise: totalFeePaise}))} total · Paid ${esc(moneyInr({amountPaise: totalPaidPaise}))} · Remaining ${esc(moneyInr({amountPaise: remainingPaise}))}</dd>

        <dt class="col-sm-4 text-muted">Payment method</dt>
        <dd class="col-sm-8">${esc(payment?.method || fee?.paymentMethod || "razorpay")}</dd>

        <dt class="col-sm-4 text-muted">Transaction ID</dt>
        <dd class="col-sm-8"><code>${esc(payment?.razorpayPaymentId || payment?.id || fee?.paymentId || "—")}</code></dd>

        <dt class="col-sm-4 text-muted">Paid on</dt>
        <dd class="col-sm-8">${esc(payment?.paidDate || fmtDateTime(payment?.paidAt) || fee?.paidDate || fmtDateTime(fee?.paidAt))}</dd>
      </dl>

      <div class="border-top pt-3 small text-muted">
        Verified server-side by Tution X. Keep this receipt for your records.
      </div>
    `;
  } catch {
    box.innerHTML = `<div class="empty">Could not load receipt.</div>`;
  }
})();
