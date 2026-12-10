const crypto = require("node:crypto");
const {
  AppError,
  isPlainObject,
  parseClassId,
  parseDateStr,
  parseTimeStr,
  parseTimestampMs,
  requireActiveStudent,
  requireActiveTeacher,
  sendUserNotifications,
  notifyClass,
  timeToMinutes,
  writeAuditLog
} = require("../common");
const {getSupabaseAdmin} = require("../supabaseAdmin");

const normalizeAnswerEntry = (entry, isMulti) => {
  if (entry === null || entry === undefined) return null;
  if (!isMulti) {
    return Number.isInteger(entry) && entry >= 0 && entry <= 3 ? entry : "INVALID";
  }
  if (!Array.isArray(entry)) {
    return Number.isInteger(entry) && entry >= 0 && entry <= 3 ? [entry] : "INVALID";
  }
  const uniq = [];
  for (const v of entry) {
    if (!Number.isInteger(v) || v < 0 || v > 3) return "INVALID";
    if (!uniq.includes(v)) uniq.push(v);
  }
  uniq.sort((a, b) => a - b);
  return uniq;
};

const parseExpectedIndices = (expected) => {
  if (Array.isArray(expected)) return [...expected].sort((a, b) => a - b);
  if (typeof expected === "string") {
    return expected
      .split(",")
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isInteger(n))
      .sort((a, b) => a - b);
  }
  return Number.isInteger(expected) ? [expected] : [];
};

const answersMatch = (submitted, expected, isMulti) => {
  if (submitted === null || submitted === undefined) return false;
  if (!isMulti) return submitted === expected;
  const expArr = parseExpectedIndices(expected);
  if (!Array.isArray(submitted) || submitted.length !== expArr.length) return false;
  return submitted.every((val, idx) => val === expArr[idx]);
};

async function saveTimetableSlot(req, body) {
  const {uid, profile} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid request payload.");

  const {slotId, classId, subjectId, subjectName, teacherUid, teacherName, dayOfWeek, startTime, endTime, room} = body;
  const c = parseClassId(classId);
  if (c === null) throw new AppError(400, "invalid-argument", "Class must be 1-10.");

  const day = Number(dayOfWeek);
  if (!Number.isInteger(day) || day < 1 || day > 6) {
    throw new AppError(400, "invalid-argument", "Day of week must be 1 (Mon) through 6 (Sat).");
  }

  const cleanStart = parseTimeStr(startTime);
  const cleanEnd = parseTimeStr(endTime);
  if (!cleanStart || !cleanEnd || timeToMinutes(cleanStart) >= timeToMinutes(cleanEnd)) {
    throw new AppError(400, "invalid-argument", "Enter a valid start and end time (HH:MM, start before end).");
  }

  const cleanSubject = typeof subjectName === "string" ? subjectName.trim() : "";
  if (!cleanSubject || cleanSubject.length > 60) {
    throw new AppError(400, "invalid-argument", "Subject name is required (max 60 characters).");
  }

  const cleanTeacherUid = typeof teacherUid === "string" && teacherUid.trim() ? teacherUid.trim() : uid;
  const cleanTeacherName = typeof teacherName === "string" && teacherName.trim() ? teacherName.trim().slice(0, 80) : profile.name || "Teacher";
  const cleanRoom = typeof room === "string" ? room.trim().slice(0, 40) : "";

  const newStart = timeToMinutes(cleanStart);
  const newEnd = timeToMinutes(cleanEnd);

  const supabase = getSupabaseAdmin();
  const {data: sameDaySlots} = await supabase.from("timetable_slots").select("*").eq("day_of_week", day);
  for (const s of sameDaySlots || []) {
    if (slotId && s.id === slotId) continue;
    const overlaps = newStart < timeToMinutes(s.end_time) && timeToMinutes(s.start_time) < newEnd;
    if (!overlaps) continue;
    if (Number(s.class_id) === c) {
      throw new AppError(409, "already-exists", `Class ${c} already has ${s.subject_name} (${s.start_time}-${s.end_time}) on this day.`);
    }
    if (s.teacher_uid === cleanTeacherUid) {
      throw new AppError(409, "already-exists", `${cleanTeacherName} already teaches Class ${s.class_id} (${s.start_time}-${s.end_time}) on this day.`);
    }
    if (cleanRoom && s.room && s.room.toLowerCase() === cleanRoom.toLowerCase()) {
      throw new AppError(409, "already-exists", `Room "${cleanRoom}" is already occupied (${s.start_time}-${s.end_time}) by Class ${s.class_id}.`);
    }
  }

  const id = typeof slotId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(slotId)
    ? slotId
    : crypto.randomBytes(12).toString("hex");

  const {error} = await supabase.from("timetable_slots").upsert({
    id,
    class_id: c,
    subject_id: typeof subjectId === "string" ? subjectId.trim().slice(0, 128) : "",
    subject_name: cleanSubject,
    teacher_uid: cleanTeacherUid,
    teacher_name: cleanTeacherName,
    day_of_week: day,
    start_time: cleanStart,
    end_time: cleanEnd,
    room: cleanRoom,
    updated_by: uid
  });
  if (error) throw new AppError(500, "internal", "Could not save timetable slot.");

  await writeAuditLog(slotId ? "updateTimetableSlot" : "createTimetableSlot", uid, id, {classId: c, dayOfWeek: day});
  await notifyClass({
    classId: c,
    type: "timetable",
    title: `Timetable updated: ${cleanSubject}`,
    body: `Class ${c} · ${cleanStart}-${cleanEnd}${cleanRoom ? ` (${cleanRoom})` : ""}.`,
    linkHash: "#timetable"
  });

  return {ok: true, slotId: id};
}

