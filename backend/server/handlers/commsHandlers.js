const crypto = require("node:crypto");
const {
  AppError,
  authenticateRequest,
  isPlainObject,
  notifyClass,
  parseClassId,
  parseTimestampMs,
  requireActiveTeacher,
  sendUserNotifications
} = require("../common");
const {getSupabaseAdmin} = require("../supabaseAdmin");

async function createLiveClass(req, body) {
  const {uid, profile} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid request payload.");

  const {classId, subjectId, subjectName, title, scheduledAt, durationMinutes} = body;
  const c = parseClassId(classId);
  if (c === null) throw new AppError(400, "invalid-argument", "Class must be 1-10.");

  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (cleanTitle.length < 2 || cleanTitle.length > 120) {
    throw new AppError(400, "invalid-argument", "Title must be 2-120 characters.");
  }

  const schedMs = parseTimestampMs(scheduledAt);
  if (schedMs === null) throw new AppError(400, "invalid-argument", "Valid scheduled date/time required.");

  const dur = Number(durationMinutes || 45);
  if (!Number.isInteger(dur) || dur < 10 || dur > 180) {
    throw new AppError(400, "invalid-argument", "Duration must be 10-180 minutes.");
  }

  const id = crypto.randomBytes(12).toString("hex");
  const roomName = `tutionx-${crypto.randomBytes(16).toString("hex")}`;
  const joinUrl = `https://meet.jit.si/${roomName}`;

  const supabase = getSupabaseAdmin();
  const {error} = await supabase.from("live_classes").insert({
    id,
    class_id: c,
    subject_id: typeof subjectId === "string" ? subjectId.trim().slice(0, 128) : "",
    subject_name: typeof subjectName === "string" ? subjectName.trim().slice(0, 60) : "",
    title: cleanTitle,
    scheduled_at: new Date(schedMs).toISOString(),
    duration_minutes: dur,
    room_name: roomName,
    join_url: joinUrl,
    status: "scheduled",
    teacher_uid: uid,
    teacher_name: profile.name || "Teacher"
  });
  if (error) throw new AppError(500, "internal", "Could not create live class.");

  await notifyClass({
    classId: c,
    type: "live_class",
    title: `Live class scheduled: ${cleanTitle}`,
    body: `Class ${c} at ${new Date(schedMs).toLocaleString("en-IN", {timeZone: "Asia/Kolkata"})}.`,
    linkHash: "#live",
    eventKey: `live_sched_${id}`
  });

  return {ok: true, liveClassId: id, roomName, joinUrl};
}

async function updateLiveClassStatus(req, body) {
  await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid payload.");

  const {liveClassId, status} = body;
  if (typeof liveClassId !== "string" || !liveClassId.trim() || !["scheduled", "live", "ended"].includes(status)) {
    throw new AppError(400, "invalid-argument", "Valid liveClassId and status required.");
  }

  const supabase = getSupabaseAdmin();
  const {data: existing, error: readError} = await supabase.from("live_classes").select("*").eq("id", liveClassId.trim()).maybeSingle();
  if (readError) throw new AppError(500, "internal", "Could not load class status.");
  if (!existing) throw new AppError(404, "not-found", "Live class not found.");
  if (existing.status === status) return {ok: true, status};
  if (existing.status === "ended") throw new AppError(409, "failed-precondition", "This class has ended.");

  const updates = {status};
  if (status === "live") updates.started_at = new Date().toISOString();
  if (status === "ended") updates.ended_at = new Date().toISOString();

  const {data: changed, error} = await supabase.from("live_classes").update(updates)
    .eq("id", existing.id).eq("status", existing.status).select("id").maybeSingle();
  if (error) throw new AppError(500, "internal", "Could not save class status.");
  if (!changed) throw new AppError(409, "failed-precondition", "Class status changed. Refresh and try again.");

  if (status === "live") {
    await notifyClass({
      classId: existing.class_id,
      type: "live_class_started",
      title: `Live now: ${existing.title}`,
      body: "Your teacher started the live class. Join now.",
      linkHash: "#live",
      eventKey: `live_start_${existing.id}`
    });
  }

  return {ok: true, status};
}

