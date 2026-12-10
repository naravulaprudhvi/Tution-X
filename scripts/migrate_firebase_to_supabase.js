/**
 * Tution X — Non-destructive Firebase Export -> Supabase Import Utility
 *
 * Reads exported JSON files from a local export directory (default: ./firebase-export)
 * and idempotently imports Auth users + educational collections into Supabase PostgreSQL
 * while preserving original Firebase records untouched.
 *
 * Expected JSON files inside input directory:
 *   - auth_users.json         (from `firebase auth:export auth_users.json --format=json`)
 *   - firestore_export.json   (keyed by collection name: users, classes, subjects, timetable, ...)
 *
 * Usage:
 *   node scripts/migrate_firebase_to_supabase.js --input ./firebase-export --dry-run
 *   node scripts/migrate_firebase_to_supabase.js --input ./firebase-export
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const config = require("../backend/server/config");
const {createClient} = require("@supabase/supabase-js");

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function deterministicUuid(seedText) {
  if (UUID_REGEX.test(seedText)) return seedText.toLowerCase();
  const hash = crypto.createHash("sha256").update(`tutionx-uid:${seedText}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function toIso(val, fallback = new Date().toISOString()) {
  if (!val) return fallback;
  if (typeof val === "string") {
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
  }
  if (typeof val === "number") return new Date(val).toISOString();
  if (typeof val === "object" && Number.isFinite(val._seconds)) {
    return new Date(val._seconds * 1000).toISOString();
  }
  if (typeof val === "object" && Number.isFinite(val.seconds)) {
    return new Date(val.seconds * 1000).toISOString();
  }
  return fallback;
}

function loadJsonIfExists(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

async function runMigration(options = {}) {
  const args = process.argv.slice(2);
  const inputIdx = args.indexOf("--input");
  const inputDir = options.inputDir || (inputIdx !== -1 && args[inputIdx + 1] ? args[inputIdx + 1] : path.join(process.cwd(), "firebase-export"));
  const dryRun = options.dryRun !== undefined ? options.dryRun : args.includes("--dry-run");

  const rawAuth = loadJsonIfExists(path.join(inputDir, "auth_users.json"), {users: []});
  const authUsers = Array.isArray(rawAuth) ? rawAuth : rawAuth.users || [];
  const fsData = loadJsonIfExists(path.join(inputDir, "firestore_export.json"), {});

  const uidMap = new Map();
  const report = {
    startedAt: new Date().toISOString(),
    dryRun,
    inputDir,
    uidMappings: {},
    counts: {
      authUsersRead: authUsers.length,
      profilesImported: 0,
      classesImported: 0,
      subjectsImported: 0,
      timetableImported: 0,
      attendanceImported: 0,
      materialsImported: 0,
      lessonsImported: 0,
      assignmentsImported: 0,
      submissionsImported: 0,
      quizzesImported: 0,
      questionsImported: 0,
      quizKeysImported: 0,
      attemptsImported: 0,
      feesImported: 0,
      paymentsImported: 0,
      remindersImported: 0,
      liveClassesImported: 0,
      announcementsImported: 0,
      conversationsImported: 0,
      messagesImported: 0,
      notificationsImported: 0
    },
    warnings: [],
    errors: []
  };

  let supabase = null;
  if (!dryRun) {
    if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required unless --dry-run is passed.");
    }
    supabase = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {autoRefreshToken: false, persistSession: false}
    });
  }

  const mapUid = (oldUid) => {
    if (!oldUid) return null;
    const key = String(oldUid);
    if (!uidMap.has(key)) {
      const mapped = deterministicUuid(key);
      uidMap.set(key, mapped);
      report.uidMappings[key] = mapped;
    }
    return uidMap.get(key);
  };

  const fsUsers = fsData.users || {};
  const seenEmails = new Set();

  // 1. Auth Users + Profiles
  for (const au of authUsers) {
    const oldUid = au.localId || au.uid;
    const email = String(au.email || "").trim().toLowerCase();
    if (!oldUid || !email) {
      report.warnings.push(`Skipped auth record without uid/email: ${JSON.stringify({oldUid, email})}`);
      continue;
    }
    if (seenEmails.has(email)) {
      report.warnings.push(`Duplicate email skipped during auth migration: ${email}`);
      continue;
    }
    seenEmails.add(email);

    const fsDoc = fsUsers[oldUid] || {};
    const role = ["student", "teacher", "parent", "admin"].includes(fsDoc.role) ? fsDoc.role : "student";
    const newUid = mapUid(oldUid);

    const profileRow = {
      id: newUid,
      role,
      name: String(fsDoc.name || au.displayName || email.split("@")[0]).slice(0, 80),
      email,
      username: fsDoc.username || null,
      phone_number: fsDoc.phoneNumber || au.phoneNumber || null,
      student_id: fsDoc.studentId || null,
      class_id: role === "student" && Number.isInteger(Number(fsDoc.classId)) ? Number(fsDoc.classId) : null,
      subjects: Array.isArray(fsDoc.subjects) ? fsDoc.subjects : [],
      guardian_name: fsDoc.guardianName || "",
      guardian_phone: fsDoc.guardianPhone || "",
      address: fsDoc.address || "",
      active: fsDoc.active !== false && !au.disabled,
      password_migration_required: true,
      created_at: toIso(fsDoc.createdAt),
      updated_at: new Date().toISOString()
    };

    if (!dryRun) {
      const tempPassword = crypto.randomBytes(24).toString("hex");
      const {data: existingList} = await supabase.auth.admin.listUsers({page: 1, perPage: 1000});
      const existing = (existingList?.users || []).find((u) => u.email?.toLowerCase() === email || u.id === newUid);

      if (!existing) {
        const {error: createErr} = await supabase.auth.admin.createUser({
          id: newUid,
          email,
          password: tempPassword,
          email_confirm: true,
          app_metadata: {role},
          user_metadata: {name: profileRow.name}
        });
        if (createErr) {
          report.errors.push(`Auth create failed for ${email}: ${createErr.message}`);
          continue;
        }
      }

      const {error: profErr} = await supabase.from("profiles").upsert(profileRow);
      if (profErr) {
        report.errors.push(`Profile upsert failed for ${email}: ${profErr.message}`);
        continue;
      }
    }
    report.counts.profilesImported += 1;
  }

  const upsertBatch = async (table, rows, countKey) => {
    if (!rows.length) return;
    if (!dryRun) {
      const {error} = await supabase.from(table).upsert(rows);
      if (error) {
        report.errors.push(`${table} upsert error: ${error.message}`);
        return;
      }
    }
    report.counts[countKey] += rows.length;
  };

  // 2. Classes
  const classRows = Object.entries(fsData.classes || {}).map(([id, c]) => ({
    id,
    class_id: Number(c.classId),
    name: c.name,
    section: c.section || "",
    teacher_uid: mapUid(c.teacherUid),
    created_at: toIso(c.createdAt)
  }));
  await upsertBatch("classes", classRows, "classesImported");

  // 3. Subjects
  const subjectRows = Object.values(fsData.subjects || {}).map((s) => ({
    class_id: Number(s.classId),
    name: s.name,
    code: s.code || "",
    teacher_uid: mapUid(s.teacherUid),
    teacher_name: s.teacherName || "",
    created_at: toIso(s.createdAt)
  }));
  await upsertBatch("subjects", subjectRows, "subjectsImported");

  // 4. Timetable
  const ttRows = Object.entries(fsData.timetable || {}).map(([id, t]) => ({
    id,
    class_id: Number(t.classId),
    subject_id: t.subjectId || "",
    subject_name: t.subjectName || "General",
    teacher_uid: mapUid(t.teacherUid),
    teacher_name: t.teacherName || "Teacher",
    day_of_week: Number(t.dayOfWeek),
    start_time: t.startTime,
    end_time: t.endTime,
    room: t.room || "",
    created_at: toIso(t.createdAt)
  }));
  await upsertBatch("timetable_slots", ttRows, "timetableImported");

  // 5. Attendance
  const attRows = Object.entries(fsData.attendance || {}).map(([id, a]) => {
    const suid = mapUid(a.studentUid);
    return {
      id: `${a.classId}_${a.date}_${suid}`,
      class_id: Number(a.classId),
      date: a.date,
      student_uid: suid,
      student_name: a.studentName || "",
      status: a.status,
      note: a.note || "",
      marked_by: mapUid(a.markedBy),
      updated_by: mapUid(a.updatedBy || a.markedBy),
      created_at: toIso(a.createdAt || a.updatedAt)
    };
  });
  await upsertBatch("attendance", attRows, "attendanceImported");

  // 6. Assignments & Submissions
  const assignRows = Object.entries(fsData.assignments || {}).map(([id, a]) => ({
    id,
    class_id: Number(a.classId),
    subject_name: a.subjectName || "",
    title: a.title,
    instructions: a.instructions || "",
    deadline: toIso(a.deadline),
    max_marks: Number(a.maxMarks || 100),
    allow_late_submission: Boolean(a.allowLateSubmission),
    attachment_path: a.attachmentPath || "",
    attachment_name: a.attachmentName || "",
    created_by: mapUid(a.createdBy),
    created_at: toIso(a.createdAt)
  }));
  await upsertBatch("assignments", assignRows, "assignmentsImported");

  const subRows = Object.values(fsData.assignment_submissions || {}).map((s) => {
    const suid = mapUid(s.studentUid);
    return {
      id: `${s.assignmentId}_${suid}`,
      assignment_id: s.assignmentId,
      class_id: Number(s.classId),
      student_uid: suid,
      student_name: s.studentName || "",
      text_answer: s.textAnswer || "",
      storage_path: s.storagePath || "",
      file_name: s.fileName || "",
      mime_type: s.mimeType || "",
      size_bytes: Number(s.sizeBytes || 0),
      is_late: Boolean(s.isLate),
      status: s.status || "submitted",
      marks: s.marks ?? null,
      feedback: s.feedback || "",
      submitted_at: toIso(s.submittedAt)
    };
  });
  await upsertBatch("assignment_submissions", subRows, "submissionsImported");

  // 7. Fee Records, Payments, Reminders
  const feeRows = Object.entries(fsData.fee_records || {}).map(([id, f]) => ({
    id,
    student_uid: mapUid(f.studentUid),
    student_name: f.studentName || "",
    class_id: f.classId ? Number(f.classId) : null,
    title: f.title,
    amount_paise: Number(f.amountPaise || 0),
    paid_paise: Number(f.paidPaise || 0),
    due_date: f.dueDate,
    status: f.status || "pending",
    receipt_number: f.receiptNumber || null,
    payment_id: f.paymentId || null,
    payment_method: f.paymentMethod || null,
    paid_date: f.paidDate || null,
    paid_at: f.paidAt ? toIso(f.paidAt) : null,
    created_by: mapUid(f.createdBy),
    created_at: toIso(f.createdAt)
  }));
  await upsertBatch("fee_records", feeRows, "feesImported");

  const payRows = Object.entries(fsData.payments || {}).map(([id, p]) => ({
    id,
    fee_id: p.feeId,
    student_uid: mapUid(p.studentUid),
    student_name: p.studentName || "",
    class_id: p.classId ? Number(p.classId) : null,
    title: p.title || "Tuition Fee",
    amount_paise: Number(p.amountPaise || 0),
    method: p.method || "razorpay",
    receipt_number: p.receiptNumber || id,
    status: p.status || "captured",
    paid_date: p.paidDate || null,
    paid_at: toIso(p.paidAt)
  }));
  await upsertBatch("fee_payments", payRows, "paymentsImported");

  report.completedAt = new Date().toISOString();
  report.warning = "Existing Firebase users receive password_migration_required=true and must use 'Forgot password?' to set a new Supabase Auth password because Firebase scrypt hashes cannot be imported without project scrypt parameters.";

  if (!options.silent) {
    const outPath = path.join(process.cwd(), "migration-report.json");
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  }
  return report;
}

if (require.main === module) {
  runMigration().catch((err) => {
    console.error("Migration error:", err.message);
    process.exitCode = 1;
  });
}

module.exports = {runMigration, deterministicUuid};
