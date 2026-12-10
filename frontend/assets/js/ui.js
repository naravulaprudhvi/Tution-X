import { db, esc } from "./fb.js";
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  query,
  startAfter
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const el = (id) => document.getElementById(id);

let modalInstance = null;
let confirmInstance = null;
let currentOnSave = null;
let currentSuccessMsg = "";
let currentOnDone = null;

export function initModal(onDoneCallback) {
  const modalEl = el("m");
  if (!modalEl || modalInstance) return;
  modalInstance = new bootstrap.Modal(modalEl);
  currentOnDone = onDoneCallback;

  el("mf")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const saveBtn = el("ms");
    const errEl = el("me");
    errEl.textContent = "";
    saveBtn.disabled = true;
    const origText = saveBtn.textContent;
    saveBtn.textContent = "Saving...";
    try {
      const formData = Object.fromEntries(new FormData(el("mf")));
      if (currentOnSave) {
        await currentOnSave(formData, el("mf"));
      }
      modalInstance.hide();
      if (currentSuccessMsg) {
        toast(currentSuccessMsg, "ok");
      }
      if (currentOnDone) {
        await currentOnDone();
      }
    } catch (err) {
      errEl.textContent = err?.message || "Could not save. Check your inputs and try again.";
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = origText;
    }
  });
}

export function openModal({ title, html, onSubmit, submitLabel = "Save", successMessage = "Saved." }) {
  if (!modalInstance) initModal();
  el("mt").textContent = title;
  el("mb").innerHTML = html;
  el("me").textContent = "";
  el("ms").textContent = submitLabel;
  currentOnSave = onSubmit;
  currentSuccessMsg = successMessage;
  modalInstance.show();
}

export function confirmAction({ title = "Confirm action", message, confirmLabel = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    const cmEl = el("confirm-modal");
    if (!cmEl) {
      resolve(false);
      return;
    }
    if (!confirmInstance) confirmInstance = new bootstrap.Modal(cmEl);
    el("cm-title").textContent = title;
    el("cm-body").textContent = message;
    const okBtn = el("cm-ok");
    okBtn.textContent = confirmLabel;
    okBtn.className = danger ? "btn btn-danger" : "btn btn-mark";

    let settled = false;
    const cleanup = () => {
      okBtn.removeEventListener("click", onConfirm);
      cmEl.removeEventListener("hidden.bs.modal", onHide);
    };
    const onConfirm = () => {
      settled = true;
      cleanup();
      confirmInstance.hide();
      resolve(true);
    };
    const onHide = () => {
      cleanup();
      if (!settled) resolve(false);
    };

    okBtn.addEventListener("click", onConfirm);
    cmEl.addEventListener("hidden.bs.modal", onHide);
    confirmInstance.show();
  });
}

export function toast(message, kind = "info") {
  const stack = el("toast-stack");
  if (!stack) return;
  const item = document.createElement("div");
  item.className = `tx-toast ${kind === "ok" ? "ok" : kind === "bad" ? "bad" : ""}`;
  item.setAttribute("role", "status");

  const span = document.createElement("span");
  span.textContent = message;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Dismiss notification");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", () => item.remove());

  item.append(span, closeBtn);
  stack.appendChild(item);

  setTimeout(() => {
    if (item.isConnected) item.remove();
  }, 4500);
}

export const field = (name, label, type = "text", attrs = "", value = "", required = true) =>
  `<label class="form-label" for="${esc(name)}">${esc(label)}</label>` +
  `<input class="form-control mb-3" id="${esc(name)}" name="${esc(name)}" type="${esc(type)}" value="${esc(value)}" ${required ? "required" : ""} ${attrs}>`;

export const selectField = (name, label, options, selectedValue = "", required = true) => {
  const optsHtml = options
    .map((opt) => {
      const val = typeof opt === "object" ? opt.value : opt;
      const text = typeof opt === "object" ? opt.label : opt;
      const sel = String(val) === String(selectedValue) ? "selected" : "";
      return `<option value="${esc(val)}" ${sel}>${esc(text)}</option>`;
    })
    .join("");
  return (
    `<label class="form-label" for="${esc(name)}">${esc(label)}</label>` +
    `<select class="form-select mb-3" id="${esc(name)}" name="${esc(name)}" ${required ? "required" : ""}>${optsHtml}</select>`
  );
};

export const textareaField = (name, label, value = "", attrs = "", required = true) =>
  `<label class="form-label" for="${esc(name)}">${esc(label)}</label>` +
  `<textarea class="form-control mb-3" id="${esc(name)}" name="${esc(name)}" rows="3" ${required ? "required" : ""} ${attrs}>${esc(value)}</textarea>`;

export const emptyState = (message, extraHtml = "", icon = "bi-inbox") =>
  `<div class="empty">` +
  `<div class="tx-empty-icon"><i class="bi ${esc(icon)}" aria-hidden="true"></i></div>` +
  `<div>${esc(message)}</div>` +
  `${extraHtml ? `<div class="mt-2">${extraHtml}</div>` : ""}` +
  `</div>`;