async function saveAttendance(req, body) {
  const {uid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid request payload.");

  const {classId, date, entries} = body;
  const c = parseClassId(classId);
  const cleanDate = parseDateStr(date);
  if (c === null || !cleanDate || !Array.isArray(entries) || entries.length === 0 || entries.length > 200) {
    throw new AppError(400, "invalid-argument", "Valid classId (1-10), date (YYYY-MM-DD), and entries required.");
  }

  const validStatuses = new Set(["present", "absent", "holiday"]);
  const supabase = getSupabaseAdmin();
  const ids = entries.map((e) => `${c}_${cleanDate}_${String(e.studentUid || "").trim()}`);
  const {data: existingRows} = await supabase.from("attendance").select("*").in("id", ids);
  const existingMap = new Map((existingRows || []).map((r) => [r.id, r]));

  const upserts = [];
  const absentUids = [];
  const updatedUids = [];
  let corrections = 0;

  for (const entry of entries) {
    if (!isPlainObject(entry) || typeof entry.studentUid !== "string" || !validStatuses.has(entry.status)) {
      throw new AppError(400, "invalid-argument", "Invalid attendance entry.");
    }
    const studentUid = entry.studentUid.trim();
    const docId = `${c}_${cleanDate}_${studentUid}`;
    const prev = existingMap.get(docId);

    upserts.push({
      id: docId,
      class_id: c,
      date: cleanDate,
      student_uid: studentUid,
      student_name: typeof entry.studentName === "string" ? entry.studentName.trim().slice(0, 80) : "",
      status: entry.status,
      note: typeof entry.note === "string" ? entry.note.trim().slice(0, 200) : "",
      marked_by: prev ? prev.marked_by : uid,
      updated_by: uid
    });

    if (prev && prev.status !== entry.status) {
      corrections += 1;
      updatedUids.push(studentUid);
      await writeAuditLog("attendanceCorrection", uid, studentUid, {
        classId: c,
        date: cleanDate,
        oldStatus: prev.status,
        newStatus: entry.status
      });
    } else if (!prev && entry.status === "absent") {
      absentUids.push(studentUid);
    }
  }

  const {error} = await supabase.from("attendance").upsert(upserts);
  if (error) throw new AppError(500, "internal", "Could not save attendance.");

  if (absentUids.length) {
    await sendUserNotifications({
      uids: absentUids,
      type: "attendance",
      title: `Marked absent on ${cleanDate}`,
      body: `Attendance for Class ${c} on ${cleanDate} was recorded as Absent.`,
      linkHash: "#family",
      eventKey: `att_absent_${c}_${cleanDate}`
    });
  }
  if (updatedUids.length) {
    await sendUserNotifications({
      uids: updatedUids,
      type: "attendance",
      title: `Attendance updated for ${cleanDate}`,
      body: `Your teacher updated your Class ${c} attendance record for ${cleanDate}.`,
      linkHash: "#family"
    });
  }

  return {ok: true, saved: upserts.length, corrections};
}

async function recordLessonView(req, body) {
  const {uid, profile} = await requireActiveStudent(req);
  const lessonId = body && typeof body.lessonId === "string" ? body.lessonId.trim() : "";
  if (!lessonId) throw new AppError(400, "invalid-argument", "Valid lessonId required.");

  const supabase = getSupabaseAdmin();
  const {data: lesson} = await supabase.from("recorded_lessons").select("*").eq("id", lessonId).maybeSingle();
  if (!lesson) throw new AppError(404, "not-found", "Lesson not found.");
  if (Number(lesson.class_id) !== Number(profile.class_id)) {
    throw new AppError(403, "permission-denied", "This lesson belongs to another class.");
  }

  const viewId = `${lessonId}_${uid}`;
  const {data: existingView} = await supabase.from("lesson_views").select("views").eq("id", viewId).maybeSingle();
  await supabase.from("lesson_views").upsert({
    id: viewId,
    lesson_id: lessonId,
    class_id: lesson.class_id,
    student_uid: uid,
    views: existingView ? Number(existingView.views || 0) + 1 : 1,
    last_viewed_at: new Date().toISOString()
  });
  await supabase
    .from("recorded_lessons")
    .update({view_count: Number(lesson.view_count || 0) + 1})
    .eq("id", lessonId);

  return {ok: true};
}

async function submitAssignment(req, body) {
  const {uid, profile} = await requireActiveStudent(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid submission payload.");

  const {assignmentId, textAnswer, storagePath, fileName, mimeType, sizeBytes} = body;
  if (typeof assignmentId !== "string" || !assignmentId.trim()) {
    throw new AppError(400, "invalid-argument", "Valid assignmentId required.");
  }

  const supabase = getSupabaseAdmin();
  const {data: asg} = await supabase.from("assignments").select("*").eq("id", assignmentId.trim()).maybeSingle();
  if (!asg) throw new AppError(404, "not-found", "Assignment not found.");
  if (Number(asg.class_id) !== Number(profile.class_id)) {
    throw new AppError(403, "permission-denied", "This assignment belongs to another class.");
  }

  const cleanText = typeof textAnswer === "string" ? textAnswer.trim().slice(0, 4000) : "";
  const cleanPath = typeof storagePath === "string" ? storagePath.trim().slice(0, 500) : "";
  if (!cleanText && !cleanPath) {
    throw new AppError(400, "invalid-argument", "Provide a text answer or attach a PDF/JPG/PNG file.");
  }

  const subId = `${asg.id}_${uid}`;
  const {data: existingSub} = await supabase.from("assignment_submissions").select("id").eq("id", subId).maybeSingle();
  if (existingSub) {
    throw new AppError(409, "already-exists", "You have already submitted this assignment.");
  }

  const deadlineMs = parseTimestampMs(asg.deadline);
  const isLate = deadlineMs !== null && Date.now() > deadlineMs;
  if (isLate && !asg.allow_late_submission) {
    throw new AppError(400, "deadline-exceeded", "The deadline for this assignment has passed.");
  }

  const {error} = await supabase.from("assignment_submissions").insert({
    id: subId,
    assignment_id: asg.id,
    class_id: asg.class_id,
    student_uid: uid,
    student_name: profile.name || "Student",
    text_answer: cleanText,
    storage_path: cleanPath,
    file_name: typeof fileName === "string" ? fileName.trim().slice(0, 180) : "",
    mime_type: typeof mimeType === "string" ? mimeType.trim().slice(0, 80) : "",
    size_bytes: Number(sizeBytes || 0),
    is_late: isLate,
    status: "submitted"
  });
  if (error) throw new AppError(500, "internal", "Could not save assignment submission.");

  if (asg.created_by) {
    await sendUserNotifications({
      uids: [asg.created_by],
      type: "assignment_submitted",
      title: `Homework submitted: ${asg.title}`,
      body: `${profile.name || "A student"} submitted ${asg.title}${isLate ? " (Late)" : ""}.`,
      linkHash: "#assignments",
      eventKey: `asg_sub_${subId}`
    });
  }

  return {ok: true, isLate};
}

async function gradeAssignment(req, body) {
  const {uid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid payload.");

  const {submissionId, marks, feedback} = body;
  if (typeof submissionId !== "string" || !submissionId.trim()) {
    throw new AppError(400, "invalid-argument", "Valid submissionId required.");
  }

  const numericMarks = Number(marks);
  if (!Number.isFinite(numericMarks) || numericMarks < 0 || numericMarks > 1000) {
    throw new AppError(400, "invalid-argument", "Marks must be a valid non-negative number.");
  }

  const supabase = getSupabaseAdmin();
  const {data: sub} = await supabase
    .from("assignment_submissions")
    .select("*")
    .eq("id", submissionId.trim())
    .maybeSingle();
  if (!sub) throw new AppError(404, "not-found", "Submission not found.");

  const cleanFeedback = typeof feedback === "string" ? feedback.trim().slice(0, 1000) : "";
  await supabase
    .from("assignment_submissions")
    .update({
      marks: numericMarks,
      feedback: cleanFeedback,
      status: "graded",
      graded_by: uid,
      graded_at: new Date().toISOString()
    })
    .eq("id", sub.id);

  await writeAuditLog("gradeAssignment", uid, sub.student_uid, {
    submissionId: sub.id,
    marks: numericMarks
  });

  await sendUserNotifications({
    uids: [sub.student_uid],
    type: "assignment_graded",
    title: "Assignment graded",
    body: `Marks awarded: ${numericMarks}.${cleanFeedback ? ` Feedback: ${cleanFeedback.slice(0, 100)}` : ""}`,
    linkHash: "#assignments"
  });

  return {ok: true};
}

async function saveQuizWithKey(req, body) {
  const {uid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid quiz payload.");

  const {
    quizId,
    title,
    description,
    classId,
    subjectName,
    type,
    durationMinutes,
    openAt,
    closeAt,
    published,
    releaseAnswers,
    resultsPublished,
    questions
  } = body;

  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (cleanTitle.length < 2 || cleanTitle.length > 140) {
    throw new AppError(400, "invalid-argument", "Title must be 2-140 characters.");
  }
  const c = parseClassId(classId);
  if (c === null) throw new AppError(400, "invalid-argument", "Class must be 1-10.");

  const qType = type === "exam" ? "exam" : "quiz";
  const dur = Number(durationMinutes || 15);
  if (!Number.isInteger(dur) || dur < 1 || dur > 180) {
    throw new AppError(400, "invalid-argument", "Duration must be 1-180 minutes.");
  }
  if (!Array.isArray(questions) || questions.length === 0 || questions.length > 100) {
    throw new AppError(400, "invalid-argument", "Include 1-100 questions.");
  }

  const keyAnswers = [];
  const keyMarks = [];
  const keyMulti = [];
  const questionRows = [];
  let totalMarks = 0;

  const targetQuizId = typeof quizId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(quizId)
    ? quizId
    : crypto.randomBytes(12).toString("hex");

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (!isPlainObject(q) || typeof q.text !== "string" || !q.text.trim() || !Array.isArray(q.options) || q.options.length !== 4) {
      throw new AppError(400, "invalid-argument", `Question ${i + 1} needs prompt and 4 options.`);
    }
    const cleanOpts = q.options.map((o) => (typeof o === "string" ? o.trim() : ""));
    if (cleanOpts.some((o) => !o)) {
      throw new AppError(400, "invalid-argument", `Question ${i + 1} has an empty option.`);
    }
    const isMulti = Boolean(q.multiSelect);
    const marks = Number.isInteger(Number(q.marks)) && Number(q.marks) > 0 ? Number(q.marks) : 1;
    totalMarks += marks;

    let corr;
    if (isMulti) {
      const arr = parseExpectedIndices(q.correct);
      if (arr.length === 0 || arr.some((idx) => idx < 0 || idx > 3)) {
        throw new AppError(400, "invalid-argument", `Select at least one valid answer for question ${i + 1}.`);
      }
      corr = arr.join(",");
    } else {
      const idx = Number(Array.isArray(q.correct) ? q.correct[0] : q.correct);
      if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
        throw new AppError(400, "invalid-argument", `Select a valid answer for question ${i + 1}.`);
      }
      corr = idx;
    }

    keyAnswers.push(corr);
    keyMarks.push(marks);
    keyMulti.push(isMulti);
    questionRows.push({
      id: `${targetQuizId}_${i}`,
      quiz_id: targetQuizId,
      idx: i,
      text: q.text.trim().slice(0, 1000),
      options: cleanOpts,
      marks,
      multi_select: isMulti
    });
  }

  const supabase = getSupabaseAdmin();
  const openMs = parseTimestampMs(openAt);
  const closeMs = parseTimestampMs(closeAt);
  const isPub = Boolean(published);

  await supabase.from("quizzes").upsert({
    id: targetQuizId,
    title: cleanTitle,
    description: typeof description === "string" ? description.trim().slice(0, 1000) : "",
    class_id: c,
    subject_name: typeof subjectName === "string" ? subjectName.trim().slice(0, 60) : "",
    type: qType,
    duration_minutes: dur,
    open_at: openMs !== null ? new Date(openMs).toISOString() : null,
    close_at: closeMs !== null ? new Date(closeMs).toISOString() : null,
    published: isPub,
    release_answers: Boolean(releaseAnswers),
    results_published: qType === "exam" ? Boolean(resultsPublished) : true,
    total_marks: totalMarks,
    question_count: questions.length,
    created_by: uid
  });

  await supabase.from("quiz_questions").delete().eq("quiz_id", targetQuizId);
  await supabase.from("quiz_questions").insert(questionRows);
  await supabase.from("quiz_keys").upsert({
    quiz_id: targetQuizId,
    answers: keyAnswers,
    marks: keyMarks,
    multi_select: keyMulti
  });

  await writeAuditLog(qType === "exam" ? "saveExam" : "saveQuiz", uid, targetQuizId, {classId: c, published: isPub});
  if (isPub) {
    await notifyClass({
      classId: c,
      type: "quiz",
      title: `New ${qType}: ${cleanTitle}`,
      body: `${questions.length} questions · ${dur} min · ${totalMarks} marks.`,
      linkHash: "#quizzes",
      eventKey: `quiz_pub_${targetQuizId}`
    });
  }

  return {ok: true, quizId: targetQuizId};
}

async function deleteQuiz(req, body) {
  const {uid} = await requireActiveTeacher(req);
  const quizId = body && typeof body.quizId === "string" ? body.quizId.trim() : "";
  if (!quizId) throw new AppError(400, "invalid-argument", "Valid quizId required.");

  const supabase = getSupabaseAdmin();
  const {data: existing} = await supabase.from("quizzes").select("id, class_id, title").eq("id", quizId).maybeSingle();
  if (!existing) throw new AppError(404, "not-found", "Quiz not found.");

  await supabase.from("quizzes").delete().eq("id", quizId);
  await writeAuditLog("deleteQuiz", uid, quizId, {title: existing.title || "", classId: existing.class_id || null});
  return {ok: true, quizId};
}

async function startQuizAttempt(req, body) {
  const {uid, profile} = await requireActiveStudent(req);
  const quizId = body && typeof body.quizId === "string" ? body.quizId.trim() : "";
  if (!quizId) throw new AppError(400, "invalid-argument", "Valid quizId required.");

  const supabase = getSupabaseAdmin();
  const {data: quiz} = await supabase.from("quizzes").select("*").eq("id", quizId).maybeSingle();
  if (!quiz || !quiz.published) throw new AppError(403, "failed-precondition", "This assessment is not open.");
  if (Number(quiz.class_id) !== Number(profile.class_id)) {
    throw new AppError(403, "permission-denied", "This assessment is for another class.");
  }

  const nowMs = Date.now();
  const openMs = parseTimestampMs(quiz.open_at);
  const closeMs = parseTimestampMs(quiz.close_at);
  if (openMs !== null && nowMs < openMs) throw new AppError(400, "failed-precondition", "Assessment has not opened yet.");
  if (closeMs !== null && nowMs > closeMs) throw new AppError(400, "deadline-exceeded", "Assessment window has closed.");

  const attemptId = `${quizId}_${uid}`;
  const {data: existing} = await supabase.from("quiz_attempts").select("*").eq("id", attemptId).maybeSingle();
  if (existing) {
    if (existing.status === "submitted") {
      throw new AppError(409, "already-exists", "You already submitted this assessment.");
    }
    return {
      ok: true,
      startedAtMs: parseTimestampMs(existing.started_at) || nowMs,
      durationMinutes: Number(quiz.duration_minutes || 15)
    };
  }

  await supabase.from("quiz_attempts").insert({
    id: attemptId,
    quiz_id: quizId,
    class_id: quiz.class_id,
    type: quiz.type || "quiz",
    student_uid: uid,
    student_name: profile.name || "Student",
    status: "in_progress",
    started_at: new Date(nowMs).toISOString(),
    results_published: quiz.type === "exam" ? Boolean(quiz.results_published) : true
  });

  return {ok: true, startedAtMs: nowMs, durationMinutes: Number(quiz.duration_minutes || 15)};
}

async function submitQuiz(req, body) {
  const {uid, profile} = await requireActiveStudent(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid submission payload.");

  const {quizId, answers} = body;
  if (typeof quizId !== "string" || !quizId.trim() || !Array.isArray(answers)) {
    throw new AppError(400, "invalid-argument", "Valid quizId and answers array required.");
  }

  const supabase = getSupabaseAdmin();
  const {data: quiz} = await supabase.from("quizzes").select("*").eq("id", quizId.trim()).maybeSingle();
  if (!quiz || !quiz.published) throw new AppError(403, "failed-precondition", "Quiz not found or unpublished.");
  if (Number(quiz.class_id) !== Number(profile.class_id)) {
    throw new AppError(403, "permission-denied", "This quiz belongs to another class.");
  }

  const {data: keyRow} = await supabase.from("quiz_keys").select("*").eq("quiz_id", quiz.id).maybeSingle();
  if (!keyRow || !Array.isArray(keyRow.answers)) {
    throw new AppError(400, "failed-precondition", "Quiz answer key is unavailable.");
  }

  const keyAnswers = keyRow.answers;
  if (answers.length !== keyAnswers.length) {
    throw new AppError(400, "invalid-argument", "Answers count mismatch.");
  }

  const normalized = [];
  const multiFlags = Array.isArray(keyRow.multi_select) ? keyRow.multi_select : [];
  const qMarks = Array.isArray(keyRow.marks) ? keyRow.marks : [];

  for (let i = 0; i < keyAnswers.length; i++) {
    const norm = normalizeAnswerEntry(answers[i], Boolean(multiFlags[i]));
    if (norm === "INVALID") {
      throw new AppError(400, "invalid-argument", "Invalid answer selection.");
    }
    normalized.push(norm);
  }

  const nowMs = Date.now();
  const openMs = parseTimestampMs(quiz.open_at);
  const closeMs = parseTimestampMs(quiz.close_at);
  if (openMs !== null && nowMs < openMs) throw new AppError(400, "failed-precondition", "Assessment is not open yet.");
  if (closeMs !== null && nowMs > closeMs + 60_000) throw new AppError(400, "deadline-exceeded", "Assessment submission deadline passed.");

  const attemptId = `${quiz.id}_${uid}`;
  const {data: existingAttempt} = await supabase.from("quiz_attempts").select("*").eq("id", attemptId).maybeSingle();
  if (existingAttempt) {
    if (existingAttempt.status === "submitted") {
      throw new AppError(409, "already-exists", "You already submitted this assessment.");
    }
    const startMs = parseTimestampMs(existingAttempt.started_at);
    const durMs = Number(quiz.duration_minutes || 15) * 60_000;
    if (startMs && nowMs > startMs + durMs + 60_000) {
      throw new AppError(400, "deadline-exceeded", "Time limit expired for this attempt.");
    }
  }

  let score = 0;
  let total = 0;
  for (let i = 0; i < keyAnswers.length; i++) {
    const m = Number.isInteger(qMarks[i]) && qMarks[i] > 0 ? qMarks[i] : 1;
    total += m;
    if (answersMatch(normalized[i], keyAnswers[i], Boolean(multiFlags[i]))) {
      score += m;
    }
  }

  const showResultsNow = quiz.type !== "exam" || Boolean(quiz.results_published);
  const storedAnswers = normalized.map((v) => (Array.isArray(v) ? v.join(",") : v));

  await supabase.from("quiz_attempts").upsert({
    id: attemptId,
    quiz_id: quiz.id,
    class_id: quiz.class_id,
    type: quiz.type || "quiz",
    student_uid: uid,
    student_name: profile.name || "Student",
    status: "submitted",
    started_at: existingAttempt?.started_at || new Date(nowMs).toISOString(),
    answers: storedAnswers,
    score: showResultsNow ? score : null,
    total,
    results_published: showResultsNow,
    submitted_at: new Date(nowMs).toISOString()
  });

  if (!showResultsNow) {
    await supabase.from("quiz_grades_private").upsert({
      id: attemptId,
      quiz_id: quiz.id,
      student_uid: uid,
      score,
      total
    });
    return {submitted: true, resultsPublished: false};
  }

  return quiz.release_answers ? {score, total, correctAnswers: keyAnswers} : {score, total};
}

async function publishQuizResults(req, body) {
  const {uid} = await requireActiveTeacher(req);
  if (!isPlainObject(body)) throw new AppError(400, "invalid-argument", "Invalid request.");

  const {quizId, releaseAnswers} = body;
  if (typeof quizId !== "string" || !quizId.trim()) {
    throw new AppError(400, "invalid-argument", "Valid quizId required.");
  }

  const supabase = getSupabaseAdmin();
  const {data: quiz} = await supabase.from("quizzes").select("*").eq("id", quizId.trim()).maybeSingle();
  if (!quiz) throw new AppError(404, "not-found", "Quiz/Exam not found.");

  const {data: privateGrades} = await supabase
    .from("quiz_grades_private")
    .select("*")
    .eq("quiz_id", quiz.id);

  const studentUids = [];
  for (const g of privateGrades || []) {
    studentUids.push(g.student_uid);
    await supabase
      .from("quiz_attempts")
      .update({score: g.score, total: g.total, results_published: true})
      .eq("id", g.id);
    await supabase.from("quiz_grades_private").delete().eq("id", g.id);
  }

  await supabase
    .from("quizzes")
    .update({
      results_published: true,
      release_answers: releaseAnswers !== undefined ? Boolean(releaseAnswers) : Boolean(quiz.release_answers)
    })
    .eq("id", quiz.id);

  await writeAuditLog("publishResults", uid, quiz.id, {count: studentUids.length});
  if (studentUids.length > 0) {
    await sendUserNotifications({
      uids: studentUids,
      type: "exam_results",
      title: `Results published: ${quiz.title}`,
      body: "Your teacher has published the assessment marks.",
      linkHash: "#quizzes"
    });
  }

  return {ok: true, publishedCount: studentUids.length};
}

async function getQuizKey(req, body) {
  await requireActiveTeacher(req);
  const quizId = body && typeof body.quizId === "string" ? body.quizId.trim() : "";
  if (!quizId) throw new AppError(400, "invalid-argument", "Valid quizId required.");
  const supabase = getSupabaseAdmin();
  const {data: keyRow} = await supabase.from("quiz_keys").select("answers").eq("quiz_id", quizId).maybeSingle();
  return {ok: true, answers: keyRow?.answers || []};
}

module.exports = {
  saveTimetableSlot,
  saveAttendance,
  recordLessonView,
  submitAssignment,
  gradeAssignment,
  saveQuizWithKey,
  deleteQuiz,
  getQuizKey,
  startQuizAttempt,
  submitQuiz,
  publishQuizResults
};
