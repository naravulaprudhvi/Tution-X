const crypto = require("node:crypto");
const {
  AppError,
  authenticateRequest,
  enforceRateLimit,
  isPlainObject,
  notifyClass,
  parseClassId,
  parseDateStr,
  parseTimestampMs,
  requireActiveTeacher,
  writeAuditLog
} = require("../common");
const {getSupabaseAdmin} = require("../supabaseAdmin");
const {
  buildGoogleAuthUrl,
  createGoogleCalendarMeetEvent,
  decryptToken,
  encryptToken,
  exchangeCodeForTokens,
  fetchGoogleUserEmail,
  isGoogleOAuthConfigured,
  refreshGoogleAccessToken,
  validateGoogleMeetUrl,
  verifyOAuthState
} = require("../services/googleMeet");

const TERMINAL_STATUSES = new Set(["completed", "ended", "cancelled"]);
const ALLOWED_STATUSES = new Set(["scheduled", "starting_soon", "live", "completed", "ended", "cancelled"]);

function formatIst(tsMs) {
  return new Date(tsMs).toLocaleString("en-IN", {timeZone: "Asia/Kolkata"});
}

async function ensureNoTeacherOverlap(supabase, {teacherUid, startMs, endMs, excludeClassId = null}) {
  const {data: rows, error} = await supabase
    .from("live_classes")
    .select("id, class_id, title, scheduled_at, end_at, duration_minutes, status")
    .eq("teacher_uid", teacherUid)
    .in("status", ["scheduled", "starting_soon", "live"]);

  if (error) throw new AppError(500, "internal", "Could not verify teacher schedule availability.");

  for (const row of rows || []) {
    if (excludeClassId && row.id === excludeClassId) continue;
    const rowStart = Date.parse(row.scheduled_at);
    if (!Number.isFinite(rowStart)) continue;
    const rowEnd = row.end_at
      ? Date.parse(row.end_at)
      : rowStart + Math.max(10, Number(row.duration_minutes || 45)) * 60_000;
    if (startMs < rowEnd && rowStart < endMs) {
      throw new AppError(
        409,
        "already-exists",
        `Schedule conflict with "${row.title}" (Class ${row.class_id} at ${formatIst(rowStart)}). Choose another time.`
      );
    }
  }
}

async function resolveSessionMeetingUrl(supabase, liveClassRow) {
  const {data: linkRow} = await supabase
    .from("live_class_links")
    .select("meeting_url, meeting_code")
    .eq("live_class_id", liveClassRow.id)
    .maybeSingle();

  const rawUrl = linkRow?.meeting_url || liveClassRow.join_url || "";
  if (!rawUrl) return null;
  return validateGoogleMeetUrl(rawUrl);
}

async function getValidTeacherGoogleAccessToken(supabase, teacherUid) {
  if (!isGoogleOAuthConfigured()) {
    throw new AppError(
      503,
      "failed-precondition",
      "Optional Google OAuth is not configured on the server. Paste a Google Meet link manually."
    );
  }

  const {data: integration, error} = await supabase
    .from("teacher_integrations")
    .select("*")
    .eq("teacher_uid", teacherUid)
    .eq("provider", "google_meet")
    .eq("status", "connected")
    .maybeSingle();

  if (error) throw new AppError(500, "internal", "Could not read Google connection status.");
  if (!integration) {
    throw new AppError(400, "failed-precondition", "Connect your Google account first or paste a Google Meet link manually.");
  }

  const expMs = integration.token_expires_at ? Date.parse(integration.token_expires_at) : 0;
  let accessToken = integration.encrypted_access_token ? decryptToken(integration.encrypted_access_token) : "";

  if (!accessToken || !expMs || Date.now() > expMs - 120_000) {
    const refreshToken = integration.encrypted_refresh_token ? decryptToken(integration.encrypted_refresh_token) : "";
    if (!refreshToken) {
      throw new AppError(401, "failed-precondition", "Google refresh token missing. Reconnect your Google account.");
    }
    const refreshed = await refreshGoogleAccessToken(refreshToken);
    accessToken = refreshed.access_token;
    const nextExpiry = new Date(Date.now() + Number(refreshed.expires_in || 3600) * 1000).toISOString();
    await supabase
      .from("teacher_integrations")
      .update({
        encrypted_access_token: encryptToken(accessToken),
        token_expires_at: nextExpiry,
        last_error: ""
      })
      .eq("id", integration.id);
  }

  return {accessToken, email: integration.google_email || ""};
}

