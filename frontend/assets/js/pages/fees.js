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
  renderBar,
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
  paymentNotice: null, // { kind: "ok" | "bad" | "info", text: string }
  feesCache: []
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

export function getFeeBalance(fee) {
  const totalPaise = Number(fee?.amountPaise || 0);
  const rawPaid = Number(fee?.paidPaise || 0);
  const paidPaise = fee?.status === "paid" ? totalPaise : Math.min(totalPaise, Math.max(0, rawPaid));
  const remainingPaise = fee?.status === "paid" || fee?.status === "refunded" ? 0 : Math.max(0, totalPaise - paidPaise);
  const pct = totalPaise > 0 ? Math.round((paidPaise / totalPaise) * 100) : 0;
  return {totalPaise, paidPaise, remainingPaise, pct};
}

let checkoutReady;
function loadCheckout() {
  if (typeof window.Razorpay === "function") return Promise.resolve();
  if (checkoutReady) return checkoutReady;
  checkoutReady = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    const fail = () => {
      script.remove();
      checkoutReady = null;
      reject(new Error("Checkout could not load. Check your connection and try again."));
    };
    script.onload = () => typeof window.Razorpay === "function" ? resolve() : fail();
    script.onerror = fail;
    document.head.append(script);
  });
  return checkoutReady;
}

export async function openPaymentAmountDialog(fee, profile, onPaid, preferredMethod = "checkout", btn = null) {
  if (paymentInFlight) {
    toast("A payment session is already open.", "info");
    return;
  }
  if (!fee || !fee.id) {
    toast("Fee record could not be loaded.", "bad");
    return;
  }
  const bal = getFeeBalance(fee);
  if (bal.remainingPaise < 100) {
    toast("No remaining balance is due on this fee record.", "info");
    return;
  }

  const maxRupees = Math.floor(bal.remainingPaise / 100);
  let chosenMethod = preferredMethod === "qr" ? "qr" : "checkout";
  let pendingLaunch = null;

  openModal({
    title: `Pay fee — ${fee.title || "Tuition Fee"}`,
    submitLabel: chosenMethod === "qr" ? "Generate UPI QR" : "Continue to Razorpay",
    successMessage: "",
    html: `
      <div class="p-3 border rounded mb-3" style="background:var(--bg)">
        <div class="row g-2 text-center small mb-2">
          <div class="col-4">
            <div class="text-muted">Total Fee</div>
            <strong>${esc(moneyInr({amountPaise: bal.totalPaise}))}</strong>
          </div>
          <div class="col-4">
            <div class="text-muted">Previously Paid</div>
            <strong class="text-success">${esc(moneyInr({amountPaise: bal.paidPaise}))}</strong>
          </div>
          <div class="col-4">
            <div class="text-muted">Remaining</div>
            <strong class="text-danger">${esc(moneyInr({amountPaise: bal.remainingPaise}))}</strong>
          </div>
        </div>
        ${renderBar(bal.pct)}
      </div>

      <label class="form-label" for="pay-rupees">Enter Payment Amount (INR)</label>
      <div class="input-group mb-2">
        <span class="input-group-text">Rs</span>
        <input id="pay-rupees" name="amountRupees" type="number" class="form-control" min="1" max="${maxRupees}" step="1" value="${maxRupees}" required>
      </div>
      <div class="small text-muted mb-3">Minimum Rs 1 · Maximum Rs ${maxRupees.toLocaleString("en-IN")} (current outstanding balance)</div>

      <div class="d-flex flex-wrap gap-2 mb-3">
        ${[25, 50, 75, 100]
          .map((pct) => `<button type="button" class="btn btn-outline-dark btn-sm tx-pct-btn" data-pct="${pct}">${pct}%</button>`)
          .join("")}
      </div>

      <div class="mb-2">
        <span class="form-label d-block">Payment method</span>
        <div class="btn-group w-100" role="group" aria-label="Payment method">
          <input type="radio" class="btn-check pay-method-radio" name="payMethod" id="pm-checkout" value="checkout" ${chosenMethod === "checkout" ? "checked" : ""}>
          <label class="btn btn-outline-dark btn-sm" for="pm-checkout">Razorpay Checkout (Card / UPI / Netbanking)</label>
          <input type="radio" class="btn-check pay-method-radio" name="payMethod" id="pm-qr" value="qr" ${chosenMethod === "qr" ? "checked" : ""}>
          <label class="btn btn-outline-dark btn-sm" for="pm-qr">Scan UPI QR</label>
        </div>
      </div>
    `,
    onSubmit: async (data) => {
      const rawRupees = Number(data.amountRupees);
      if (!Number.isInteger(rawRupees) || rawRupees < 1) {
        throw new Error("Enter a whole rupee amount of at least Rs 1.");
      }
      if (rawRupees > maxRupees) {
        throw new Error(`Amount cannot exceed remaining balance of Rs ${maxRupees.toLocaleString("en-IN")}.`);
      }
      const amountPaise = rawRupees * 100;
      pendingLaunch = {method: chosenMethod, amountPaise};
    }
  });

  document.querySelectorAll(".tx-pct-btn").forEach((b) => {
    b.addEventListener("click", () => {
      const pct = Number(b.dataset.pct);
      const val = Math.max(1, Math.min(maxRupees, Math.round((maxRupees * pct) / 100)));
      const inp = el("pay-rupees");
      if (inp) {
        inp.value = String(val);
        inp.focus();
      }
    });
  });

  document.querySelectorAll(".pay-method-radio").forEach((r) => {
    r.addEventListener("change", (e) => {
      chosenMethod = e.target.value;
      const saveBtn = el("ms");
      if (saveBtn) {
        saveBtn.textContent = chosenMethod === "qr" ? "Generate UPI QR" : "Continue to Razorpay";
      }
    });
  });

  el("m")?.addEventListener(
    "hidden.bs.modal",
    async () => {
      if (!pendingLaunch) return;
      const {method, amountPaise} = pendingLaunch;
      pendingLaunch = null;
      if (method === "qr") {
        await openRazorpayQrForFee(fee.id, profile, onPaid, btn, amountPaise);
      } else {
        await openRazorpayForFee(fee.id, profile, onPaid, btn, amountPaise);
      }
    },
    {once: true}
  );
}