async function createAnnouncement(req, body) {
  const {uid, profile} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid payload.");

  const {title, body: textBody, targetClassId} = body;
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  const cleanBody = typeof textBody === "string" ? textBody.trim() : "";
  if (cleanTitle.length < 2 || cleanTitle.length > 140 || cleanBody.length < 2 || cleanBody.length > 2000) {
    throw new AppError(400, "invalid-argument", "Title (2-140) and message (2-2000) required.");
  }

  let target = "all";
  if (targetClassId !== undefined && targetClassId !== null && targetClassId !== "all" && targetClassId !== "") {
    const c = parseClassId(targetClassId);
    if (c === null) throw new AppError(400, "invalid-argument", "Target class must be All or 1-10.");
    target = String(c);
  }

  const id = crypto.randomBytes(12).toString("hex");
  const supabase = getSupabaseAdmin();
  const {error} = await supabase.from("announcements").insert({
    id,
    title: cleanTitle,
    body: cleanBody,
    target_class_id: target,
    created_by: uid,
    created_by_name: profile.name || "Teacher"
  });
  if (error) throw new AppError(500, "internal", "Could not publish announcement.");

  await notifyClass({
    classId: target === "all" ? "all" : Number(target),
    type: "announcement",
    title: cleanTitle,
    body: cleanBody.slice(0, 200),
    linkHash: "#home",
    eventKey: `notice_${id}`
  });

  return {ok: true, id};
}

async function sendChatMessage(req, body) {
  const {uid, profile} = await authenticateRequest(req, ["teacher", "student", "admin"]);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid payload.");

  const {recipientUid, text} = body;
  if (typeof recipientUid !== "string" || !recipientUid.trim()) {
    throw new AppError(400, "invalid-argument", "Valid recipient is required.");
  }
  const cleanText = typeof text === "string" ? text.trim() : "";
  if (!cleanText || cleanText.length > 2000) {
    throw new AppError(400, "invalid-argument", "Message must be 1-2000 characters.");
  }

  const supabase = getSupabaseAdmin();
  const {data: rec} = await supabase
    .from("profiles")
    .select("id, name, role, class_id, active")
    .eq("id", recipientUid.trim())
    .maybeSingle();

  if (!rec || rec.active !== true) throw new AppError(404, "not-found", "Recipient not found or inactive.");
  const senderIsTeacher = profile.role === "teacher" || profile.role === "admin";
  const recIsTeacher = rec.role === "teacher" || rec.role === "admin";
  if (senderIsTeacher === recIsTeacher) {
    throw new AppError(403, "permission-denied", "Chat is allowed only between a teacher and a student.");
  }

  const teacherUid = senderIsTeacher ? uid : rec.id;
  const teacherName = senderIsTeacher ? profile.name : rec.name;
  const studentUid = senderIsTeacher ? rec.id : uid;
  const studentName = senderIsTeacher ? rec.name : profile.name;
  const classId = senderIsTeacher ? rec.class_id : profile.class_id;
  const convId = `${teacherUid}_${studentUid}`;

  const {data: curConv} = await supabase.from("conversations").select("*").eq("id", convId).maybeSingle();
  const nextUnreadTeacher = senderIsTeacher ? 0 : Number(curConv?.unread_teacher || 0) + 1;
  const nextUnreadStudent = senderIsTeacher ? Number(curConv?.unread_student || 0) + 1 : 0;

  await supabase.from("conversations").upsert({
    id: convId,
    teacher_uid: teacherUid,
    teacher_name: teacherName || "Teacher",
    student_uid: studentUid,
    student_name: studentName || "Student",
    class_id: classId || null,
    last_message: cleanText.slice(0, 140),
    last_sender_uid: uid,
    last_at: new Date().toISOString(),
    unread_teacher: nextUnreadTeacher,
    unread_student: nextUnreadStudent
  });

  const {data: insertedMsg, error: msgErr} = await supabase
    .from("messages")
    .insert({
      conversation_id: convId,
      sender_uid: uid,
      sender_name: profile.name || "",
      text: cleanText
    })
    .select("id")
    .single();
  if (msgErr) throw new AppError(500, "internal", "Could not send message.");

  await sendUserNotifications({
    uids: [rec.id],
    type: "chat",
    title: `Message from ${profile.name || (senderIsTeacher ? "Teacher" : "Student")}`,
    body: cleanText.slice(0, 160),
    linkHash: "#chat"
  });

  return {ok: true, convId, messageId: insertedMsg.id};
}

