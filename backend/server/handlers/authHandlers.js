const {
  AppError,
  isPlainObject,
  parseClassId,
  parsePhoneE164,
  requireActiveTeacher,
  writeAuditLog
} = require("../common");
const {getSupabaseAdmin} = require("../supabaseAdmin");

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

async function createStudent(req, body) {
  const {uid: teacherUid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) {
    throw new AppError(400, "invalid-argument", "Invalid request payload.");
  }

  const {name, email, classId, password, phoneNumber, subjects} = body;
  const cleanName = typeof name === "string" ? name.trim() : "";
  if (cleanName.length < 2 || cleanName.length > 80 || /[\x00-\x1f\x7f]/.test(cleanName)) {
    throw new AppError(400, "invalid-argument", "Enter a valid name (2-80 characters).");
  }

  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!cleanEmail || cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new AppError(400, "invalid-argument", "Enter a valid email.");
  }

  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    throw new AppError(400, "invalid-argument", "Password needs 8-128 characters.");
  }

  const c = parseClassId(classId);
  if (c === null) {
    throw new AppError(400, "invalid-argument", "Class must be an integer from 1 to 10.");
  }

  const cleanPhone = parsePhoneE164(phoneNumber);
  if (cleanPhone === null) {
    throw new AppError(400, "invalid-argument", "Enter a valid phone number in E.164 format (e.g. +919876543210).");
  }

  const cleanSubjects = sanitizeSubjects(subjects);
  const supabase = getSupabaseAdmin();

  const {data: dupEmail} = await supabase.from("profiles").select("id").eq("email", cleanEmail).maybeSingle();
  if (dupEmail) {
    throw new AppError(409, "already-exists", "An account with this email already exists.");
  }
  if (cleanPhone) {
    const {data: dupPhone} = await supabase.from("profiles").select("id").eq("phone_number", cleanPhone).maybeSingle();
    if (dupPhone) {
      throw new AppError(409, "already-exists", "An account with this phone number already exists.");
    }
  }

  const {data: created, error: authErr} = await supabase.auth.admin.createUser({
    email: cleanEmail,
    password,
    email_confirm: true,
    user_metadata: {name: cleanName, role: "student", class_id: c}
  });
  if (authErr || !created || !created.user) {
    const msg = authErr && authErr.message ? authErr.message : "";
    if (/already|registered|exists/i.test(msg)) {
      throw new AppError(409, "already-exists", "An account with this email already exists.");
    }
    throw new AppError(500, "internal", "Could not create student account. Please try again.");
  }

  const studentUid = created.user.id;
  try {
    const {error: profErr} = await supabase.from("profiles").insert({
      id: studentUid,
      role: "student",
      name: cleanName,
      email: cleanEmail,
      phone_number: cleanPhone || null,
      student_id: `TX-STU-${studentUid.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      class_id: c,
      subjects: cleanSubjects,
      active: true,
      created_by: teacherUid
    });
    if (profErr) throw profErr;

    await supabase.from("notification_preferences").upsert({user_id: studentUid}, {onConflict: "user_id"});
    await writeAuditLog("createStudent", teacherUid, studentUid, {
      classId: c,
      hasPhone: Boolean(cleanPhone)
    });
  } catch (err) {
    await supabase.auth.admin.deleteUser(studentUid).catch(() => {});
    throw new AppError(500, "internal", "Could not finish creating student account. Please try again.");
  }

  return {uid: studentUid};
}

async function updateStudent(req, body) {
  const {uid: teacherUid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) {
    throw new AppError(400, "invalid-argument", "Invalid request payload.");
  }

  const {uid, name, classId, phoneNumber, subjects, guardianName, guardianPhone} = body;
  if (typeof uid !== "string" || !uid.trim()) {
    throw new AppError(400, "invalid-argument", "Valid student UID is required.");
  }

  const supabase = getSupabaseAdmin();
  const {data: existing, error: fetchErr} = await supabase
    .from("profiles")
    .select("*")
    .eq("id", uid.trim())
    .maybeSingle();

  if (fetchErr || !existing || existing.role !== "student") {
    throw new AppError(404, "not-found", "Student not found.");
  }

  const cleanName = typeof name === "string" ? name.trim() : existing.name;
  if (cleanName.length < 2 || cleanName.length > 80 || /[\x00-\x1f\x7f]/.test(cleanName)) {
    throw new AppError(400, "invalid-argument", "Enter a valid name (2-80 characters).");
  }

  const c = classId !== undefined ? parseClassId(classId) : existing.class_id;
  if (c === null) {
    throw new AppError(400, "invalid-argument", "Class must be an integer from 1 to 10.");
  }

  const cleanPhone =
    phoneNumber !== undefined ? parsePhoneE164(phoneNumber) : existing.phone_number || undefined;
  if (cleanPhone === null) {
    throw new AppError(400, "invalid-argument", "Enter a valid phone number in E.164 format (e.g. +919876543210).");
  }

  if (cleanPhone && cleanPhone !== existing.phone_number) {
    const {data: dupPhone} = await supabase
      .from("profiles")
      .select("id")
      .eq("phone_number", cleanPhone)
      .neq("id", existing.id)
      .maybeSingle();
    if (dupPhone) {
      throw new AppError(409, "already-exists", "Another account already uses that phone number.");
    }
  }

  const cleanSubjects =
    subjects !== undefined ? sanitizeSubjects(subjects) : existing.subjects || [];

  const updates = {
    name: cleanName,
    class_id: c,
    phone_number: cleanPhone || null,
    subjects: cleanSubjects
  };
  if (typeof guardianName === "string") updates.guardian_name = guardianName.trim().slice(0, 80);
  if (typeof guardianPhone === "string") updates.guardian_phone = guardianPhone.trim().slice(0, 20);

  const {error: updErr} = await supabase.from("profiles").update(updates).eq("id", existing.id);
  if (updErr) {
    throw new AppError(500, "internal", "Could not update student profile.");
  }

  await supabase.auth.admin
    .updateUserById(existing.id, {user_metadata: {name: cleanName, role: "student", class_id: c}})
    .catch(() => {});

  await writeAuditLog("updateStudent", teacherUid, existing.id, {classId: c});
  return {ok: true, uid: existing.id};
}

async function setStudentStatus(req, body) {
  const {uid: teacherUid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) {
    throw new AppError(400, "invalid-argument", "Invalid request payload.");
  }

  const {uid, active} = body;
  if (typeof uid !== "string" || !uid.trim() || typeof active !== "boolean") {
    throw new AppError(400, "invalid-argument", "Student UID and boolean active status required.");
  }

  const supabase = getSupabaseAdmin();
  const {data: existing} = await supabase
    .from("profiles")
    .select("id, role, active")
    .eq("id", uid.trim())
    .maybeSingle();

  if (!existing || existing.role !== "student") {
    throw new AppError(404, "not-found", "Student not found.");
  }

  await supabase.auth.admin.updateUserById(existing.id, {
    ban_duration: active ? "none" : "876000h"
  });

  const {error: updErr} = await supabase.from("profiles").update({active}).eq("id", existing.id);
  if (updErr) throw new AppError(500, "internal", "Could not update account status.");

  await writeAuditLog(active ? "activateStudent" : "deactivateStudent", teacherUid, existing.id, {
    oldActive: existing.active,
    newActive: active
  });

  return {ok: true, uid: existing.id, active};
}

module.exports = {
  createStudent,
  updateStudent,
  setStudentStatus
};
