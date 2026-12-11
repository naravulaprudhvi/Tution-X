import {joinLiveSession, loadSessions, sessionState, validateGoogleMeetUrl} from "../services/classSessions.js";
import {callFn, esc, queryTable} from "../fb.js";
import {
  confirmAction,
  el,
  emptyState,
  field,
  fmtDateTime,
  openModal,
  pageGuide,
  renderSegmentedTabs,
  renderTable,
  selectField,
  toast,
  todayIso
} from "../ui.js";

export const hostInstructions =
  "Students only see Join Class after you mark the session Live now. Click Verify Attendance after class to confirm presence.";

const uiState = {
  classFilter: "all",
  teacherTab: "upcoming",
  studentTab: "upcoming"
};

function toDateTimeLocalValue(iso) {
  const d = iso ? new Date(iso) : new Date(Date.now() + 30 * 60_000);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function showGoogleMeetLaunchFallback(result) {
  openModal({
    title: "Open Google Meet",
    submitLabel: "Done",
    successMessage: "",
    html:
      `<p class="mb-2">Your browser blocked the automatic new tab for <strong>${esc(result.title || "Live class")}</strong>.</p>` +
      `<p class="small text-muted mb-3">Tap the button below to launch Google Meet directly:</p>` +
      `<a class="btn btn-mark w-100" href="${esc(result.joinUrl)}" target="_blank" rel="noopener noreferrer">` +
      `<i class="bi bi-camera-video me-1" aria-hidden="true"></i> Open Google Meet Room</a>`,
    onSubmit: async () => {}
  });
}

export async function handleJoinSessionClick(liveClassId, triggerBtn = null) {
  if (!liveClassId) return;
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    const res = await joinLiveSession(liveClassId);
    if (res.popupBlocked) {
      showGoogleMeetLaunchFallback(res);
    } else {
      toast(
        res.attendanceStatus
          ? "Opening Google Meet. Attendance recorded as pending teacher verification."
          : "Opening Google Meet.",
        "ok"
      );
    }
    return res;
  } catch (err) {
    toast(err?.message || "Could not open Google Meet right now.", "bad");
    return null;
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

export function scheduleClass(oauthConnected = false, existing = null, existingUrl = "") {
  const isEdit = Boolean(existing);
  const classOptions = Array.from({length: 10}, (_, i) => ({
    value: i + 1,
    label: `Class ${i + 1}`
  }));

  const modeHtml = !isEdit && oauthConnected
    ? `<div class="mb-2">` +
      `<label class="form-label" for="f-creationMode">Meeting link method</label>` +
      `<select class="form-select" id="f-creationMode" name="creationMode">` +
      `<option value="manual">Paste Google Meet link manually (Recommended)</option>` +
      `<option value="google_oauth">Auto-create via connected Google account</option>` +
      `</select></div>`
    : `<input type="hidden" name="creationMode" value="manual">`;

  const urlValue = esc(existingUrl || "");
  const manualBoxHtml =
    `<div class="mb-2" id="manual-meet-box">` +
    `<div class="d-flex justify-content-between align-items-center mb-1">` +
    `<label class="form-label m-0" for="f-meetingUrl">Google Meet link${isEdit ? " (leave unchanged or paste new)" : ""}</label>` +
    `<a href="https://meet.google.com/new" target="_blank" rel="noopener noreferrer" class="small fw-semibold">` +
    `Create at meet.google.com/new <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a>` +
    `</div>` +
    `<input class="form-control" id="f-meetingUrl" name="meetingUrl" type="url" ` +
    `placeholder="https://meet.google.com/abc-defg-hij" value="${urlValue}"${isEdit ? "" : " required"}>` +
    `<div class="form-text">Only official <code>https://meet.google.com/...</code> links are accepted.</div>` +
    `</div>`;

  openModal({
    title: isEdit ? "Reschedule / Edit Live Class" : "Schedule Google Meet Class",
    submitLabel: isEdit ? "Save changes" : "Create live class",
    successMessage: isEdit ? "Live class updated and students notified." : "Google Meet class scheduled and students notified.",
    html:
      (isEdit
        ? `<div class="small text-muted mb-2">Class ${esc(existing.classId)} session</div>`
        : selectField("classId", "Class (1-10)", classOptions, 5)) +
      field("subjectName", "Subject", "text", 'maxlength="60" placeholder="Mathematics" required', existing?.subjectName || "") +
      field("title", "Topic / Title", "text", 'maxlength="120" placeholder="Linear Equations Doubt Session" required', existing?.title || "") +
      `<div class="mb-2"><label class="form-label" for="f-description">Class instructions (optional)</label>` +
      `<textarea class="form-control" id="f-description" name="description" rows="2" maxlength="600" placeholder="Keep textbook & notebook ready">${esc(existing?.description || "")}</textarea></div>` +
      `<div class="row g-2"><div class="col-sm-7">${field("scheduledAt", "Date & time", "datetime-local", "required", toDateTimeLocalValue(existing?.scheduledAt))}</div>` +
      `<div class="col-sm-5">${field("durationMinutes", "Duration (min)", "number", 'min="10" max="180" required', String(existing?.durationMinutes || 45))}</div></div>` +
      modeHtml +
      manualBoxHtml,
    onSubmit: async (data) => {
      const creationMode = data.creationMode === "google_oauth" ? "google_oauth" : "manual";
      const rawUrl = String(data.meetingUrl || "").trim();
      if (creationMode === "manual" && (!isEdit || rawUrl)) {
        const check = validateGoogleMeetUrl(rawUrl);
        if (!check.valid) throw new Error(check.error);
      }
      const schedIso = new Date(data.scheduledAt).toISOString();
      if (isEdit) {
        await callFn("updateLiveClass", {
          liveClassId: existing.id,
          subjectName: data.subjectName,
          title: data.title,
          description: data.description,
          scheduledAt: schedIso,
          durationMinutes: Number(data.durationMinutes),
          ...(rawUrl ? {meetingUrl: rawUrl} : {})
        });
      } else {
        await callFn("createLiveClass", {
          classId: Number(data.classId),
          subjectName: data.subjectName,
          title: data.title,
          description: data.description,
          scheduledAt: schedIso,
          durationMinutes: Number(data.durationMinutes),
          creationMode,
          ...(creationMode === "manual" ? {meetingUrl: rawUrl} : {})
        });
      }
    }
  });

  setTimeout(() => {
    const modeSel = el("f-creationMode");
    const box = el("manual-meet-box");
    const input = el("f-meetingUrl");
    if (modeSel && box && input) {
      modeSel.addEventListener("change", () => {
        const isAuto = modeSel.value === "google_oauth";
        box.classList.toggle("d-none", isAuto);
        input.required = !isAuto;
      });
    }
  }, 50);
}

async function openVerifyAttendanceModal(liveClassId, onDone) {
  let report;
  try {
    report = await callFn("getLiveClassAttendanceReport", {liveClassId});
  } catch (err) {
    toast(err?.message || "Could not load student join activity.", "bad");
    return;
  }

  const roster = report.roster || [];
  const defaultDate = String(report.session?.scheduledAt || "").slice(0, 10) || todayIso();

  if (!roster.length) {
    toast("No active students found in this class yet.", "info");
    return;
  }

  const rowsHtml = roster
    .map((s, idx) => {
      const clicked = s.clickCount > 0;
      const defaultStatus =
        s.attendanceStatus === "verified_present" || s.attendanceStatus === "absent"
          ? s.attendanceStatus
          : clicked
          ? "verified_present"
          : "absent";

      const clickInfo = clicked
        ? `<span class="pill warn">Clicked Join (${esc(s.clickCount)}x · ${esc(fmtDateTime(s.joinClickedAt))})</span>`
        : `<span class="small text-muted">Did not click Join</span>`;

      return (
        `<tr>` +
        `<td><strong>${esc(s.studentName)}</strong>` +
        `${s.studentCode ? `<div class="small text-muted">${esc(s.studentCode)}</div>` : ""}</td>` +
        `<td>${clickInfo}</td>` +
        `<td>` +
        `<input type="hidden" name="uid_${idx}" value="${esc(s.studentUid)}">` +
        `<input type="hidden" name="name_${idx}" value="${esc(s.studentName)}">` +
        `<select class="form-select form-select-sm" name="status_${idx}">` +
        `<option value="verified_present"${defaultStatus === "verified_present" ? " selected" : ""}>Verified Present</option>` +
        `<option value="absent"${defaultStatus === "absent" ? " selected" : ""}>Absent</option>` +
        `<option value="attendance_pending"${defaultStatus === "attendance_pending" ? " selected" : ""}>Keep Pending</option>` +
        `</select></td></tr>`
      );
    })
    .join("");

  openModal({
    title: `Verify Attendance — ${report.session?.title || "Live class"}`,
    submitLabel: "Save verified attendance",
    successMessage: "Online class attendance verified.",
    html:
      `<p class="small text-muted mb-2">Join clicks record intent only. Verify each student you observed in Google Meet.</p>` +
      `<div class="tx-table-wrap mb-3" style="max-height:320px;overflow:auto">` +
      `<table class="table table-sm align-middle mb-0"><thead><tr><th>Student</th><th>Join activity</th><th>Final status</th></tr></thead>` +
      `<tbody>${rowsHtml}</tbody></table></div>` +
      `<div class="form-check mb-2">` +
      `<input class="form-check-input" type="checkbox" id="sync-daily-att" name="syncDaily" value="1" checked>` +
      `<label class="form-check-label" for="sync-daily-att">Also update daily attendance ledger for date:</label></div>` +
      `<input class="form-control form-control-sm" type="date" name="syncDate" value="${esc(defaultDate)}" style="max-width:180px">`,
    onSubmit: async (data, formEl) => {
      const fd = new FormData(formEl);
      const entries = [];
      for (let i = 0; i < roster.length; i += 1) {
        entries.push({
          studentUid: String(fd.get(`uid_${i}`) || ""),
          studentName: String(fd.get(`name_${i}`) || ""),
          status: String(fd.get(`status_${i}`) || "absent")
        });
      }
      await callFn("verifyLiveClassAttendance", {
        liveClassId,
        entries,
        syncToDailyAttendance: Boolean(fd.get("syncDaily")),
        date: String(fd.get("syncDate") || defaultDate)
      });
      if (typeof onDone === "function") await onDone();
    }
  });
}

function renderGoogleConnectBar(oauthStatus) {
  if (!oauthStatus) return "";
  if (!oauthStatus.oauthConfigured) {
    return (
      `<div class="panel mb-3 d-flex flex-wrap justify-content-between align-items-center gap-2">` +
      `<div><strong>Google Meet ready (Manual mode)</strong>` +
      `<div class="small text-muted">Open Google Meet, create a meeting room, and paste the link when scheduling any class.</div></div>` +
      `<a class="btn btn-outline-dark btn-sm" href="https://meet.google.com/new" target="_blank" rel="noopener noreferrer">` +
      `<i class="bi bi-camera-video me-1" aria-hidden="true"></i> Open Google Meet</a>` +
      `</div>`
    );
  }
  if (oauthStatus.connected) {
    return (
      `<div class="panel mb-3 d-flex flex-wrap justify-content-between align-items-center gap-2">` +
      `<div><strong>Google Account connected</strong>` +
      `<div class="small text-muted">Signed in as ${esc(oauthStatus.googleEmail || "Google user")}. You can auto-generate or paste Google Meet links.</div></div>` +
      `<div class="d-flex gap-2">` +
      `<a class="btn btn-outline-dark btn-sm" href="https://meet.google.com/new" target="_blank" rel="noopener noreferrer">Open Google Meet</a>` +
      `<button type="button" class="btn btn-outline-danger btn-sm" id="btn-google-disconnect">Disconnect</button>` +
      `</div></div>`
    );
  }
  return (
    `<div class="panel mb-3 d-flex flex-wrap justify-content-between align-items-center gap-2">` +
    `<div><strong>Optional Google Calendar Meet sync</strong>` +
    `<div class="small text-muted">Connect a Google Workspace account to auto-create links, or keep using manual Google Meet links for free.</div></div>` +
    `<div class="d-flex gap-2">` +
    `<a class="btn btn-outline-dark btn-sm" href="https://meet.google.com/new" target="_blank" rel="noopener noreferrer">Open Google Meet</a>` +
    `<button type="button" class="btn btn-outline-primary btn-sm" id="btn-google-connect">Connect Google Account</button>` +
    `</div></div>`
  );
}

export const livePage = {
  _oauthStatus: null,
  _linkMap: new Map(),
  _sessionMap: new Map(),

  async render({role, user, profile}) {
    const isTeacher = role === "teacher";
    const cFilter = isTeacher
      ? uiState.classFilter === "all"
        ? null
        : Number(uiState.classFilter)
      : Number(profile.classId);

    if (!isTeacher && (!Number.isInteger(cFilter) || cFilter < 1 || cFilter > 10)) {
      return `${pageGuide("Live Classes", "Join Google Meet classes shared by your teacher.")}${emptyState("Your class is not assigned yet. Ask your teacher to assign your class.")}`;
    }

    const [classes, oauthStatus, teacherLinks, myJoinLogs] = await Promise.all([
      loadSessions(cFilter, {limit: 40, history: true}),
      isTeacher ? callFn("getGoogleMeetConfigStatus").catch(() => null) : null,
      isTeacher ? queryTable("live_class_links", (q) => q.limit(80)).catch(() => []) : [],
      !isTeacher
        ? queryTable("live_class_attendance", (q) => q.eq("student_uid", user.id).order("created_at", {ascending: false}).limit(40)).catch(() => [])
        : []
    ]);

    livePage._oauthStatus = oauthStatus;
    livePage._linkMap = new Map((teacherLinks || []).map((r) => [r.liveClassId, r]));
    livePage._sessionMap = new Map((classes || []).map((c) => [c.id, c]));

    if (!isTeacher && uiState.studentTab === "activity") {
      const logRows = (myJoinLogs || []).map((log) => {
        const sess = livePage._sessionMap.get(log.liveClassId);
        const title = sess?.title || "Live class";
        const subj = sess?.subjectName ? ` (${sess.subjectName})` : "";
        const pill =
          log.attendanceStatus === "verified_present"
            ? `<span class="pill ok">Verified Present</span>`
            : log.attendanceStatus === "absent"
            ? `<span class="pill bad">Absent</span>`
            : `<span class="pill warn">Pending teacher verification</span>`;
        return (
          `<tr>` +
          `<td><strong>${esc(title)}</strong><div class="small text-muted">${esc(subj)}</div></td>` +
          `<td>${log.joinClickedAt ? esc(fmtDateTime(log.joinClickedAt)) : "Not opened"}</td>` +
          `<td>${esc(log.clickCount || 0)}</td>` +
          `<td>${pill}</td>` +
          `</tr>`
        );
      }).join("");

      return (
        pageGuide("Live Classes", "Your online Google Meet schedule and join activity.") +
        renderSegmentedTabs("live-stu-tab", [
          {id: "upcoming", label: "Upcoming & Live"},
          {id: "past", label: "Past Classes"},
          {id: "activity", label: "My Join Activity"}
        ], uiState.studentTab) +
        renderTable(["Class", "First joined", "Opens", "Attendance"], logRows, "No online class join activity yet.")
      );
    }

    const filteredClasses = classes.filter((l) => {
      const {expired} = sessionState(l);
      if (isTeacher) {
        return uiState.teacherTab === "history" ? expired : !expired;
      }
      return uiState.studentTab === "past" ? expired : !expired;
    });

    const rowsHtml = filteredClasses
      .map((l) => {
        const st = sessionState(l);
        const linkRow = livePage._linkMap.get(l.id);
        const badgeCls = st.live ? "ok" : st.cancelled ? "bad" : st.expired ? "" : st.startingSoon ? "warn" : "warn";
        const badge = `<span class="pill ${badgeCls}">${esc(st.label)}</span>`;

        const actions = isTeacher
          ? `<td class="text-nowrap">` +
            (!st.completed && !st.cancelled
              ? `${l.status === "scheduled" ? `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-live-status" data-id="${esc(l.id)}" data-status="starting_soon">Starting soon</button>` : ""}` +
                `${!st.live ? `<button type="button" class="btn btn-mark btn-sm me-1 btn-live-status" data-id="${esc(l.id)}" data-status="live">Start class</button>` : ""}` +
                `${linkRow?.meetingUrl || st.url ? `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-join-live" data-id="${esc(l.id)}">Open Meet</button>` : ""}` +
                `<button type="button" class="btn btn-outline-secondary btn-sm me-1 btn-live-remind" data-id="${esc(l.id)}" title="Send push reminder">Remind</button>` +
                `<button type="button" class="btn btn-outline-secondary btn-sm me-1 btn-live-edit" data-id="${esc(l.id)}">Edit</button>` +
                `<button type="button" class="btn btn-outline-primary btn-sm me-1 btn-live-verify" data-id="${esc(l.id)}">Attendance</button>` +
                `<button type="button" class="btn btn-outline-danger btn-sm me-1 btn-live-end" data-id="${esc(l.id)}" data-title="${esc(l.title)}">End</button>` +
                `<button type="button" class="btn btn-outline-danger btn-sm btn-live-cancel" data-id="${esc(l.id)}" data-title="${esc(l.title)}">Cancel</button>`
              : `<button type="button" class="btn btn-outline-primary btn-sm me-1 btn-live-verify" data-id="${esc(l.id)}">Verify attendance</button>` +
                `<span class="small text-muted">${st.cancelled ? "Cancelled" : "Completed"}</span>`) +
            `</td>`
          : `<td>${
              st.live
                ? `<button type="button" class="btn btn-mark btn-sm btn-join-live" data-id="${esc(l.id)}"><i class="bi bi-camera-video me-1" aria-hidden="true"></i>Join Google Meet</button>`
                : `<span class="small text-muted">${st.cancelled ? (l.cancelReason ? `Cancelled: ${esc(l.cancelReason)}` : "Cancelled by teacher") : st.completed || st.expired ? "Class ended" : st.startingSoon ? "Wait for Start button" : "Not started yet"}</span>`
            }</td>`;

        return (
          `<tr>` +
          `<td><strong>${esc(l.title)}</strong><div class="small text-muted">${esc(l.subjectName || "General")} · ${esc(l.teacherName || "Teacher")}</div>` +
          `${l.description ? `<div class="small text-muted">${esc(l.description)}</div>` : ""}</td>` +
          `${isTeacher ? `<td>Class ${esc(l.classId)}</td>` : ""}` +
          `<td>${esc(fmtDateTime(l.scheduledAt))}</td>` +
          `<td>${esc(l.durationMinutes || 45)} min</td>` +
          `<td>${badge}</td>` +
          `${actions}` +
          `</tr>`
        );
      })
      .join("");

    const classOpts = [
      `<option value="all"${uiState.classFilter === "all" ? " selected" : ""}>All classes</option>`,
      ...Array.from({length: 10}, (_, i) => i + 1).map(
        (c) => `<option value="${c}"${String(uiState.classFilter) === String(c) ? " selected" : ""}>Class ${c}</option>`
      )
    ].join("");

    const toolbar = isTeacher
      ? renderGoogleConnectBar(oauthStatus) +
        `<div class="tx-toolbar">` +
        `<select id="live-class" class="form-select" style="max-width:170px" aria-label="Filter by class">${classOpts}</select>` +
        `<button type="button" class="btn btn-mark" id="add-live">Schedule Google Meet class</button>` +
        `</div>` +
        renderSegmentedTabs("live-tch-tab", [
          {id: "upcoming", label: "Active & Upcoming"},
          {id: "history", label: "Completed & Cancelled"}
        ], uiState.teacherTab)
      : pageGuide("Live Classes", "Join your online Google Meet when your teacher marks it Live now.") +
        renderSegmentedTabs("live-stu-tab", [
          {id: "upcoming", label: "Upcoming & Live"},
          {id: "past", label: "Past Classes"},
          {id: "activity", label: "My Join Activity"}
        ], uiState.studentTab);

    const headers = isTeacher
      ? ["Session", "Class", "Scheduled", "Duration", "Status", "Actions"]
      : ["Session", "Scheduled", "Duration", "Status", "Join"];

    return (
      toolbar +
      renderTable(headers, rowsHtml, "No live classes in this list.") +
      (isTeacher ? `<p class="small text-muted mt-2">${hostInstructions}</p>` : "")
    );
  },

  wire({role}, navigate) {
    const params = new URLSearchParams(window.location.search);
    const oauthRes = params.get("google_oauth");
    if (oauthRes === "connected") {
      toast("Google account connected for Meet scheduling.", "ok");
      window.history.replaceState({}, "", `${window.location.pathname}${window.location.hash || "#live"}`);
    } else if (oauthRes === "error") {
      toast("Could not connect Google account. You can continue using manual Google Meet links.", "bad");
      window.history.replaceState({}, "", `${window.location.pathname}${window.location.hash || "#live"}`);
    }

    if (role !== "teacher") {
      document.querySelectorAll("[data-tab-group='live-stu-tab']").forEach((btn) => {
        btn.addEventListener("click", async () => {
          uiState.studentTab = btn.dataset.tabId || "upcoming";
          await navigate();
        });
      });
      livePage.wireSessionActions(document, navigate);
      const timer = setTimeout(navigate, 15000);
      return () => clearTimeout(timer);
    }

    document.querySelectorAll("[data-tab-group='live-tch-tab']").forEach((btn) => {
      btn.addEventListener("click", async () => {
        uiState.teacherTab = btn.dataset.tabId || "upcoming";
        await navigate();
      });
    });

    el("live-class")?.addEventListener("change", async (e) => {
      uiState.classFilter = e.target.value;
      await navigate();
    });

    el("add-live")?.addEventListener("click", () => {
      scheduleClass(Boolean(livePage._oauthStatus?.connected));
    });

    el("btn-google-connect")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      try {
        const res = await callFn("startGoogleOAuth", {});
        if (res?.authUrl) window.location.href = res.authUrl;
      } catch (err) {
        toast(err?.message || "Google OAuth unavailable. Use manual Meet link instead.", "bad");
        e.currentTarget.disabled = false;
      }
    });

    el("btn-google-disconnect")?.addEventListener("click", async () => {
      const ok = await confirmAction({
        title: "Disconnect Google Account",
        message: "Remove saved Google OAuth tokens? Scheduled classes and manual Meet links will continue working.",
        confirmLabel: "Disconnect",
        danger: true
      });
      if (!ok) return;
      try {
        await callFn("disconnectGoogleAccount", {});
        toast("Google account disconnected.", "ok");
        await navigate();
      } catch (err) {
        toast(err?.message || "Could not disconnect Google account.", "bad");
      }
    });

    livePage.wireSessionActions(document, navigate);
  },

  wireSessionActions(root, navigate) {
    root.querySelectorAll(".btn-join-live").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await handleJoinSessionClick(btn.dataset.id, btn);
      });
    });

    root.querySelectorAll(".btn-live-status").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await callFn("updateLiveClassStatus", {
            liveClassId: btn.dataset.id,
            status: btn.dataset.status
          });
          toast(
            btn.dataset.status === "live"
              ? "Class marked Live now. Students have been notified to join."
              : "Class marked Starting soon.",
            "ok"
          );
          await navigate();
        } catch (err) {
          toast(err?.message || "Could not update class status.", "bad");
          btn.disabled = false;
        }
      });
    });

    root.querySelectorAll(".btn-live-remind").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await callFn("sendLiveClassReminder", {liveClassId: btn.dataset.id});
          toast("Reminder pushed to enrolled students.", "ok");
        } catch (err) {
          toast(err?.message || "Could not send reminder.", "bad");
        } finally {
          btn.disabled = false;
        }
      });
    });

    root.querySelectorAll(".btn-live-edit").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sess = livePage._sessionMap.get(btn.dataset.id);
        const link = livePage._linkMap.get(btn.dataset.id);
        if (sess) scheduleClass(false, sess, link?.meetingUrl || "");
      });
    });

    root.querySelectorAll(".btn-live-verify").forEach((btn) => {
      btn.addEventListener("click", () => {
        openVerifyAttendanceModal(btn.dataset.id, navigate);
      });
    });

    root.querySelectorAll(".btn-live-end").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await confirmAction({
          title: "End live class",
          message: `Mark "${btn.dataset.title}" as completed? Students will no longer be able to join.`,
          confirmLabel: "Complete class",
          danger: true
        });
        if (!ok) return;
        btn.disabled = true;
        try {
          await callFn("updateLiveClassStatus", {
            liveClassId: btn.dataset.id,
            status: "completed"
          });
          toast("Live class marked completed.", "ok");
          await navigate();
        } catch (err) {
          toast(err?.message || "Could not end class.", "bad");
          btn.disabled = false;
        }
      });
    });

    root.querySelectorAll(".btn-live-cancel").forEach((btn) => {
      btn.addEventListener("click", async () => {
        openModal({
          title: `Cancel "${btn.dataset.title}"`,
          submitLabel: "Cancel class",
          successMessage: "Class cancelled and students notified.",
          html: field("cancelReason", "Reason (optional)", "text", 'maxlength="200" placeholder="Rescheduled for tomorrow evening"'),
          onSubmit: async (data) => {
            await callFn("updateLiveClassStatus", {
              liveClassId: btn.dataset.id,
              status: "cancelled",
              cancelReason: data.cancelReason || ""
            });
          }
        });
      });
    });
  }
};