export const renderLoading = (message = "Loading...") =>
  `<div class="empty">` +
  `<div class="spinner-border spinner-border-sm text-primary mb-2" role="status" aria-hidden="true"></div>` +
  `<div>${esc(message)}</div>` +
  `</div>`;

export function renderSegmentedTabs(tabs, activeId, btnClass = "tx-tab-btn") {
  return (
    `<div class="tx-tabs" role="tablist">` +
    tabs
      .map(
        (t) =>
          `<button type="button" role="tab" aria-selected="${t.id === activeId ? "true" : "false"}" class="tx-tab-btn ${btnClass}${t.id === activeId ? " on" : ""}" data-tab="${esc(t.id)}">${esc(t.label)}</button>`
      )
      .join("") +
    `</div>`
  );
}

export const statCard = (value, label) =>
  `<div class="col-6 col-lg-3"><div class="stat"><b>${esc(value)}</b><span>${esc(label)}</span></div></div>`;

export function renderTable(headers, rowsHtml, emptyMsg, tbodyId = "tb") {
  if (!rowsHtml) {
    return `<div class="tbl">${emptyState(emptyMsg)}</div>`;
  }
  const ths = headers.map((h) => `<th>${esc(h)}</th>`).join("");
  return `<div class="tbl table-responsive"><table class="table m-0"><thead><tr>${ths}</tr></thead><tbody id="${esc(tbodyId)}">${rowsHtml}</tbody></table></div>`;
}

export function renderBar(pct) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(pct || 0))));
  return `<div class="tx-bar-track" aria-label="${clamped}%"><div class="tx-bar-fill" style="width:${clamped}%"></div></div>`;
}

export function moneyInr(amountOrRecord) {
  let rupees = 0;
  if (typeof amountOrRecord === "object" && amountOrRecord !== null) {
    if (typeof amountOrRecord.amountPaise === "number") {
      rupees = amountOrRecord.amountPaise / 100;
    } else {
      rupees = Number(amountOrRecord.amount || 0);
    }
  } else {
    rupees = Number(amountOrRecord || 0);
  }
  return "Rs " + rupees.toLocaleString("en-IN");
}

export function toMs(val) {
  if (val === undefined || val === null || val === "") return null;
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (typeof val === "number" && Number.isFinite(val)) return val;
  const parsed = Date.parse(val);
  return Number.isFinite(parsed) ? parsed : null;
}