async function markConversationRead(req, body) {
  const {uid, profile} = await authenticateRequest(req, ["teacher", "student", "admin"]);
  const convId = body && typeof body.convId === "string" ? body.convId.trim() : "";
  if (!convId) throw new AppError(400, "invalid-argument", "Invalid conversation ID.");

  const supabase = getSupabaseAdmin();
  const {data: conv} = await supabase.from("conversations").select("*").eq("id", convId).maybeSingle();
  if (!conv) return {ok: true};
  if (conv.teacher_uid !== uid && conv.student_uid !== uid) {
    throw new AppError(403, "permission-denied", "Not a participant.");
  }

  const col = profile.role === "student" ? "unread_student" : "unread_teacher";
  await supabase.from("conversations").update({[col]: 0}).eq("id", convId);
  return {ok: true};
}

async function markNotificationsRead(req, body) {
  const {uid} = await authenticateRequest(req, ["teacher", "student", "parent", "admin"]);
  const notifId = body && typeof body.notifId === "string" ? body.notifId.trim() : "";
  const supabase = getSupabaseAdmin();

  if (notifId) {
    await supabase.from("notifications").update({read: true}).eq("id", notifId).eq("user_id", uid);
    return {ok: true};
  }

  const {data} = await supabase
    .from("notifications")
    .update({read: true})
    .eq("user_id", uid)
    .eq("read", false)
    .select("id");

  return {ok: true, updated: (data || []).length};
}

async function listTeachersForChat(req) {
  await authenticateRequest(req, ["teacher", "student", "parent", "admin"]);
  const supabase = getSupabaseAdmin();
  const {data} = await supabase
    .from("profiles")
    .select("id, name")
    .in("role", ["teacher", "admin"])
    .eq("active", true);

  return {
    teachers: (data || []).map((t) => ({uid: t.id, name: t.name || "Teacher"}))
  };
}

async function updateNotificationPreferences(req, body) {
  const {uid} = await authenticateRequest(req, ["teacher", "student", "parent", "admin"]);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid preferences payload.");

  const allowedCols = [
    "push_enabled",
    "attendance_alerts",
    "fee_reminders",
    "assignment_updates",
    "quiz_updates",
    "announcements",
    "chat_messages",
    "timetable_changes"
  ];
  const updates = {user_id: uid};
  for (const col of allowedCols) {
    if (typeof body[col] === "boolean") updates[col] = body[col];
  }
  if (typeof body.onesignal_subscription_id === "string") {
    updates.onesignal_subscription_id = body.onesignal_subscription_id.trim().slice(0, 128);
  }

  const supabase = getSupabaseAdmin();
  await supabase.from("notification_preferences").upsert(updates, {onConflict: "user_id"});
  return {ok: true};
}

module.exports = {
  createLiveClass,
  updateLiveClassStatus,
  createAnnouncement,
  sendChatMessage,
  markConversationRead,
  markNotificationsRead,
  listTeachersForChat,
  updateNotificationPreferences
};