async function createLiveClass(req, body) {
  const {uid, profile} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid request payload.");

  const {
    classId,
    subjectId,
    subjectName,
    title,
    description,
    scheduledAt,
    durationMinutes,
    meetingUrl,
    creationMode
  } = body;

  const c = parseClassId(classId);
  if (c === null) throw new AppError(400, "invalid-argument", "Class must be 1-10.");

  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (cleanTitle.length < 2 || cleanTitle.length > 120) {
    throw new AppError(400, "invalid-argument", "Title must be 2-120 characters.");
  }

  const cleanSubject = typeof subjectName === "string" ? subjectName.trim().slice(0, 60) : "";
  const cleanDescription = typeof description === "string" ? description.trim().slice(0, 600) : "";

  const schedMs = parseTimestampMs(scheduledAt);
  if (schedMs === null) throw new AppError(400, "invalid-argument", "Valid scheduled date/time required.");
  if (schedMs < Date.now() - 24 * 60 * 60_000) {
    throw new AppError(400, "invalid-argument", "Scheduled time cannot be more than 24 hours in the past.");
  }

  const dur = Number(durationMinutes || 45);
  if (!Number.isInteger(dur) || dur < 10 || dur > 180) {
    throw new AppError(400, "invalid-argument", "Duration must be 10-180 minutes.");
  }
  const endMs = schedMs + dur * 60_000;

  const supabase = getSupabaseAdmin();
  await ensureNoTeacherOverlap(supabase, {teacherUid: uid, startMs: schedMs, endMs});

  let validated;
  let googleEventId = "";
  let googleSpaceName = "";

  if (creationMode === "google_oauth") {
    const {accessToken} = await getValidTeacherGoogleAccessToken(supabase, uid);
    const created = await createGoogleCalendarMeetEvent({
      accessToken,
      title: cleanTitle,
      description: cleanDescription,
      scheduledAt: schedMs,
      endAt: endMs,
      classId: c
    });
    validated = {
      canonicalUrl: created.meetingUrl,
      meetingCode: created.meetingCode
    };
    googleEventId = created.googleEventId;
    googleSpaceName = created.googleSpaceName;
  } else {
    validated = validateGoogleMeetUrl(meetingUrl);
  }

  const id = crypto.randomBytes(12).toString("hex");
  const {error} = await supabase.from("live_classes").insert({
    id,
    class_id: c,
    subject_id: typeof subjectId === "string" ? subjectId.trim().slice(0, 128) : "",
    subject_name: cleanSubject,
    title: cleanTitle,
    description: cleanDescription,
    scheduled_at: new Date(schedMs).toISOString(),
    end_at: new Date(endMs).toISOString(),
    duration_minutes: dur,
    meeting_provider: "google_meet",
    google_event_id: googleEventId,
    google_space_name: googleSpaceName,
    room_name: "",
    join_url: "", // Stored privately in live_class_links (teacher-only RLS) until class is live
    status: "scheduled",
    teacher_uid: uid,
    teacher_name: profile.name || "Teacher"
  });
  if (error) throw new AppError(500, "internal", "Could not create live class.");

  const {error: linkError} = await supabase.from("live_class_links").upsert({
    live_class_id: id,
    meeting_url: validated.canonicalUrl,
    meeting_code: validated.meetingCode,
    created_by: uid
  }, {onConflict: "live_class_id"});
  if (linkError) {
    await supabase.from("live_classes").delete().eq("id", id);
    throw new AppError(500, "internal", "Could not secure Google Meet link.");
  }

  await writeAuditLog("createLiveClass", uid, id, {
    classId: c,
    meetingProvider: "google_meet",
    creationMode: creationMode === "google_oauth" ? "google_oauth" : "manual"
  });

  await notifyClass({
    classId: c,
    type: "live_class_scheduled",
    title: `Live class scheduled: ${cleanTitle}`,
    body: `Class ${c}${cleanSubject ? ` (${cleanSubject})` : ""} on ${formatIst(schedMs)} via Google Meet.`,
    linkHash: "#live",
    eventKey: `live_sched_${id}`
  });

  return {
    ok: true,
    liveClassId: id,
    meetingProvider: "google_meet",
    meetingCode: validated.meetingCode,
    joinUrl: validated.canonicalUrl
  };
}