export function toLocalInputValue(val) {
  const ms = toMs(val);
  if (ms === null) return "";
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtDate(val) {
  if (!val) return "—";
  const d = typeof val?.toDate === "function" ? val.toDate() : new Date(val);
  if (!Number.isFinite(d.getTime())) return String(val);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function fmtDateTime(val) {
  if (!val) return "—";
  const d = typeof val?.toDate === "function" ? val.toDate() : new Date(val);
  if (!Number.isFinite(d.getTime())) return String(val);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function downloadCsv(filename, headers, rows) {
  const neutralize = (cell) => {
    const s = String(cell ?? "");
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const csv = [headers.map(neutralize).join(",")]
    .concat(rows.map((r) => r.map(neutralize).join(",")))
    .join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function fetchRows(colName, ...constraints) {
  const segments = [colName];
  while (typeof constraints[0] === "string") {
    segments.push(constraints.shift());
  }
  const snap = await getDocs(query(collection(db, ...segments), ...constraints));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function fetchPaginated(colName, baseConstraints, pageSize = 20, cursorDoc = null) {
  const constraints = [...baseConstraints];
  if (cursorDoc) constraints.push(startAfter(cursorDoc));
  constraints.push(limit(pageSize + 1));
  const snap = await getDocs(query(collection(db, colName), ...constraints));
  const hasMore = snap.docs.length > pageSize;
  const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
  return {
    rows: docs.map((d) => ({ id: d.id, ...d.data() })),
    lastDoc: docs.length ? docs[docs.length - 1] : null,
    hasMore
  };
}

export async function fetchCount(colName, ...constraints) {
  const snap = await getCountFromServer(query(collection(db, colName), ...constraints));
  return snap.data().count;
}

export async function settledFetch(label, promise, fallback, errorsList) {
  try {
    return await promise;
  } catch (err) {
    console.warn(`Section fetch failed (${label}):`, err);
    if (Array.isArray(errorsList)) {
      errorsList.push({ label, error: err });
    }
    return fallback;
  }
}

export function pageGuide(title, description, helpHref = "", helpLabel = "Help") {
  return (
    `<div class="tx-guide">` +
    `<div><strong class="me-2">${esc(title)}</strong><span class="text-muted">${esc(description)}</span></div>` +
    (helpHref
      ? `<a class="btn btn-outline-dark btn-sm text-nowrap" href="${esc(helpHref)}"><i class="bi bi-question-circle me-1" aria-hidden="true"></i>${esc(helpLabel)}</a>`
      : "") +
    `</div>`
  );
}

export function renderErrorPanel(
  message = "We couldn't load your learning information. Your account is safe. Please try again.",
  { title = "Something went wrong", showRetry = true, showSignOut = false, showHome = false } = {}
) {
  return `
    <div class="panel text-center py-5 px-3">
      <div class="tx-empty-icon text-danger mb-2"><i class="bi bi-exclamation-circle" aria-hidden="true"></i></div>
      <h2 class="h5 mb-2">${esc(title)}</h2>
      <p class="small text-muted mb-3 mx-auto" style="max-width:46ch">${esc(message)}</p>
      <div class="d-flex flex-wrap justify-content-center gap-2">
        ${showRetry ? `<button type="button" class="btn btn-mark" id="tx-retry-btn">Try again</button>` : ""}
        ${showHome ? `<a class="btn btn-outline-dark" href="#home">Go to Home</a>` : ""}
        ${showSignOut ? `<button type="button" class="btn btn-outline-secondary" id="tx-relogin-btn">Sign in again</button>` : ""}
      </div>
    </div>
  `;
}

const ONBOARDING_STEPS = [
  {
    title: "Welcome! Start learning from Home.",
    body: "Your Home screen shows your next class, pending homework, upcoming quiz, new notes, and announcements."
  },
  {
    title: "Join live classes and check your schedule.",
    body: "Use Join Class or Live Classes when your teacher starts a session, and Class Schedule for daily timings."
  },
  {
    title: "Complete My Homework & Practice Quizzes.",
    body: "Open My Homework to send your answers or notebook photos, and Practice Quiz to test what you learned."
  },
  {
    title: "Family Information is in one quiet place.",
    body: "Parents can check attendance, academic progress, fees, receipts, and teacher updates anytime from Family Information."
  }
];

let onboardModal = null;

export function showStudentOnboarding(uid, { force = false } = {}) {
  const storageKey = uid ? `tx_onboarded_${uid}` : "tx_onboarded";
  if (!force) {
    try {
      if (localStorage.getItem(storageKey) === "1") return;
    } catch {
      // ignore storage access issues
    }
  }

  let modalEl = el("tx-onboard-modal");
  if (!modalEl) {
    document.body.insertAdjacentHTML(
      "beforeend",
      `
        <div class="modal fade" id="tx-onboard-modal" tabindex="-1" aria-labelledby="ob-title" aria-hidden="true">
          <div class="modal-dialog modal-dialog-centered">
            <div class="modal-content">
              <div class="modal-header">
                <div>
                  <div class="small text-muted" id="ob-step-label">Step 1 of 5</div>
                  <h2 class="h5 modal-title m-0" id="ob-title"></h2>
                </div>
                <button type="button" class="btn-close" id="ob-close" aria-label="Skip introduction"></button>
              </div>
              <div class="modal-body">
                <p id="ob-body" class="mb-3"></p>
                <div class="tx-step-dots" id="ob-dots" aria-hidden="true"></div>
              </div>
              <div class="modal-footer justify-content-between">
                <button type="button" class="btn btn-outline-secondary btn-sm" id="ob-skip">Skip introduction</button>
                <div class="d-flex gap-2">
                  <button type="button" class="btn btn-outline-dark btn-sm" id="ob-prev">Previous</button>
                  <button type="button" class="btn btn-mark btn-sm" id="ob-next">Next</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `
    );
    modalEl = el("tx-onboard-modal");
    onboardModal = new bootstrap.Modal(modalEl);
  }

  let stepIdx = 0;
  const markDone = () => {
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      // ignore storage errors
    }
    onboardModal?.hide();
  };

  const renderStep = () => {
    const step = ONBOARDING_STEPS[stepIdx];
    el("ob-step-label").textContent = `Step ${stepIdx + 1} of ${ONBOARDING_STEPS.length}`;
    el("ob-title").textContent = step.title;
    el("ob-body").textContent = step.body;
    el("ob-dots").innerHTML = ONBOARDING_STEPS.map(
      (_, i) => `<span class="tx-step-dot ${i <= stepIdx ? "on" : ""}"></span>`
    ).join("");
    el("ob-prev").disabled = stepIdx === 0;
    el("ob-next").textContent = stepIdx === ONBOARDING_STEPS.length - 1 ? "Finish" : "Next";
  };

  el("ob-prev").onclick = () => {
    if (stepIdx > 0) {
      stepIdx -= 1;
      renderStep();
    }
  };
  el("ob-next").onclick = () => {
    if (stepIdx < ONBOARDING_STEPS.length - 1) {
      stepIdx += 1;
      renderStep();
    } else {
      markDone();
    }
  };
  el("ob-skip").onclick = markDone;
  el("ob-close").onclick = markDone;

  renderStep();
  onboardModal?.show();
}
