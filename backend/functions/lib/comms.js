const crypto = require("node:crypto");
const {onCall, onRequest} = require("firebase-functions/v2/https");
const {
  db,
  HttpsError,
  opts,
  serverTimestamp,
  isPlainObject,
  parseTimestampMs,
  parseClassId,
  requireActiveUser,
  sendUserNotifications,
  notifyClass
} = require("./common");

exports.createLiveClass = onCall(opts, async (req) => {
  const {uid, profile} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {classId, subjectId, subjectName, title, scheduledAt, durationMinutes} = req.data;
  const c = parseClassId(classId);
  if (c === null) throw new HttpsError("invalid-argument", "Class must be 1-10.");

  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (cleanTitle.length < 2 || cleanTitle.length > 120) {
    throw new HttpsError("invalid-argument", "Title must be 2-120 characters.");
  }

  const schedMs = parseTimestampMs(scheduledAt);
  if (schedMs === null) {
    throw new HttpsError("invalid-argument", "Valid scheduled date/time is required.");
  }

  const dur = Number(durationMinutes || 45);
  if (!Number.isInteger(dur) || dur < 10 || dur > 180) {
    throw new HttpsError("invalid-argument", "Duration must be 10-180 minutes.");
  }

  const roomName = `tutionx-${crypto.randomBytes(16).toString("hex")}`;
  const joinUrl = `https://meet.jit.si/${roomName}`;

  const docRef = db.collection("live_classes").doc();
  await docRef.set({
    classId: c,
    subjectId: typeof subjectId === "string" ? subjectId.trim().slice(0, 128) : "",
    subjectName: typeof subjectName === "string" ? subjectName.trim().slice(0, 60) : "",
    title: cleanTitle,
    scheduledAt: new Date(schedMs).toISOString(),
    durationMinutes: dur,
    roomName,
    joinUrl,
    status: "scheduled",
    teacherUid: uid,
    teacherName: profile.name || "Teacher",
    createdAt: serverTimestamp()
  });

  await notifyClass({
    classId: c,
    type: "live_class",
    title: `Live class scheduled: ${cleanTitle}`,
    body: `Class ${c} at ${new Date(schedMs).toLocaleString("en-IN", {timeZone: "Asia/Kolkata"})}.`,
    linkHash: "#live"
  });

  return {ok: true, liveClassId: docRef.id, roomName, joinUrl};
});

