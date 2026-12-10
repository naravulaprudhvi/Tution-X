const {onCall} = require("firebase-functions/v2/https");
const {
  admin,
  db,
  logger,
  HttpsError,
  opts,
  serverTimestamp,
  isPlainObject,
  parseClassId,
  parsePhoneE164,
  getClientIp,
  enforceRateLimit,
  requireRole,
  requireActiveUser
} = require("./common");

const sanitizeSubjects = (raw) => {
  if (!Array.isArray(raw)) return [];
  const clean = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const s = item.trim();
      if (s && s.length <= 60 && !clean.includes(s)) clean.push(s);
    }
    if (clean.length >= 20) break;
  }
  return clean;
};

exports.createStudent = onCall(opts, async (req) => {
  requireRole(req, "teacher");

  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {name, email, classId, password, phoneNumber, subjects} = req.data;
  const cleanName = typeof name === "string" ? name.trim() : "";
  if (cleanName.length < 2 || cleanName.length > 80 || /[\x00-\x1f\x7f]/.test(cleanName)) {
    throw new HttpsError("invalid-argument", "Enter a valid name (2-80 characters).");
  }

  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!cleanEmail || cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new HttpsError("invalid-argument", "Enter a valid email.");
  }

  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    throw new HttpsError("invalid-argument", "Password needs 8-128 characters.");
  }

  const c = parseClassId(classId);
  if (c === null) {
    throw new HttpsError("invalid-argument", "Class must be an integer from 1 to 10.");
  }

  const cleanPhone = parsePhoneE164(phoneNumber);
  if (cleanPhone === null) {
    throw new HttpsError(
      "invalid-argument",
      "Enter a valid phone number in E.164 format (e.g. +919876543210)."
    );
  }

  const cleanSubjects = sanitizeSubjects(subjects);

  let u;
  try {
    u = await admin.auth().createUser({
      email: cleanEmail,
      password,
      displayName: cleanName,
      ...(cleanPhone ? {phoneNumber: cleanPhone} : {})
    });
  } catch (err) {
    const code = err && err.code;
    if (code === "auth/email-already-exists") {
      throw new HttpsError("already-exists", "An account with this email already exists.");
    }
    if (code === "auth/phone-number-already-exists") {
      throw new HttpsError("already-exists", "An account with this phone number already exists.");
    }
    if (code === "auth/invalid-email") {
      throw new HttpsError("invalid-argument", "Enter a valid email.");
    }
    if (code === "auth/invalid-phone-number") {
      throw new HttpsError(
        "invalid-argument",
        "Enter a valid phone number in E.164 format (e.g. +919876543210)."
      );
    }
    if (code === "auth/invalid-password") {
      throw new HttpsError("invalid-argument", "Password needs 8+ characters.");
    }
    logger.error("createStudent auth.createUser failed", {code, message: err && err.message});
    throw new HttpsError("internal", "Could not create student account. Please try again.");
  }

  try {
    await admin.auth().setCustomUserClaims(u.uid, {role: "student", classId: c});

    const batch = db.batch();
    batch.set(db.doc(`users/${u.uid}`), {
      name: cleanName,
      email: cleanEmail,
      phoneNumber: cleanPhone || null,
      studentId: `TX-STU-${u.uid.slice(0, 6).toUpperCase()}`,
      classId: c,
      subjects: cleanSubjects,
      role: "student",
      active: true,
      createdBy: req.auth.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    batch.set(db.collection("audit_logs").doc(), {
      action: "createStudent",
      by: req.auth.uid,
      target: u.uid,
      classId: c,
      hasPhone: Boolean(cleanPhone),
      at: serverTimestamp()
    });
    await batch.commit();
  } catch (err) {
    logger.error("createStudent post-create failed; rolling back Auth user", {
      uid: u.uid,
      message: err && err.message
    });
    try {
      await admin.auth().deleteUser(u.uid);
    } catch (rollbackErr) {
      logger.error("createStudent Auth rollback failed", {
        uid: u.uid,
        message: rollbackErr && rollbackErr.message
      });
    }
    throw new HttpsError("internal", "Could not finish creating student account. Please try again.");
  }

  return {uid: u.uid};
});

