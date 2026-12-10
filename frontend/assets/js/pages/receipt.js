import { auth, db, esc } from "../fb.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { fmtDateTime, moneyInr } from "../ui.js";

const box = document.getElementById("receipt-box");
document.getElementById("print-receipt")?.addEventListener("click", () => window.print());

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    location.replace("index.html");
    return;
  }

  const feeId = new URLSearchParams(location.search).get("feeId");
  if (!feeId) {
    box.innerHTML = `<div class="empty">Missing receipt ID.</div>`;
    return;
  }

  try {
    const feeSnap = await getDoc(doc(db, "fee_records", feeId));
    if (!feeSnap.exists()) {
      box.innerHTML = `<div class="empty">Receipt not found or you do not have permission to view it.</div>`;
      return;
    }
    const fee = feeSnap.data();
    if (fee.status !== "paid") {
      box.innerHTML = `<div class="empty">This fee record has not been paid yet.</div>`;
      return;
    }

    box.innerHTML = `
      <div class="d-flex justify-content-between align-items-start border-bottom pb-3 mb-3">
        <div>
          <span class="brand">Tution<i>X</i></span>
          <div class="small text-muted mt-1">Official Tuition Fee Receipt</div>
        </div>
        <div class="text-end">
          <div class="small text-muted">Receipt number</div>
          <strong>${esc(fee.receiptNumber || feeId)}</strong>
        </div>
      </div>

      <dl class="row mb-4">
        <dt class="col-sm-4 text-muted">Student</dt>
        <dd class="col-sm-8"><strong>${esc(fee.studentName || fee.studentUid)}</strong></dd>

        <dt class="col-sm-4 text-muted">Class</dt>
        <dd class="col-sm-8">Class ${esc(fee.classId || "—")}</dd>

        <dt class="col-sm-4 text-muted">Fee description</dt>
        <dd class="col-sm-8">${esc(fee.title)}</dd>

        <dt class="col-sm-4 text-muted">Due date</dt>
        <dd class="col-sm-8">${esc(fee.dueDate)}</dd>

        <dt class="col-sm-4 text-muted">Amount paid</dt>
        <dd class="col-sm-8"><strong class="fs-5">${esc(moneyInr(fee))}</strong></dd>

        <dt class="col-sm-4 text-muted">Payment method</dt>
        <dd class="col-sm-8">${esc(fee.paymentMethod || "razorpay")}</dd>

        <dt class="col-sm-4 text-muted">Payment ID</dt>
        <dd class="col-sm-8"><code>${esc(fee.paymentId || "—")}</code></dd>

        <dt class="col-sm-4 text-muted">Paid on</dt>
        <dd class="col-sm-8">${esc(fee.paidDate || fmtDateTime(fee.paidAt))}</dd>
      </dl>

      <div class="border-top pt-3 small text-muted">
        Verified server-side by Tution X. Keep this receipt for your records.
      </div>
    `;
  } catch {
    box.innerHTML = `<div class="empty">Could not load receipt.</div>`;
  }
});