async function updateLiveClass(req, body) {
  const {uid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid payload.");

  const {liveClassId, title, subjectName, description, scheduledAt, durationMinutes, meetingUrl} = body;
  if (typeof liveClassId !== "string" || !liveClassId.trim()) {
    throw new AppError(400, "invalid-argument", "liveClassId is required.");
  }

  const supabase = getSupabaseAdmin();
  const {data: existing, error: readErr} = await supabase
    .from("live_classes")
    .select("*")
    .eq("id", liveClassId.trim())
    .maybeSingle();

  if (readErr) throw new AppError(500, "internal", "Could not load live class.");
  if (!existing) throw new AppError(404, "not-found", "Live class not found.");
  if (TERMINAL_STATUSES.has(existing.status)) {
    throw new AppError(409, "failed-precondition", "Completed or cancelled classes cannot be edited.");
  }

  const updates = {};
  if (typeof title === "string") {
    const clean = title.trim();
    if (clean.length < 2 || clean.length > 120) {
      throw new AppError(400, "invalid-argument", "Title must be 2-120 characters.");
    }
    updates.title = clean;
  }
  if (typeof subjectName === "string") {
    updates.subject_name = subjectName.trim().slice(0, 60);
  }
  if (typeof description === "string") {
    updates.description = description.trim().slice(0, 600);
  }

  const nextSchedMs = scheduledAt !== undefined ? parseTimestampMs(scheduledAt) : Date.parse(existing.scheduled_at);
  if (!Number.isFinite(nextSchedMs)) throw new AppError(400, "invalid-argument", "Valid scheduled date/time required.");

  const nextDur = durationMinutes !== undefined ? Number(durationMinutes) : Number(existing.duration_minutes || 45);
  if (!Number.isInteger(nextDur) || nextDur < 10 || nextDur > 180) {
    throw new AppError(400, "invalid-argument", "Duration must be 10-180 minutes.");
  }
  const nextEndMs = nextSchedMs + nextDur * 60_000;

  await ensureNoTeacherOverlap(supabase, {
    teacherUid: existing.teacher_uid || uid,
    startMs: nextSchedMs,
    endMs: nextEndMs,
    excludeClassId: existing.id
  });

  const scheduleChanged =
    nextSchedMs !== Date.parse(existing.scheduled_at) ||
    nextDur !== Number(existing.duration_minutes || 45);

  updates.scheduled_at = new Date(nextSchedMs).toISOString();
  updates.end_at = new Date(nextEndMs).toISOString();
  updates.duration_minutes = nextDur;

  let nextValidated = null;
  if (typeof meetingUrl === "string" && meetingUrl.trim()) {
    nextValidated = validateGoogleMeetUrl(meetingUrl);
  }

  const {error: updErr} = await supabase.from("live_classes").update(updates).eq("id", existing.id);
  if (updErr) throw new AppError(500, "internal", "Could not update live class.");

  if (nextValidated) {
    const {error: linkErr} = await supabase.from("live_class_links").upsert({
      live_class_id: existing.id,
      meeting_url: nextValidated.canonicalUrl,
      meeting_code: nextValidated.meetingCode,
      created_by: uid
    }, {onConflict: "live_class_id"});
    if (linkErr) throw new AppError(500, "internal", "Could not update Google Meet link.");
  }

  await writeAuditLog("updateLiveClass", uid, existing.id, {
    classId: existing.class_id,
    scheduleChanged,
    linkUpdated: Boolean(nextValidated)
  });

  if (scheduleChanged || nextValidated) {
    const displayTitle = updates.title || existing.title;
    await notifyClass({
      classId: existing.class_id,
      type: "live_class_rescheduled",
      title: `Class rescheduled: ${displayTitle}`,
      body: `Updated time: ${formatIst(nextSchedMs)} (${nextDur} min).`,
      linkHash: "#live",
      eventKey: `live_resched_${existing.id}_${nextSchedMs}`
    });
  }

  return {ok: true, liveClassId: existing.id};
}

async function updateLiveClassStatus(req, body) {
  const {uid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid payload.");

  const {liveClassId, status: rawStatus, cancelReason} = body;
  if (typeof liveClassId !== "string" || !liveClassId.trim() || !ALLOWED_STATUSES.has(rawStatus)) {
    throw new AppError(400, "invalid-argument", "Valid liveClassId and status required.");
  }

  const nextStatus = rawStatus === "ended" ? "completed" : rawStatus;

  const supabase = getSupabaseAdmin();
  const {data: existing, error: readError} = await supabase
    .from("live_classes")
    .select("*")
    .eq("id", liveClassId.trim())
    .maybeSingle();

  if (readError) throw new AppError(500, "internal", "Could not load class status.");
  if (!existing) throw new AppError(404, "not-found", "Live class not found.");
  if (existing.status === nextStatus) return {ok: true, status: nextStatus};
  if (TERMINAL_STATUSES.has(existing.status)) {
    throw new AppError(409, "failed-precondition", "Completed or cancelled classes cannot change status.");
  }

  if (nextStatus === "starting_soon" || nextStatus === "live") {
    const validLink = await resolveSessionMeetingUrl(supabase, existing);
    if (!validLink) {
      throw new AppError(400, "failed-precondition", "Add a valid Google Meet link before starting this class.");
    }
  }

  const updates = {status: nextStatus};
  const nowIso = new Date().toISOString();
  if (nextStatus === "live") updates.started_at = nowIso;
  if (nextStatus === "completed") updates.ended_at = nowIso;
  if (nextStatus === "cancelled") {
    updates.cancelled_at = nowIso;
    updates.cancel_reason = typeof cancelReason === "string" ? cancelReason.trim().slice(0, 240) : "";
  }

  const {data: changed, error} = await supabase
    .from("live_classes")
    .update(updates)
    .eq("id", existing.id)
    .eq("status", existing.status)
    .select("id")
    .maybeSingle();

  if (error) throw new AppError(500, "internal", "Could not save class status.");
  if (!changed) throw new AppError(409, "failed-precondition", "Class status changed. Refresh and try again.");

  await writeAuditLog("updateLiveClassStatus", uid, existing.id, {
    fromStatus: existing.status,
    toStatus: nextStatus
  });

  if (nextStatus === "starting_soon") {
    await notifyClass({
      classId: existing.class_id,
      type: "live_class_starting_soon",
      title: `Starting soon: ${existing.title}`,
      body: `Get ready for Class ${existing.class_id}. Your teacher will open Google Meet shortly.`,
      linkHash: "#live",
      eventKey: `live_soon_${existing.id}`
    });
  } else if (nextStatus === "live") {
    await notifyClass({
      classId: existing.class_id,
      type: "live_class_started",
      title: `Live now: ${existing.title}`,
      body: "Your teacher started the Google Meet class. Tap Join Class.",
      linkHash: "#live",
      eventKey: `live_start_${existing.id}`
    });
  } else if (nextStatus === "cancelled") {
    await notifyClass({
      classId: existing.class_id,
      type: "live_class_cancelled",
      title: `Class cancelled: ${existing.title}`,
      body: updates.cancel_reason ? `Cancelled: ${updates.cancel_reason}` : `Class ${existing.class_id} session was cancelled by your teacher.`,
      linkHash: "#live",
      eventKey: `live_cancel_${existing.id}`
    });
  }

  return {ok: true, status: nextStatus};
}

async function requestJoinLiveClass(req, body) {
  const {uid, profile} = await authenticateRequest(req, ["teacher", "student"]);
  const role = profile.role;
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid payload.");

  const {liveClassId} = body;
  if (typeof liveClassId !== "string" || !liveClassId.trim()) {
    throw new AppError(400, "invalid-argument", "liveClassId is required.");
  }

  await enforceRateLimit("live_join", uid, 30, 60_000);

  const supabase = getSupabaseAdmin();
  const {data: session, error: readErr} = await supabase
    .from("live_classes")
    .select("*")
    .eq("id", liveClassId.trim())
    .maybeSingle();

  if (readErr) throw new AppError(500, "internal", "Could not verify live class.");
  if (!session) throw new AppError(404, "not-found", "Live class not found.");

  if (role === "student") {
    if (Number(profile.class_id) !== Number(session.class_id)) {
      throw new AppError(403, "permission-denied", "You can only join live classes assigned to your class.");
    }
    if (session.status === "cancelled") {
      throw new AppError(409, "failed-precondition", "This class has been cancelled.");
    }
    if (session.status === "completed" || session.status === "ended") {
      throw new AppError(409, "failed-precondition", "This class has already ended.");
    }
    if (session.status !== "live") {
      throw new AppError(409, "failed-precondition", "Your teacher has not started this Google Meet class yet.");
    }
  } else if (TERMINAL_STATUSES.has(session.status)) {
    throw new AppError(409, "failed-precondition", "Completed or cancelled classes cannot be opened.");
  }

  const validated = await resolveSessionMeetingUrl(supabase, session);
  if (!validated) {
    throw new AppError(404, "not-found", "Google Meet link is not available for this class.");
  }

  let attendanceStatus = null;
  const nowIso = new Date().toISOString();

  if (role === "student") {
    const {data: existingLog} = await supabase
      .from("live_class_attendance")
      .select("*")
      .eq("live_class_id", session.id)
      .eq("student_uid", uid)
      .maybeSingle();

    attendanceStatus = existingLog?.attendance_status || "attendance_pending";
    const nextClicks = Number(existingLog?.click_count || 0) + 1;

    await supabase.from("live_class_attendance").upsert({
      ...(existingLog?.id ? {id: existingLog.id} : {}),
      live_class_id: session.id,
      class_id: session.class_id,
      student_uid: uid,
      student_name: profile.name || "Student",
      join_clicked_at: existingLog?.join_clicked_at || nowIso,
      last_clicked_at: nowIso,
      click_count: nextClicks,
      attendance_status: attendanceStatus
    }, {onConflict: "live_class_id,student_uid"});
  }

  await writeAuditLog("requestJoinLiveClass", uid, session.id, {
    role,
    classId: session.class_id
  });

  return {
    ok: true,
    liveClassId: session.id,
    joinUrl: validated.canonicalUrl,
    meetingCode: validated.meetingCode,
    status: session.status,
    title: session.title,
    subjectName: session.subject_name,
    attendanceStatus,
    openedAt: nowIso
  };
}

async function dispatchReminderForSession(supabase, session, reminderType, sentByUid = null) {
  const {data: existing} = await supabase
    .from("class_reminders")
    .select("id")
    .eq("live_class_id", session.id)
    .eq("reminder_type", reminderType)
    .maybeSingle();

  if (existing && reminderType !== "manual") {
    return {sent: false, duplicate: true};
  }

  const timeText = formatIst(Date.parse(session.scheduled_at));
  const label =
    reminderType === "5m"
      ? "Class starts in 5 minutes"
      : reminderType === "15m"
      ? "Class starts in 15 minutes"
      : "Class reminder";

  const delivery = await notifyClass({
    classId: session.class_id,
    type: "live_class_reminder",
    title: `${label}: ${session.title}`,
    body: `Class ${session.class_id} (${session.subject_name || "Live class"}) at ${timeText}.`,
    linkHash: "#live",
    eventKey:
      reminderType === "manual"
        ? `live_rem_manual_${session.id}_${Date.now()}`
        : `live_rem_${reminderType}_${session.id}`
  });

  if (reminderType !== "manual") {
    await supabase.from("class_reminders").insert({
      live_class_id: session.id,
      reminder_type: reminderType,
      sent_by: sentByUid,
      recipient_count: Number(delivery?.recipientCount || 0)
    });
  }

  return {sent: true, duplicate: false, recipientCount: Number(delivery?.recipientCount || 0)};
}

async function sendLiveClassReminder(req, body) {
  const {uid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid payload.");

  const {liveClassId} = body;
  if (typeof liveClassId !== "string" || !liveClassId.trim()) {
    throw new AppError(400, "invalid-argument", "liveClassId is required.");
  }

  await enforceRateLimit("live_reminder", uid, 15, 60_000);

  const supabase = getSupabaseAdmin();
  const {data: session, error} = await supabase
    .from("live_classes")
    .select("*")
    .eq("id", liveClassId.trim())
    .maybeSingle();

  if (error) throw new AppError(500, "internal", "Could not load live class.");
  if (!session) throw new AppError(404, "not-found", "Live class not found.");
  if (TERMINAL_STATUSES.has(session.status)) {
    throw new AppError(409, "failed-precondition", "Cannot send reminders for completed or cancelled classes.");
  }

  const res = await dispatchReminderForSession(supabase, session, "manual", uid);
  await writeAuditLog("sendLiveClassReminder", uid, session.id, {classId: session.class_id});
  return {ok: true, ...res};
}

async function runClassRemindersCron(nowMs = Date.now()) {
  const supabase = getSupabaseAdmin();
  const minIso = new Date(nowMs - 2 * 60_000).toISOString();
  const maxIso = new Date(nowMs + 16 * 60_000).toISOString();

  const {data: upcoming, error} = await supabase
    .from("live_classes")
    .select("*")
    .in("status", ["scheduled", "starting_soon"])
    .gte("scheduled_at", minIso)
    .lte("scheduled_at", maxIso);

  if (error) throw new AppError(500, "internal", "Could not scan upcoming live classes.");

  let sent15m = 0;
  let sent5m = 0;

  for (const session of upcoming || []) {
    const minsUntil = (Date.parse(session.scheduled_at) - nowMs) / 60_000;
    if (minsUntil <= 6 && minsUntil >= -2) {
      const r = await dispatchReminderForSession(supabase, session, "5m", null);
      if (r.sent) sent5m += 1;
    } else if (minsUntil <= 16 && minsUntil > 6) {
      const r = await dispatchReminderForSession(supabase, session, "15m", null);
      if (r.sent) sent15m += 1;
    }
  }

  return {scanned: (upcoming || []).length, sent15m, sent5m};
}

async function getLiveClassAttendanceReport(req, body) {
  await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid payload.");

  const {liveClassId} = body;
  if (typeof liveClassId !== "string" || !liveClassId.trim()) {
    throw new AppError(400, "invalid-argument", "liveClassId is required.");
  }

  const supabase = getSupabaseAdmin();
  const {data: session, error: sessErr} = await supabase
    .from("live_classes")
    .select("*")
    .eq("id", liveClassId.trim())
    .maybeSingle();

  if (sessErr) throw new AppError(500, "internal", "Could not load live class.");
  if (!session) throw new AppError(404, "not-found", "Live class not found.");

  const [{data: students}, {data: logs}] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, name, student_id")
      .eq("role", "student")
      .eq("class_id", session.class_id)
      .eq("active", true),
    supabase
      .from("live_class_attendance")
      .select("*")
      .eq("live_class_id", session.id)
  ]);

  const logByUid = new Map((logs || []).map((r) => [r.student_uid, r]));
  const roster = (students || []).map((stu) => {
    const log = logByUid.get(stu.id);
    return {
      studentUid: stu.id,
      studentName: stu.name || log?.student_name || "Student",
      studentCode: stu.student_id || "",
      joinClickedAt: log?.join_clicked_at || null,
      lastClickedAt: log?.last_clicked_at || null,
      clickCount: Number(log?.click_count || 0),
      attendanceStatus: log?.attendance_status || "not_clicked",
      verifiedAt: log?.verified_at || null,
      syncedDate: log?.synced_date || null,
      note: log?.note || ""
    };
  });

  return {
    ok: true,
    session: {
      id: session.id,
      classId: session.class_id,
      title: session.title,
      subjectName: session.subject_name,
      scheduledAt: session.scheduled_at,
      status: session.status
    },
    roster
  };
}

async function verifyLiveClassAttendance(req, body) {
  const {uid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid payload.");

  const {liveClassId, entries, syncToDailyAttendance, date} = body;
  if (typeof liveClassId !== "string" || !liveClassId.trim() || !Array.isArray(entries) || entries.length === 0 || entries.length > 200) {
    throw new AppError(400, "invalid-argument", "liveClassId and attendance entries required.");
  }

  const supabase = getSupabaseAdmin();
  const {data: session, error: readErr} = await supabase
    .from("live_classes")
    .select("*")
    .eq("id", liveClassId.trim())
    .maybeSingle();

  if (readErr) throw new AppError(500, "internal", "Could not load live class.");
  if (!session) throw new AppError(404, "not-found", "Live class not found.");

  const cleanDate = syncToDailyAttendance
    ? parseDateStr(date || String(session.scheduled_at || "").slice(0, 10))
    : null;
  if (syncToDailyAttendance && !cleanDate) {
    throw new AppError(400, "invalid-argument", "Valid date (YYYY-MM-DD) required to sync daily attendance.");
  }

  const nowIso = new Date().toISOString();
  const validStatuses = new Set(["verified_present", "absent", "attendance_pending"]);
  const liveUpserts = [];
  const dailyUpserts = [];

  for (const entry of entries) {
    if (!isPlainObject(entry) || typeof entry.studentUid !== "string" || !validStatuses.has(entry.status)) {
      throw new AppError(400, "invalid-argument", "Invalid student attendance verification entry.");
    }
    const studentUid = entry.studentUid.trim();
    const studentName = typeof entry.studentName === "string" ? entry.studentName.trim().slice(0, 80) : "";
    const note = typeof entry.note === "string" ? entry.note.trim().slice(0, 200) : "";

    liveUpserts.push({
      live_class_id: session.id,
      class_id: session.class_id,
      student_uid: studentUid,
      student_name: studentName,
      attendance_status: entry.status,
      verified_by: uid,
      verified_at: nowIso,
      synced_date: cleanDate || null,
      note
    });

    if (syncToDailyAttendance && (entry.status === "verified_present" || entry.status === "absent")) {
      dailyUpserts.push({
        id: `${session.class_id}_${cleanDate}_${studentUid}`,
        class_id: session.class_id,
        date: cleanDate,
        student_uid: studentUid,
        student_name: studentName,
        status: entry.status === "verified_present" ? "present" : "absent",
        note: note || `Online class (${session.title})`,
        marked_by: uid,
        updated_by: uid
      });
    }
  }

  const {error: liveAttErr} = await supabase
    .from("live_class_attendance")
    .upsert(liveUpserts, {onConflict: "live_class_id,student_uid"});
  if (liveAttErr) throw new AppError(500, "internal", "Could not save live class verification.");

  if (dailyUpserts.length) {
    const {error: dailyErr} = await supabase.from("attendance").upsert(dailyUpserts);
    if (dailyErr) throw new AppError(500, "internal", "Verified status saved, but failed to sync daily attendance.");
  }

  await writeAuditLog("verifyLiveClassAttendance", uid, session.id, {
    count: entries.length,
    syncedToDaily: Boolean(syncToDailyAttendance),
    syncedDate: cleanDate
  });

  return {
    ok: true,
    verifiedCount: entries.length,
    syncedCount: dailyUpserts.length,
    syncedDate: cleanDate
  };
}

async function getGoogleMeetConfigStatus(req) {
  const {uid} = await requireActiveTeacher(req);
  const configured = isGoogleOAuthConfigured();
  const supabase = getSupabaseAdmin();

  const {data: integration} = await supabase
    .from("teacher_integrations")
    .select("google_email, status, last_error, updated_at")
    .eq("teacher_uid", uid)
    .eq("provider", "google_meet")
    .maybeSingle();

  return {
    ok: true,
    oauthConfigured: configured,
    connected: Boolean(integration && integration.status === "connected"),
    googleEmail: integration?.google_email || "",
    status: integration?.status || "disconnected",
    lastError: integration?.last_error || "",
    manualSupported: true
  };
}

async function startGoogleOAuth(req) {
  const {uid} = await requireActiveTeacher(req);
  const proto = String(req.headers["x-forwarded-proto"] || "https");
  const host = String(req.headers.host || "");
  const requestOrigin = host ? `${proto}://${host}` : undefined;
  const {authUrl} = buildGoogleAuthUrl({teacherUid: uid, requestOrigin});
  return {ok: true, authUrl};
}

async function handleGoogleOAuthCallback(urlObj) {
  const errorParam = urlObj.searchParams.get("error");
  if (errorParam) {
    return {ok: false, reason: "access_denied"};
  }

  const code = urlObj.searchParams.get("code") || "";
  const state = urlObj.searchParams.get("state") || "";
  if (!code || !state) {
    return {ok: false, reason: "missing_params"};
  }

  const parsed = verifyOAuthState(state);
  const tokens = await exchangeCodeForTokens({code, redirectUri: parsed.redirectUri});
  const googleEmail = await fetchGoogleUserEmail(tokens.access_token);

  const supabase = getSupabaseAdmin();
  const {data: existing} = await supabase
    .from("teacher_integrations")
    .select("encrypted_refresh_token")
    .eq("teacher_uid", parsed.teacherUid)
    .eq("provider", "google_meet")
    .maybeSingle();

  const encryptedRefresh = tokens.refresh_token
    ? encryptToken(tokens.refresh_token)
    : existing?.encrypted_refresh_token || "";

  const tokenExpiresAt = new Date(Date.now() + Number(tokens.expires_in || 3600) * 1000).toISOString();

  await supabase.from("teacher_integrations").upsert({
    teacher_uid: parsed.teacherUid,
    provider: "google_meet",
    google_email: googleEmail,
    encrypted_access_token: encryptToken(tokens.access_token),
    encrypted_refresh_token: encryptedRefresh,
    token_expires_at: tokenExpiresAt,
    scopes: String(tokens.scope || ""),
    status: "connected",
    last_error: ""
  }, {onConflict: "teacher_uid,provider"});

  await writeAuditLog("connectGoogleAccount", parsed.teacherUid, "google_meet", {googleEmail});
  return {ok: true, googleEmail};
}

async function disconnectGoogleAccount(req) {
  const {uid} = await requireActiveTeacher(req);
  const supabase = getSupabaseAdmin();
  await supabase
    .from("teacher_integrations")
    .update({
      status: "disconnected",
      encrypted_access_token: "",
      encrypted_refresh_token: "",
      google_email: "",
      last_error: ""
    })
    .eq("teacher_uid", uid)
    .eq("provider", "google_meet");

  await writeAuditLog("disconnectGoogleAccount", uid, "google_meet", {});
  return {ok: true, connected: false};
}

module.exports = {
  createLiveClass,
  updateLiveClass,
  updateLiveClassStatus,
  requestJoinLiveClass,
  sendLiveClassReminder,
  runClassRemindersCron,
  getLiveClassAttendanceReport,
  verifyLiveClassAttendance,
  getGoogleMeetConfigStatus,
  startGoogleOAuth,
  handleGoogleOAuthCallback,
  disconnectGoogleAccount
};