exports.updateLiveClassStatus = onCall(opts, async (req) => {
  const {uid} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {liveClassId, status} = req.data;
  if (typeof liveClassId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(liveClassId)) {
    throw new HttpsError("invalid-argument", "Valid liveClassId required.");
  }
  if (!["scheduled", "live", "ended"].includes(status)) {
    throw new HttpsError("invalid-argument", "Status must be scheduled, live, or ended.");
  }

  const ref = db.doc(`live_classes/${liveClassId}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Live class not found.");
  const data = snap.data();

  const updates = {
    status,
    updatedBy: uid,
    updatedAt: serverTimestamp()
  };
  if (status === "live") updates.startedAt = serverTimestamp();
  if (status === "ended") updates.endedAt = serverTimestamp();

  await ref.update(updates);

  if (status === "live") {
    await notifyClass({
      classId: data.classId,
      type: "live_class_started",
      title: `Live now: ${data.title}`,
      body: "Your teacher started the live class. Join now.",
      linkHash: "#live"
    });
  }

  return {ok: true, status};
});

exports.createAnnouncement = onCall(opts, async (req) => {
  const {uid, profile} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {title, body, targetClassId} = req.data;
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  const cleanBody = typeof body === "string" ? body.trim() : "";
  if (cleanTitle.length < 2 || cleanTitle.length > 140 || cleanBody.length < 2 || cleanBody.length > 2000) {
    throw new HttpsError("invalid-argument", "Title (2-140) and message (2-2000) are required.");
  }

  let target = "all";
  if (targetClassId !== undefined && targetClassId !== null && targetClassId !== "all" && targetClassId !== "") {
    const c = parseClassId(targetClassId);
    if (c === null) throw new HttpsError("invalid-argument", "Target class must be All or 1-10.");
    target = c;
  }

  const docRef = db.collection("announcements").doc();
  await docRef.set({
    title: cleanTitle,
    body: cleanBody,
    targetClassId: target,
    createdBy: uid,
    createdByName: profile.name || "Teacher",
    createdAt: serverTimestamp()
  });

  await notifyClass({
    classId: target,
    type: "announcement",
    title: cleanTitle,
    body: cleanBody.slice(0, 200),
    linkHash: "#notices"
  });

  return {ok: true, id: docRef.id};
});

exports.sendChatMessage = onCall(opts, async (req) => {
  const senderRole = req.auth && req.auth.token && req.auth.token.role;
  if (senderRole !== "teacher" && senderRole !== "student") {
    throw new HttpsError("permission-denied", "Not allowed.");
  }
  const {uid, profile} = await requireActiveUser(req, senderRole);

  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid message payload.");
  }

  const {recipientUid, text} = req.data;
  if (typeof recipientUid !== "string" || !recipientUid.trim() || /\//.test(recipientUid)) {
    throw new HttpsError("invalid-argument", "Valid recipient is required.");
  }
  const cleanText = typeof text === "string" ? text.trim() : "";
  if (!cleanText || cleanText.length > 2000) {
    throw new HttpsError("invalid-argument", "Message must be 1-2000 characters.");
  }

  const recSnap = await db.doc(`users/${recipientUid.trim()}`).get();
  if (!recSnap.exists || recSnap.data().active !== true) {
    throw new HttpsError("not-found", "Recipient not found or inactive.");
  }
  const rec = recSnap.data();

  // Only teacher <-> student conversations are permitted
  if (rec.role === senderRole) {
    throw new HttpsError("permission-denied", "Chat is allowed only between a teacher and a student.");
  }

  const teacherUid = senderRole === "teacher" ? uid : recSnap.id;
  const teacherName = senderRole === "teacher" ? profile.name : rec.name;
  const studentUid = senderRole === "student" ? uid : recSnap.id;
  const studentName = senderRole === "student" ? profile.name : rec.name;
  const classId = senderRole === "student" ? profile.classId : rec.classId;
  const convId = `${teacherUid}_${studentUid}`;

  const convRef = db.doc(`conversations/${convId}`);
  const msgRef = convRef.collection("messages").doc();

  await db.runTransaction(async (t) => {
    const convSnap = await t.get(convRef);
    const prevUnread = convSnap.exists && convSnap.data().unreadBy ? convSnap.data().unreadBy : {};
    const nextUnread = {
      ...prevUnread,
      [uid]: 0,
      [recSnap.id]: Number(prevUnread[recSnap.id] || 0) + 1
    };

    t.set(
      convRef,
      {
        participants: [teacherUid, studentUid],
        teacherUid,
        teacherName: teacherName || "Teacher",
        studentUid,
        studentName: studentName || "Student",
        classId: classId || null,
        lastMessage: cleanText.slice(0, 140),
        lastSenderUid: uid,
        lastAt: serverTimestamp(),
        unreadBy: nextUnread
      },
      {merge: true}
    );

    t.set(msgRef, {
      senderUid: uid,
      senderName: profile.name || "",
      text: cleanText,
      createdAt: serverTimestamp()
    });
  });

  await sendUserNotifications({
    uids: [recSnap.id],
    type: "chat",
    title: `Message from ${profile.name || (senderRole === "teacher" ? "Teacher" : "Student")}`,
    body: cleanText.slice(0, 160),
    linkHash: "#chat"
  });

  return {ok: true, convId, messageId: msgRef.id};
});

exports.markConversationRead = onCall(opts, async (req) => {
  const role = req.auth && req.auth.token && req.auth.token.role;
  if (role !== "teacher" && role !== "student") {
    throw new HttpsError("permission-denied", "Not allowed.");
  }
  const {uid} = await requireActiveUser(req, role);
  const convId = req.data && typeof req.data.convId === "string" ? req.data.convId.trim() : "";
  if (!/^[A-Za-z0-9_-]{3,260}$/.test(convId)) {
    throw new HttpsError("invalid-argument", "Invalid conversation ID.");
  }

  const convRef = db.doc(`conversations/${convId}`);
  await db.runTransaction(async (t) => {
    const snap = await t.get(convRef);
    if (!snap.exists) return;
    const data = snap.data();
    if (!Array.isArray(data.participants) || !data.participants.includes(uid)) {
      throw new HttpsError("permission-denied", "Not a participant.");
    }
    const unreadBy = {...(data.unreadBy || {}), [uid]: 0};
    t.update(convRef, {unreadBy});
  });

  return {ok: true};
});

exports.markNotificationsRead = onCall(opts, async (req) => {
  const role = req.auth && req.auth.token && req.auth.token.role;
  if (role !== "teacher" && role !== "student") {
    throw new HttpsError("permission-denied", "Not allowed.");
  }
  const {uid} = await requireActiveUser(req, role);
  const notifId = req.data && typeof req.data.notifId === "string" ? req.data.notifId.trim() : "";

  if (notifId) {
    await db.doc(`notifications/${uid}/items/${notifId}`).update({read: true});
    return {ok: true};
  }

  const unreadSnap = await db
    .collection(`notifications/${uid}/items`)
    .where("read", "==", false)
    .limit(100)
    .get();
  const batch = db.batch();
  unreadSnap.docs.forEach((d) => batch.update(d.ref, {read: true}));
  await batch.commit();
  return {ok: true, updated: unreadSnap.size};
});

exports.listTeachersForChat = onCall(opts, async (req) => {
  const role = req.auth && req.auth.token && req.auth.token.role;
  if (role !== "teacher" && role !== "student") {
    throw new HttpsError("permission-denied", "Not allowed.");
  }
  await requireActiveUser(req, role);
  const snap = await db
    .collection("users")
    .where("role", "==", "teacher")
    .where("active", "==", true)
    .get();
  return {
    teachers: snap.docs.map((d) => ({
      uid: d.id,
      name: d.data().name || "Teacher"
    }))
  };
});

exports.healthCheck = onRequest(opts, (_req, res) => {
  res.status(200).json({
    ok: true,
    service: "tution-x",
    region: "asia-south1",
    timestamp: new Date().toISOString()
  });
});