exports.updateStudent = onCall(opts, async (req) => {
  await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {uid, name, classId, phoneNumber, subjects, guardianName, guardianPhone} = req.data;
  if (typeof uid !== "string" || !uid.trim() || /\//.test(uid)) {
    throw new HttpsError("invalid-argument", "Valid student UID is required.");
  }

  const userRef = db.doc(`users/${uid.trim()}`);
  const snap = await userRef.get();
  if (!snap.exists || snap.data().role !== "student") {
    throw new HttpsError("not-found", "Student not found.");
  }

  const existing = snap.data();
  const cleanName = typeof name === "string" ? name.trim() : existing.name;
  if (cleanName.length < 2 || cleanName.length > 80 || /[\x00-\x1f\x7f]/.test(cleanName)) {
    throw new HttpsError("invalid-argument", "Enter a valid name (2-80 characters).");
  }

  const c = classId !== undefined ? parseClassId(classId) : existing.classId;
  if (c === null) {
    throw new HttpsError("invalid-argument", "Class must be an integer from 1 to 10.");
  }

  const cleanPhone =
    phoneNumber !== undefined ? parsePhoneE164(phoneNumber) : existing.phoneNumber || undefined;
  if (cleanPhone === null) {
    throw new HttpsError(
      "invalid-argument",
      "Enter a valid phone number in E.164 format (e.g. +919876543210)."
    );
  }

  const cleanSubjects =
    subjects !== undefined ? sanitizeSubjects(subjects) : existing.subjects || [];

  const authUpdate = {
    displayName: cleanName,
    phoneNumber: cleanPhone || null
  };

  try {
    await admin.auth().updateUser(uid.trim(), authUpdate);
    if (c !== existing.classId) {
      await admin.auth().setCustomUserClaims(uid.trim(), {role: "student", classId: c});
      await admin.auth().revokeRefreshTokens(uid.trim());
    }
  } catch (err) {
    if (err && err.code === "auth/phone-number-already-exists") {
      throw new HttpsError("already-exists", "Another account already uses that phone number.");
    }
    logger.error("updateStudent auth.updateUser failed", {uid, message: err && err.message});
    throw new HttpsError("internal", "Could not update student account.");
  }

  const updates = {
    name: cleanName,
    classId: c,
    phoneNumber: cleanPhone || null,
    subjects: cleanSubjects,
    updatedAt: serverTimestamp()
  };
  if (typeof guardianName === "string") updates.guardianName = guardianName.trim().slice(0, 80);
  if (typeof guardianPhone === "string") updates.guardianPhone = guardianPhone.trim().slice(0, 20);

  const batch = db.batch();
  batch.update(userRef, updates);
  batch.set(db.collection("audit_logs").doc(), {
    action: "updateStudent",
    by: req.auth.uid,
    target: uid.trim(),
    classId: c,
    at: serverTimestamp()
  });
  await batch.commit();

  return {ok: true, uid: uid.trim()};
});

exports.setStudentStatus = onCall(opts, async (req) => {
  await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {uid, active} = req.data;
  if (typeof uid !== "string" || !uid.trim() || /\//.test(uid) || typeof active !== "boolean") {
    throw new HttpsError("invalid-argument", "Student UID and boolean active status required.");
  }

  const userRef = db.doc(`users/${uid.trim()}`);
  const snap = await userRef.get();
  if (!snap.exists || snap.data().role !== "student") {
    throw new HttpsError("not-found", "Student not found.");
  }

  await admin.auth().updateUser(uid.trim(), {disabled: !active});
  if (!active) {
    await admin.auth().revokeRefreshTokens(uid.trim());
  }

  const batch = db.batch();
  batch.update(userRef, {active, updatedAt: serverTimestamp()});
  batch.set(db.collection("audit_logs").doc(), {
    action: active ? "activateStudent" : "deactivateStudent",
    by: req.auth.uid,
    target: uid.trim(),
    oldActive: snap.data().active,
    newActive: active,
    at: serverTimestamp()
  });
  await batch.commit();

  return {ok: true, uid: uid.trim(), active};
});

exports.checkPhoneLogin = onCall(opts, async (req) => {
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const cleanPhone = parsePhoneE164(req.data.phoneNumber);
  if (!cleanPhone) {
    throw new HttpsError(
      "invalid-argument",
      "Enter a valid phone number in E.164 format (e.g. +919876543210)."
    );
  }

  const windowMs = 15 * 60 * 1000;
  await enforceRateLimit("otp_ip", getClientIp(req), 30, windowMs);
  await enforceRateLimit("otp_phone", cleanPhone, 5, windowMs);

  return {allowed: true};
});

exports.completePhoneLogin = onCall(opts, async (req) => {
  if (!req.auth) {
    throw new HttpsError("unauthenticated", "Verify OTP first.");
  }

  await enforceRateLimit("otp_verify_uid", req.auth.uid, 10, 15 * 60 * 1000);

  let userRecord;
  try {
    userRecord = await admin.auth().getUser(req.auth.uid);
  } catch (err) {
    logger.error("completePhoneLogin getUser failed", {uid: req.auth.uid, message: err && err.message});
    throw new HttpsError("internal", "Could not verify account. Try again.");
  }

  const claimRole = userRecord.customClaims && userRecord.customClaims.role;
  const profileSnap = await db.doc(`users/${req.auth.uid}`).get();

  if (claimRole === "teacher") {
    throw new HttpsError("permission-denied", "Teachers must sign in with email and password.");
  }

  if (claimRole === "student") {
    if (
      userRecord.disabled ||
      !profileSnap.exists ||
      profileSnap.data().role !== "student" ||
      profileSnap.data().active !== true
    ) {
      throw new HttpsError(
        "permission-denied",
        "Your student account is inactive. Contact your teacher."
      );
    }
    return {ok: true, role: "student"};
  }

  const isPhoneOnlyUnprovisioned =
    !claimRole &&
    !profileSnap.exists &&
    !userRecord.email &&
    Array.isArray(userRecord.providerData) &&
    userRecord.providerData.length > 0 &&
    userRecord.providerData.every((p) => p.providerId === "phone");

  if (isPhoneOnlyUnprovisioned) {
    try {
      await admin.auth().deleteUser(req.auth.uid);
    } catch (delErr) {
      logger.error("completePhoneLogin cleanup failed", {
        uid: req.auth.uid,
        message: delErr && delErr.message
      });
    }
  }

  throw new HttpsError(
    "permission-denied",
    "This phone number is not registered. Contact your teacher."
  );
});