export async function openRazorpayForFee(feeId, profile, onPaid, btn = null, amountPaise = null) {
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
    await loadCheckout();
    const order = await callFn("createPaymentOrder", {
      feeId,
      ...(Number.isInteger(amountPaise) ? {amountPaise} : {})
    });
    const rzp = new window.Razorpay({
      key: order.keyId,
      amount: order.amountPaise,
      currency: order.currency || "INR",
      name: "Tution X",
      description: `${order.feeTitle} (${moneyInr({amountPaise: order.amountPaise})})`,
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
          const remTxt = ver.remainingPaise > 0 ? ` Remaining balance: ${moneyInr({amountPaise: ver.remainingPaise})}.` : " Paid in full.";
          uiState.paymentNotice = {
            kind: "ok",
            text: `Payment verified (${moneyInr({amountPaise: ver.amountPaise || order.amountPaise})})! Receipt ${ver.receiptNumber || ""} · Transaction ID ${ver.paymentId || resp.razorpay_payment_id}.${remTxt}`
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

export async function openRazorpayQrForFee(feeId, profile, onPaid, btn = null, amountPaise = null) {
  if (paymentInFlight) {
    toast("A payment session is already open.", "info");
    return;
  }
  paymentInFlight = true;
  const origText = btn ? btn.textContent : "";
  let tickTimer = null;
  let pollTimer = null;
  const cleanup = () => {
    paymentInFlight = false;
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  };

  if (btn) {
    btn.disabled = true;
    btn.textContent = "Creating QR...";
  }

  try {
    const qrData = await callFn("createPaymentQr", {
      feeId,
      ...(Number.isInteger(amountPaise) ? {amountPaise} : {})
    });
    const modalEl = el("m");
    const hideModal = () => {
      cleanup();
      if (modalEl && window.bootstrap?.Modal) {
        window.bootstrap.Modal.getOrCreateInstance(modalEl).hide();
      }
    };

    const formatCountdown = (closeBySec) => {
      const rem = Math.max(0, Number(closeBySec || 0) - Math.floor(Date.now() / 1000));
      const mm = String(Math.floor(rem / 60)).padStart(2, "0");
      const ss = String(rem % 60).padStart(2, "0");
      return `${mm}:${ss}`;
    };

    const modeBadge = qrData.isTestMode
      ? `<span class="pill warn">Razorpay Test Mode</span>`
      : `<span class="pill ok">Live UPI QR (PhonePe / GPay / Paytm)</span>`;

    const testModeNote = qrData.isTestMode
      ? `<div class="p-2 border rounded small mb-3 text-start" style="background:var(--bg)">` +
        `<strong>Note about PhonePe in Test Mode:</strong> Razorpay Test Mode QR codes are sandbox placeholders without a live NPCI merchant VPA, so real UPI apps like PhonePe display <em>"Unable to scan"</em> until you switch Razorpay to Live Mode. To test UPI right now, click <strong>Open Checkout</strong> below and pay with <code>success@razorpay</code>.` +
        `</div>`
      : `<div class="small text-muted mb-3">Scan with PhonePe, Google Pay, Paytm, or any BHIM UPI app for exact amount <strong>${esc(moneyInr(qrData))}</strong>.</div>`;

    openModal({
      title: `UPI QR Payment — ${qrData.feeTitle}`,
      submitLabel: "Check payment status",
      successMessage: "",
      html: `
        <div class="text-center">
          <div class="mb-2 d-flex justify-content-center align-items-center gap-2 flex-wrap">
            ${modeBadge}
            <span class="small text-muted">Expires in <strong id="qr-countdown">${esc(formatCountdown(qrData.closeBy))}</strong></span>
          </div>
          <div class="d-inline-block p-3 bg-white border rounded mb-3">
            <img id="qr-img" src="${esc(qrData.imageUrl)}" alt="Razorpay UPI QR code for ${esc(qrData.feeTitle)}" width="248" height="248" style="max-width:100%;height:auto;display:block">
          </div>
          <div class="mb-2">
            <div class="small text-muted">Amount to pay</div>
            <strong class="fs-4">${esc(moneyInr(qrData))}</strong>
            <div class="small text-muted">${esc(qrData.studentName)} · Fee Ref: <code>${esc(feeId)}</code> · QR: <code>${esc(qrData.qrId)}</code></div>
          </div>
          ${testModeNote}
          <div id="qr-live-status" class="small mb-3" role="status" aria-live="polite">Waiting for payment confirmation...</div>
          <div class="d-flex flex-wrap justify-content-center gap-2">
            <button type="button" class="btn btn-outline-dark btn-sm" id="qr-regen-btn">Regenerate QR</button>
            <button type="button" class="btn btn-mark btn-sm" id="qr-fallback-btn">Open Checkout (Card / UPI ID)</button>
          </div>
        </div>
      `,
      onSubmit: async () => {
        const res = await callFn("checkPaymentQrStatus", {feeId, qrId: qrData.qrId});
        if (res.status === "paid" || res.status === "partially_paid") {
          const remTxt = res.remainingPaise > 0 ? ` Remaining balance: ${moneyInr({amountPaise: res.remainingPaise})}.` : " Paid in full.";
          uiState.paymentNotice = {
            kind: "ok",
            text: `UPI QR payment verified (${moneyInr({amountPaise: res.amountPaise || qrData.amountPaise})})! Receipt ${res.receiptNumber || ""} · Transaction ID ${res.paymentId || ""}.${remTxt}`
          };
          toast("Payment verified and receipt generated.", "ok");
          cleanup();
          if (onPaid) await onPaid();
          return;
        }
        if (res.status === "expired") {
          throw new Error("This QR code has expired. Click Regenerate QR to create a fresh one.");
        }
        if (res.hasAuthorizedOnly) {
          throw new Error("Payment is authorized but not captured yet. Wait a moment and check again.");
        }
        throw new Error("Payment has not completed yet. Complete the payment in your UPI app or use Checkout below.");
      }
    });

    const statusEl = el("qr-live-status");
    const countEl = el("qr-countdown");

    modalEl?.addEventListener("hidden.bs.modal", cleanup, {once: true});

    tickTimer = setInterval(() => {
      if (!countEl || !countEl.isConnected) return;
      const rem = Math.max(0, Number(qrData.closeBy || 0) - Math.floor(Date.now() / 1000));
      countEl.textContent = formatCountdown(qrData.closeBy);
      if (rem <= 0 && statusEl) {
        statusEl.textContent = "QR code expired. Click Regenerate QR for a new code.";
        clearInterval(tickTimer);
        tickTimer = null;
      }
    }, 1000);

    pollTimer = setInterval(async () => {
      try {
        const res = await callFn("checkPaymentQrStatus", {feeId, qrId: qrData.qrId});
        if (res.status === "paid" || res.status === "partially_paid") {
          const remTxt = res.remainingPaise > 0 ? ` Remaining balance: ${moneyInr({amountPaise: res.remainingPaise})}.` : " Paid in full.";
          uiState.paymentNotice = {
            kind: "ok",
            text: `UPI QR payment verified (${moneyInr({amountPaise: res.amountPaise || qrData.amountPaise})})! Receipt ${res.receiptNumber || ""} · Transaction ID ${res.paymentId || ""}.${remTxt}`
          };
          toast("Payment verified and receipt generated.", "ok");
          hideModal();
          if (onPaid) await onPaid();
        }
      } catch {
        // Silent background poll retry
      }
    }, 5000);

    el("qr-regen-btn")?.addEventListener("click", () => {
      let relaunched = false;
      modalEl?.addEventListener(
        "hidden.bs.modal",
        async () => {
          if (relaunched) return;
          relaunched = true;
          await openRazorpayQrForFee(feeId, profile, onPaid, btn, qrData.amountPaise);
        },
        {once: true}
      );
      hideModal();
    });

    el("qr-fallback-btn")?.addEventListener("click", () => {
      let switched = false;
      modalEl?.addEventListener(
        "hidden.bs.modal",
        async () => {
          if (switched) return;
          switched = true;
          await openRazorpayForFee(feeId, profile, onPaid, btn, qrData.amountPaise);
        },
        {once: true}
      );
      hideModal();
    });
  } catch (err) {
    uiState.paymentNotice = {kind: "bad", text: err?.message || "Could not create UPI QR payment."};
    toast(err?.message || "Could not create UPI QR payment.", "bad");
    cleanup();
  }
}

export const feesPage = {
  async render({role, user}) {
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

    uiState.feesCache = fees;

    const totalPaise = fees.reduce((s, f) => s + Number(f.amountPaise || 0), 0);
    const paidPaise = fees.reduce((s, f) => s + getFeeBalance(f).paidPaise, 0);
    const duePaise = Math.max(0, totalPaise - paidPaise);
    const overdueCount = fees.filter((f) => {
      const bal = getFeeBalance(f);
      return bal.remainingPaise > 0 && (f.status === "overdue" || f.dueDate < todayIso());
    }).length;

    const statsHtml = isTeacher
      ? `
        <div class="row g-3 mb-3">
          ${statCard(moneyInr({amountPaise: totalPaise}), "Total billed")}
          ${statCard(moneyInr({amountPaise: paidPaise}), "Collected")}
          ${statCard(moneyInr({amountPaise: duePaise}), "Outstanding")}
          ${statCard(overdueCount, "Overdue records")}
        </div>
      `
      : `
        ${pageGuide("Fees & Payments", "View total fees, paid amount, remaining dues, payment history, and receipts.")}
        <div class="row g-3 mb-3">
          ${statCard(moneyInr({amountPaise: totalPaise}), "Total fees")}
          ${statCard(moneyInr({amountPaise: paidPaise}), "Amount paid")}
          ${statCard(moneyInr({amountPaise: duePaise}), "Remaining amount")}
          ${statCard(duePaise === 0 ? "All paid" : overdueCount ? `${overdueCount} overdue` : "Pending", "Fee status")}
        </div>
      `;

    let bodyHtml = "";
    if (uiState.tab === "records") {
      const visibleFees =
        uiState.statusFilter === "all"
          ? fees
          : fees.filter((f) => {
              const bal = getFeeBalance(f);
              const isOverdue = bal.remainingPaise > 0 && (f.status === "overdue" || f.dueDate < todayIso());
              const effStatus =
                f.status === "paid" || bal.remainingPaise === 0
                  ? "paid"
                  : isOverdue
                    ? "overdue"
                    : bal.paidPaise > 0
                      ? "partially_paid"
                      : "pending";
              return effStatus === uiState.statusFilter;
            });

      const rowsHtml = visibleFees
        .map((f) => {
          const bal = getFeeBalance(f);
          const isPaid = f.status === "paid" || bal.remainingPaise === 0;
          const isPartial = !isPaid && f.status !== "refunded" && bal.paidPaise > 0;
          const isOverdue = !isPaid && f.status !== "refunded" && (f.status === "overdue" || f.dueDate < todayIso());
          const pillClass = isPaid ? "ok" : f.status === "refunded" ? "warn" : isOverdue ? "bad" : "warn";
          const statusLabel = isPaid
            ? "paid"
            : f.status === "refunded"
              ? "refunded"
              : isPartial
                ? isOverdue
                  ? "partial · overdue"
                  : "partially paid"
                : isOverdue
                  ? "overdue"
                  : "pending";

          const actionCell =
            isPaid
              ? `<a class="btn btn-outline-dark btn-sm" target="_blank" rel="noopener" href="receipt.html?feeId=${encodeURIComponent(f.id)}">Receipt</a>`
              : f.status === "refunded"
                ? `<span class="small text-muted">Refunded</span>`
                : isTeacher
                  ? `<button type="button" class="btn btn-outline-dark btn-sm btn-offline-pay" data-id="${esc(f.id)}" data-title="${esc(f.title)}" data-rem="${esc(bal.remainingPaise)}">Record offline</button>`
                  : `<button type="button" class="btn btn-mark btn-sm me-1 btn-pay-online" data-id="${esc(f.id)}">Pay online</button><button type="button" class="btn btn-outline-dark btn-sm btn-pay-qr" data-id="${esc(f.id)}">Scan UPI QR</button>`;

          return (
            `<tr>` +
            `${isTeacher ? `<td><strong>${esc(f.studentName || f.studentUid)}</strong><div class="small text-muted">Class ${esc(f.classId || "—")}</div></td>` : ""}` +
            `<td>${esc(f.title)}</td>` +
            `<td>${esc(f.dueDate)}</td>` +
            `<td style="min-width:150px"><strong>${esc(moneyInr({amountPaise: bal.remainingPaise}))}</strong> left<div class="small text-muted">Paid ${esc(moneyInr({amountPaise: bal.paidPaise}))} / ${esc(moneyInr({amountPaise: bal.totalPaise}))}</div>${renderBar(bal.pct)}</td>` +
            `<td><span class="pill ${pillClass}">${esc(statusLabel)}</span></td>` +
            `<td>${actionCell}</td>` +
            `</tr>`
          );
        })
        .join("");

      const headers = isTeacher
        ? ["Student", "Description", "Due date", "Balance", "Status", "Action"]
        : ["Description", "Due date", "Balance", "Status", "Action"];

      bodyHtml = `
        <div class="tx-toolbar">
          <select id="fee-status-filter" class="form-select" style="max-width:190px" aria-label="Filter fee status">
            <option value="all"${uiState.statusFilter === "all" ? " selected" : ""}>All statuses</option>
            <option value="pending"${uiState.statusFilter === "pending" ? " selected" : ""}>Pending</option>
            <option value="partially_paid"${uiState.statusFilter === "partially_paid" ? " selected" : ""}>Partially paid</option>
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
        <p class="small text-muted mt-2">Students and parents can pay any amount from Rs 1 up to the remaining balance. Verified payments update remaining dues automatically.</p>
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
            `<td><a class="btn btn-outline-dark btn-sm" target="_blank" rel="noopener" href="receipt.html?paymentId=${encodeURIComponent(p.id)}&feeId=${encodeURIComponent(p.feeId)}">Receipt</a></td>` +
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
            {id: "records", label: "Fee records"},
            {id: "payments", label: "Payment history"},
            {id: "reminders", label: "Reminders log"}
          ],
          uiState.tab,
          "fee-tab"
        )}
      </div>
      ${bodyHtml}
    `;
  },

  wire({role, profile}, navigate) {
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
        const classOpts = Array.from({length: 10}, (_, i) => ({
          value: i + 1,
          label: `Class ${i + 1}`
        }));

        openModal({
          title: "Create fee record",
          submitLabel: "Create fees",
          successMessage: "Fee record(s) created.",
          html:
            selectField("mode", "Assign to", [{value: "student", label: "Single student"}, {value: "class", label: "Entire class"}], "student") +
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
          const maxRupees = Math.max(1, Math.floor(Number(btn.dataset.rem || 0) / 100));
          openModal({
            title: `Record offline payment — ${btn.dataset.title}`,
            submitLabel: "Save payment",
            successMessage: "Offline payment recorded.",
            html:
              `<p class="small text-muted">Remaining balance: <strong>${esc(moneyInr({amountPaise: Number(btn.dataset.rem || 0)}))}</strong></p>` +
              field("amountRupees", "Amount received (INR)", "number", `min="1" max="${maxRupees}" step="1"`, String(maxRupees)) +
              selectField("method", "Payment method", [
                {value: "cash", label: "Cash"},
                {value: "upi", label: "UPI"},
                {value: "bank_transfer", label: "Bank transfer"},
                {value: "cheque", label: "Cheque"}
              ], "cash") +
              field("reference", "Reference / Transaction ID (optional)", "text", 'maxlength="80"', "", false) +
              field("paidDate", "Payment date", "date", "", todayIso()),
            onSubmit: async (data) => {
              const rupees = Number(data.amountRupees);
              if (!Number.isInteger(rupees) || rupees < 1 || rupees > maxRupees) {
                throw new Error(`Enter a whole amount between Rs 1 and Rs ${maxRupees.toLocaleString("en-IN")}.`);
              }
              await callFn("recordOfflinePayment", {
                feeId: btn.dataset.id,
                amountPaise: rupees * 100,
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
          ["Student", "Description", "Due date", "Balance", "Status"],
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

    const feeMap = new Map(uiState.feesCache.map((f) => [f.id, f]));
    document.querySelectorAll(".btn-pay-online").forEach((btn) => {
      btn.addEventListener("click", () => {
        openPaymentAmountDialog(feeMap.get(btn.dataset.id), profile, navigate, "checkout", btn);
      });
    });

    document.querySelectorAll(".btn-pay-qr").forEach((btn) => {
      btn.addEventListener("click", () => {
        openPaymentAmountDialog(feeMap.get(btn.dataset.id), profile, navigate, "qr", btn);
      });
    });
  }
};
