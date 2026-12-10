const {onCall} = require("firebase-functions/v2/https");
const {
  db,
  HttpsError,
  opts,
  serverTimestamp,
  isPlainObject,
  parseTimestampMs,
  parseClassId,
  parseDateStr,
  parseTimeStr,
  timeToMinutes,
  requireActiveUser,
  sendUserNotifications,
  notifyClass
} = require("./common");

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

exports.saveTimetableSlot = onCall(opts, async (req) => {
  const {uid, profile} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {
    slotId,
    classId,
    subjectId,
    subjectName,
    teacherUid,
    teacherName,
    dayOfWeek,
    startTime,
    endTime,
    room
  } = req.data;

  const c = parseClassId(classId);
  if (c === null) throw new HttpsError("invalid-argument", "Class must be 1-10.");

  const day = Number(dayOfWeek);
  if (!Number.isInteger(day) || day < 1 || day > 6) {
    throw new HttpsError("invalid-argument", "Day of week must be 1 (Mon) through 6 (Sat).");
  }

  const cleanStart = parseTimeStr(startTime);
  const cleanEnd = parseTimeStr(endTime);
  if (!cleanStart || !cleanEnd || timeToMinutes(cleanStart) >= timeToMinutes(cleanEnd)) {
    throw new HttpsError("invalid-argument", "Enter a valid start and end time (HH:MM, start before end).");
  }

  const cleanSubjectName = typeof subjectName === "string" ? subjectName.trim() : "";
  if (!cleanSubjectName || cleanSubjectName.length > 60) {
    throw new HttpsError("invalid-argument", "Subject name is required (max 60 characters).");
  }

  const cleanTeacherUid = typeof teacherUid === "string" && teacherUid.trim() ? teacherUid.trim() : uid;
  const cleanTeacherName =
    typeof teacherName === "string" && teacherName.trim()
      ? teacherName.trim().slice(0, 80)
      : profile.name || "Teacher";
  const cleanRoom = typeof room === "string" ? room.trim().slice(0, 40) : "";

  const newStart = timeToMinutes(cleanStart);
  const newEnd = timeToMinutes(cleanEnd);

  const sameDaySnap = await db.collection("timetable").where("dayOfWeek", "==", day).get();
  for (const docSnap of sameDaySnap.docs) {
    if (slotId && docSnap.id === slotId) continue;
    const s = docSnap.data();
    const sStart = timeToMinutes(s.startTime);
    const sEnd = timeToMinutes(s.endTime);
    const overlaps = newStart < sEnd && sStart < newEnd;
    if (!overlaps) continue;

    if (Number(s.classId) === c) {
      throw new HttpsError(
        "already-exists",
        `Class ${c} already has ${s.subjectName} (${s.startTime}-${s.endTime}) on this day.`
      );
    }
    if (s.teacherUid === cleanTeacherUid) {
      throw new HttpsError(
        "already-exists",
        `${cleanTeacherName} already teaches Class ${s.classId} (${s.startTime}-${s.endTime}) on this day.`
      );
    }
    if (cleanRoom && s.room && s.room.toLowerCase() === cleanRoom.toLowerCase()) {
      throw new HttpsError(
        "already-exists",
        `Room "${cleanRoom}" is already occupied (${s.startTime}-${s.endTime}) by Class ${s.classId}.`
      );
    }
  }

  const docRef =
    typeof slotId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(slotId)
      ? db.doc(`timetable/${slotId}`)
      : db.collection("timetable").doc();

  await docRef.set({
    classId: c,
    subjectId: typeof subjectId === "string" ? subjectId.trim().slice(0, 128) : "",
    subjectName: cleanSubjectName,
    teacherUid: cleanTeacherUid,
    teacherName: cleanTeacherName,
    dayOfWeek: day,
    startTime: cleanStart,
    endTime: cleanEnd,
    room: cleanRoom,
    updatedBy: uid,
    updatedAt: serverTimestamp()
  });

  await db.collection("audit_logs").add({
    action: slotId ? "updateTimetableSlot" : "createTimetableSlot",
    by: uid,
    target: docRef.id,
    classId: c,
    dayOfWeek: day,
    at: serverTimestamp()
  });

  await notifyClass({
    classId: c,
    type: "schedule",
    title: `Timetable updated for Class ${c}`,
    body: `${cleanSubjectName} scheduled at ${cleanStart}-${cleanEnd}.`,
    linkHash: "#timetable"
  });

  return {ok: true, slotId: docRef.id};
});

exports.saveAttendance = onCall(opts, async (req) => {
  const {uid} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {classId, date, entries} = req.data;
  const c = parseClassId(classId);
  if (c === null) throw new HttpsError("invalid-argument", "Class must be 1-10.");

  const cleanDate = parseDateStr(date);
  if (!cleanDate) throw new HttpsError("invalid-argument", "Date must be YYYY-MM-DD.");

  if (!Array.isArray(entries) || entries.length === 0 || entries.length > 200) {
    throw new HttpsError("invalid-argument", "Provide 1-200 student attendance entries.");
  }

  const allowedStatuses = new Set(["present", "absent", "holiday"]);
  const cleanEntries = entries.map((e) => {
    if (!isPlainObject(e) || typeof e.studentUid !== "string" || !e.studentUid.trim()) {
      throw new HttpsError("invalid-argument", "Each entry requires studentUid.");
    }
    if (!allowedStatuses.has(e.status)) {
      throw new HttpsError("invalid-argument", "Status must be present, absent, or holiday.");
    }
    return {
      studentUid: e.studentUid.trim(),
      studentName: typeof e.studentName === "string" ? e.studentName.trim().slice(0, 80) : "",
      status: e.status,
      note: typeof e.note === "string" ? e.note.trim().slice(0, 200) : ""
    };
  });

  let corrections = 0;
  await db.runTransaction(async (t) => {
    const refs = cleanEntries.map((e) => db.doc(`attendance/${c}_${cleanDate}_${e.studentUid}`));
    const snaps = await Promise.all(refs.map((r) => t.get(r)));

    for (let i = 0; i < cleanEntries.length; i += 1) {
      const entry = cleanEntries[i];
      const ref = refs[i];
      const existing = snaps[i];

      if (existing.exists && existing.data().status !== entry.status) {
        corrections += 1;
        t.set(db.collection("audit_logs").doc(), {
          action: "attendanceCorrection",
          by: uid,
          target: entry.studentUid,
          classId: c,
          date: cleanDate,
          oldStatus: existing.data().status,
          newStatus: entry.status,
          at: serverTimestamp()
        });
      }

      t.set(
        ref,
        {
          classId: c,
          date: cleanDate,
          studentUid: entry.studentUid,
          studentName: entry.studentName,
          status: entry.status,
          note: entry.note,
          markedBy: existing.exists ? existing.data().markedBy || uid : uid,
          updatedBy: uid,
          updatedAt: serverTimestamp()
        },
        {merge: true}
      );
    }
  });

  for (const status of ["absent", "present", "holiday"]) {
    const groupUids = cleanEntries.filter((e) => e.status === status).map((e) => e.studentUid);
    if (groupUids.length > 0) {
      await sendUserNotifications({
        uids: groupUids,
        type: "attendance",
        title: `Attendance (${cleanDate}): ${status.charAt(0).toUpperCase() + status.slice(1)}`,
        body: `Class ${c} attendance for ${cleanDate} was marked as ${status}.`,
        linkHash: "#family"
      });
    }
  }

  return {ok: true, saved: cleanEntries.length, corrections};
});

exports.recordLessonView = onCall(opts, async (req) => {
  const {uid, profile} = await requireActiveUser(req, "student");
  if (!isPlainObject(req.data) || typeof req.data.lessonId !== "string") {
    throw new HttpsError("invalid-argument", "Valid lessonId required.");
  }
  const lessonId = req.data.lessonId.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(lessonId)) {
    throw new HttpsError("invalid-argument", "Invalid lessonId.");
  }

  const lessonRef = db.doc(`recorded_lessons/${lessonId}`);
  const viewRef = db.doc(`lesson_views/${lessonId}_${uid}`);

  await db.runTransaction(async (t) => {
    const [lessonSnap, viewSnap] = await Promise.all([t.get(lessonRef), t.get(viewRef)]);
    if (!lessonSnap.exists) throw new HttpsError("not-found", "Lesson not found.");
    if (Number(lessonSnap.data().classId) !== Number(profile.classId)) {
      throw new HttpsError("permission-denied", "Lesson belongs to another class.");
    }
    const prevViews = viewSnap.exists ? Number(viewSnap.data().views || 0) : 0;
    t.set(
      viewRef,
      {
        lessonId,
        classId: profile.classId,
        studentUid: uid,
        studentName: profile.name || "",
        views: prevViews + 1,
        lastViewedAt: serverTimestamp()
      },
      {merge: true}
    );
    t.update(lessonRef, {
      viewCount: Number(lessonSnap.data().viewCount || 0) + 1
    });
  });

  return {ok: true};
});

exports.submitAssignment = onCall(opts, async (req) => {
  const {uid, profile} = await requireActiveUser(req, "student");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid submission.");
  }

  const {assignmentId, textAnswer, fileUrl, storagePath, fileName, mimeType, sizeBytes} = req.data;
  if (typeof assignmentId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(assignmentId)) {
    throw new HttpsError("invalid-argument", "Invalid assignment ID.");
  }

  const cleanText = typeof textAnswer === "string" ? textAnswer.trim().slice(0, 5000) : "";
  const cleanPath = typeof storagePath === "string" ? storagePath.trim() : "";

  if (!cleanText && !cleanPath) {
    throw new HttpsError("invalid-argument", "Provide a written answer or attach a PDF/image file.");
  }

  if (cleanPath) {
    const expectedPrefix = `assignments/${profile.classId}/${assignmentId}/submissions/${uid}/`;
    if (!cleanPath.startsWith(expectedPrefix)) {
      throw new HttpsError("permission-denied", "Invalid upload path.");
    }
    const allowedMime = new Set(["application/pdf", "image/jpeg", "image/png"]);
    if (!allowedMime.has(mimeType) || typeof sizeBytes !== "number" || sizeBytes <= 0 || sizeBytes > 5 * 1024 * 1024) {
      throw new HttpsError("invalid-argument", "Attachment must be PDF, JPG, or PNG under 5 MB.");
    }
  }

  const assignRef = db.doc(`assignments/${assignmentId}`);
  const subRef = db.doc(`assignment_submissions/${assignmentId}_${uid}`);

  return db.runTransaction(async (t) => {
    const [assignSnap, subSnap] = await Promise.all([t.get(assignRef), t.get(subRef)]);
    if (!assignSnap.exists) throw new HttpsError("not-found", "Assignment not found.");
    const assign = assignSnap.data();

    if (Number(assign.classId) !== Number(profile.classId)) {
      throw new HttpsError("permission-denied", "This assignment is not for your class.");
    }
    if (subSnap.exists) {
      throw new HttpsError("already-exists", "You already submitted this assignment.");
    }

    const deadlineMs = parseTimestampMs(assign.deadline);
    const isLate = deadlineMs !== null && Date.now() > deadlineMs;
    if (isLate && assign.allowLateSubmission !== true) {
      throw new HttpsError("deadline-exceeded", "Deadline has passed for this assignment.");
    }

    t.set(subRef, {
      assignmentId,
      classId: profile.classId,
      studentUid: uid,
      studentName: profile.name || "",
      textAnswer: cleanText,
      fileUrl: cleanPath && typeof fileUrl === "string" ? fileUrl : null,
      storagePath: cleanPath || null,
      fileName: cleanPath && typeof fileName === "string" ? fileName.slice(0, 140) : null,
      mimeType: cleanPath ? mimeType : null,
      sizeBytes: cleanPath ? sizeBytes : null,
      isLate,
      status: "submitted",
      submittedAt: serverTimestamp()
    });

    return {ok: true, isLate};
  });
});

exports.gradeAssignment = onCall(opts, async (req) => {
  const {uid} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid request payload.");
  }

  const {submissionId, marks, feedback} = req.data;
  if (typeof submissionId !== "string" || !/^[A-Za-z0-9_-]{1,260}$/.test(submissionId)) {
    throw new HttpsError("invalid-argument", "Invalid submission ID.");
  }
  const numMarks = Number(marks);
  if (!Number.isFinite(numMarks) || numMarks < 0) {
    throw new HttpsError("invalid-argument", "Enter valid non-negative marks.");
  }

  const cleanFeedback = typeof feedback === "string" ? feedback.trim().slice(0, 2000) : "";
  const subRef = db.doc(`assignment_submissions/${submissionId}`);

  let targetStudentUid = "";
  let assignTitle = "";

  await db.runTransaction(async (t) => {
    const subSnap = await t.get(subRef);
    if (!subSnap.exists) throw new HttpsError("not-found", "Submission not found.");
    const sub = subSnap.data();

    const assignSnap = await t.get(db.doc(`assignments/${sub.assignmentId}`));
    const maxMarks = assignSnap.exists ? Number(assignSnap.data().maxMarks || 100) : 100;
    if (numMarks > maxMarks) {
      throw new HttpsError("invalid-argument", `Marks cannot exceed max marks (${maxMarks}).`);
    }

    targetStudentUid = sub.studentUid;
    assignTitle = assignSnap.exists ? assignSnap.data().title : "Assignment";

    t.update(subRef, {
      marks: numMarks,
      feedback: cleanFeedback,
      status: "graded",
      gradedBy: uid,
      gradedAt: serverTimestamp()
    });

    t.set(db.collection("audit_logs").doc(), {
      action: "gradeAssignment",
      by: uid,
      target: sub.studentUid,
      submissionId,
      oldMarks: sub.marks !== undefined ? sub.marks : null,
      newMarks: numMarks,
      at: serverTimestamp()
    });
  });

  if (targetStudentUid) {
    await sendUserNotifications({
      uids: [targetStudentUid],
      type: "assignment_graded",
      title: `Graded: ${assignTitle}`,
      body: `You scored ${numMarks} marks.`,
      linkHash: "#assignments"
    });
  }

  return {ok: true};
});

exports.saveQuizWithKey = onCall(opts, async (req) => {
  const {uid} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid quiz payload.");
  }

  const {
    quizId,
    title,
    description,
    classId,
    subjectId,
    subjectName,
    type,
    durationMinutes,
    openAt,
    closeAt,
    published,
    releaseAnswers,
    resultsPublished,
    questions
  } = req.data;

  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (cleanTitle.length < 2 || cleanTitle.length > 140) {
    throw new HttpsError("invalid-argument", "Title must be 2-140 characters.");
  }

  const c = parseClassId(classId);
  if (c === null) throw new HttpsError("invalid-argument", "Class must be 1-10.");

  const cleanType = type === "exam" ? "exam" : "quiz";
  const dur = Number(durationMinutes);
  if (!Number.isInteger(dur) || dur < 1 || dur > 240) {
    throw new HttpsError("invalid-argument", "Duration must be 1-240 minutes.");
  }

  if (!Array.isArray(questions) || questions.length === 0 || questions.length > 100) {
    throw new HttpsError("invalid-argument", "Provide 1-100 questions.");
  }

  const sanitizedQuestions = [];
  const keyAnswers = [];
  const keyMarks = [];
  const keyMulti = [];
  let totalMarks = 0;

  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    if (!isPlainObject(q)) throw new HttpsError("invalid-argument", `Question ${i + 1} is invalid.`);
    const qText = typeof q.text === "string" ? q.text.trim() : "";
    if (!qText || qText.length > 1000) {
      throw new HttpsError("invalid-argument", `Question ${i + 1} text is required (max 1000 chars).`);
    }
    if (!Array.isArray(q.options) || q.options.length !== 4) {
      throw new HttpsError("invalid-argument", `Question ${i + 1} must have 4 options.`);
    }
    const cleanOptions = q.options.map((o) => (typeof o === "string" ? o.trim() : ""));
    if (cleanOptions.some((o) => !o || o.length > 300)) {
      throw new HttpsError("invalid-argument", `All 4 options in Question ${i + 1} must be non-empty.`);
    }

    const qMarks = Number(q.marks || 1);
    if (!Number.isFinite(qMarks) || qMarks <= 0 || qMarks > 100) {
      throw new HttpsError("invalid-argument", `Question ${i + 1} marks must be 1-100.`);
    }

    const isMulti = Boolean(q.multiSelect);
    const rawCorrect = Array.isArray(q.correctIndices)
      ? q.correctIndices
      : [Number(q.correctIndex)];
    const cleanCorrect = [];
    for (const idx of rawCorrect) {
      if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
        throw new HttpsError("invalid-argument", `Question ${i + 1} has an invalid answer option.`);
      }
      if (!cleanCorrect.includes(idx)) cleanCorrect.push(idx);
    }
    if (cleanCorrect.length === 0) {
      throw new HttpsError("invalid-argument", `Select at least one correct option for Question ${i + 1}.`);
    }
    cleanCorrect.sort((a, b) => a - b);

    sanitizedQuestions.push({
      index: i,
      text: qText,
      options: cleanOptions,
      marks: qMarks,
      multiSelect: isMulti
    });
    keyAnswers.push(isMulti ? cleanCorrect.join(",") : cleanCorrect[0]);
    keyMarks.push(qMarks);
    keyMulti.push(isMulti);
    totalMarks += qMarks;
  }

  const openMs = parseTimestampMs(openAt);
  const closeMs = parseTimestampMs(closeAt);
  if (openMs !== null && closeMs !== null && openMs >= closeMs) {
    throw new HttpsError("invalid-argument", "Close time must be after open time.");
  }

  const isEdit = typeof quizId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(quizId);
  const quizRef = isEdit ? db.doc(`quizzes/${quizId}`) : db.collection("quizzes").doc();

  const existingSnap = isEdit ? await quizRef.get() : null;
  const existingQuestions = isEdit ? await quizRef.collection("questions").get() : null;

  const batch = db.batch();
  batch.set(
    quizRef,
    {
      title: cleanTitle,
      description: typeof description === "string" ? description.trim().slice(0, 1000) : "",
      classId: c,
      subjectId: typeof subjectId === "string" ? subjectId.trim().slice(0, 128) : "",
      subjectName: typeof subjectName === "string" ? subjectName.trim().slice(0, 60) : "",
      type: cleanType,
      durationMinutes: dur,
      openAt: openMs !== null ? new Date(openMs).toISOString() : null,
      closeAt: closeMs !== null ? new Date(closeMs).toISOString() : null,
      published: Boolean(published),
      releaseAnswers: Boolean(releaseAnswers),
      resultsPublished: cleanType === "exam" ? Boolean(resultsPublished) : true,
      totalMarks,
      questionCount: sanitizedQuestions.length,
      createdBy: existingSnap && existingSnap.exists ? existingSnap.data().createdBy || uid : uid,
      createdAt: existingSnap && existingSnap.exists ? existingSnap.data().createdAt || serverTimestamp() : serverTimestamp(),
      updatedAt: serverTimestamp()
    },
    {merge: true}
  );

  for (const qItem of sanitizedQuestions) {
    batch.set(quizRef.collection("questions").doc(String(qItem.index)), qItem);
  }

  if (existingQuestions) {
    for (const qDoc of existingQuestions.docs) {
      const idx = Number(qDoc.id);
      if (!Number.isInteger(idx) || idx >= sanitizedQuestions.length) {
        batch.delete(qDoc.ref);
      }
    }
  }

  batch.set(db.doc(`quiz_keys/${quizRef.id}`), {
    answers: keyAnswers,
    marks: keyMarks,
    multiSelect: keyMulti,
    updatedBy: uid,
    updatedAt: serverTimestamp()
  });

  batch.set(db.collection("audit_logs").doc(), {
    action: cleanType === "exam" ? "saveExam" : "saveQuiz",
    by: uid,
    target: quizRef.id,
    classId: c,
    published: Boolean(published),
    at: serverTimestamp()
  });

  await batch.commit();

  if (published) {
    await notifyClass({
      classId: c,
      type: cleanType,
      title: `New ${cleanType === "exam" ? "examination" : "quiz"}: ${cleanTitle}`,
      body: `Duration: ${dur} mins, Total marks: ${totalMarks}.`,
      linkHash: cleanType === "exam" ? "#exams" : "#quizzes"
    });
  }

  return {ok: true, quizId: quizRef.id};
});

exports.deleteQuiz = onCall(opts, async (req) => {
  const {uid} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data) || typeof req.data.quizId !== "string") {
    throw new HttpsError("invalid-argument", "Valid quizId required.");
  }
  const quizId = req.data.quizId.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(quizId)) {
    throw new HttpsError("invalid-argument", "Invalid quizId.");
  }

  const quizRef = db.doc(`quizzes/${quizId}`);
  const quizSnap = await quizRef.get();
  if (!quizSnap.exists) throw new HttpsError("not-found", "Quiz not found.");

  const questionsSnap = await quizRef.collection("questions").get();
  const batch = db.batch();
  questionsSnap.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(db.doc(`quiz_keys/${quizId}`));
  batch.delete(quizRef);
  batch.set(db.collection("audit_logs").doc(), {
    action: "deleteQuiz",
    by: uid,
    target: quizId,
    title: quizSnap.data().title || "",
    at: serverTimestamp()
  });
  await batch.commit();

  return {ok: true};
});

exports.startQuizAttempt = onCall(opts, async (req) => {
  const {uid, profile} = await requireActiveUser(req, "student");
  if (!isPlainObject(req.data) || typeof req.data.quizId !== "string") {
    throw new HttpsError("invalid-argument", "Invalid quiz identifier.");
  }
  const quizId = req.data.quizId.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(quizId)) {
    throw new HttpsError("invalid-argument", "Invalid quiz identifier.");
  }

  const quizRef = db.doc(`quizzes/${quizId}`);
  const attemptRef = db.doc(`quiz_attempts/${quizId}_${uid}`);

  return db.runTransaction(async (t) => {
    const [quizSnap, attemptSnap] = await Promise.all([t.get(quizRef), t.get(attemptRef)]);
    if (!quizSnap.exists) throw new HttpsError("not-found", "Quiz not found.");
    const quiz = quizSnap.data();

    if (quiz.published === false) {
      throw new HttpsError("failed-precondition", "This quiz is not published.");
    }
    if (quiz.classId !== undefined && quiz.classId !== null && quiz.classId !== "all") {
      if (Number(quiz.classId) !== Number(profile.classId)) {
        throw new HttpsError("permission-denied", "This quiz is not assigned to your class.");
      }
    }

    const nowMs = Date.now();
    const openAtMs = parseTimestampMs(quiz.openAt);
    const closeAtMs = parseTimestampMs(quiz.closeAt);
    if (openAtMs !== null && nowMs < openAtMs) {
      throw new HttpsError("failed-precondition", "This quiz is not open yet.");
    }
    if (closeAtMs !== null && nowMs > closeAtMs) {
      throw new HttpsError("deadline-exceeded", "This quiz has closed.");
    }

    if (attemptSnap.exists) {
      const att = attemptSnap.data();
      if (att.status === "submitted" || att.submittedAt !== undefined) {
        throw new HttpsError("already-exists", "You already submitted this quiz.");
      }
      const existingStart = parseTimestampMs(att.startedAt);
      return {
        ok: true,
        startedAtMs: existingStart || nowMs,
        durationMinutes: quiz.durationMinutes || 15
      };
    }

    t.set(attemptRef, {
      quizId,
      classId: profile.classId,
      type: quiz.type || "quiz",
      studentUid: uid,
      studentName: profile.name || "",
      status: "in_progress",
      startedAt: nowMs,
      startedAtServer: serverTimestamp()
    });

    return {
      ok: true,
      startedAtMs: nowMs,
      durationMinutes: quiz.durationMinutes || 15
    };
  });
});

exports.submitQuiz = onCall(opts, async (req) => {
  const {uid, profile} = await requireActiveUser(req, "student");

  if (!isPlainObject(req.data)) {
    throw new HttpsError("invalid-argument", "Invalid submission.");
  }

  const {quizId, answers} = req.data;
  if (typeof quizId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(quizId)) {
    throw new HttpsError("invalid-argument", "Invalid quiz identifier.");
  }
  if (!Array.isArray(answers)) {
    throw new HttpsError("invalid-argument", "Invalid submission.");
  }

  const quizRef = db.doc(`quizzes/${quizId}`);
  const keyRef = db.doc(`quiz_keys/${quizId}`);
  const attemptRef = db.doc(`quiz_attempts/${quizId}_${uid}`);
  const privateGradeRef = db.doc(`quiz_grades_private/${quizId}_${uid}`);

  return db.runTransaction(async (t) => {
    const [attemptSnap, quizSnap, keySnap] = await Promise.all([
      t.get(attemptRef),
      t.get(quizRef),
      t.get(keyRef)
    ]);

    if (!quizSnap.exists || !keySnap.exists) {
      throw new HttpsError("not-found", "Quiz not found.");
    }

    const quiz = quizSnap.data();
    const key = keySnap.data();

    if (quiz.published === false) {
      throw new HttpsError("failed-precondition", "This quiz is not open for submissions.");
    }

    if (quiz.classId !== undefined && quiz.classId !== null && quiz.classId !== "all") {
      if (Number(quiz.classId) !== Number(profile.classId)) {
        throw new HttpsError("permission-denied", "This quiz is not assigned to your class.");
      }
    }

    const nowMs = Date.now();
    const openAtMs = parseTimestampMs(quiz.openAt);
    const closeAtMs = parseTimestampMs(quiz.closeAt);

    if (openAtMs !== null && nowMs < openAtMs) {
      throw new HttpsError("failed-precondition", "This quiz is not open yet.");
    }
    if (closeAtMs !== null && nowMs > closeAtMs) {
      throw new HttpsError("deadline-exceeded", "This quiz has closed.");
    }

    if (attemptSnap.exists) {
      const attempt = attemptSnap.data();
      const alreadySubmitted =
        attempt.status === "submitted" ||
        attempt.submittedAt !== undefined ||
        (attempt.status === undefined && attempt.at !== undefined);
      if (alreadySubmitted) {
        throw new HttpsError("already-exists", "You already submitted this quiz.");
      }
      if (attempt.status === "in_progress" && typeof quiz.durationMinutes === "number" && quiz.durationMinutes > 0) {
        const startedAtMs = parseTimestampMs(attempt.startedAt);
        const graceMs = 30 * 1000;
        if (startedAtMs !== null && nowMs > startedAtMs + quiz.durationMinutes * 60 * 1000 + graceMs) {
          throw new HttpsError("deadline-exceeded", "Time limit for this quiz has expired.");
        }
      }
    }

    const correct = key.answers;
    if (!Array.isArray(correct) || correct.length === 0) {
      throw new HttpsError("failed-precondition", "Quiz answer key is invalid.");
    }
    if (answers.length !== correct.length) {
      throw new HttpsError("invalid-argument", `Expected ${correct.length} answers.`);
    }

    const multiFlags = Array.isArray(key.multiSelect) && key.multiSelect.length === correct.length
      ? key.multiSelect
      : correct.map((c) => Array.isArray(c));

    const cleanAnswers = [];
    for (let i = 0; i < answers.length; i += 1) {
      const normalized = normalizeAnswerEntry(answers[i], Boolean(multiFlags[i]));
      if (normalized === "INVALID") {
        throw new HttpsError("invalid-argument", "Answers must be option index 0-3 or null.");
      }
      cleanAnswers.push(normalized);
    }

    const marks = Array.isArray(key.marks) && key.marks.length === correct.length
      ? key.marks.map((m) => (typeof m === "number" && m > 0 ? m : 1))
      : correct.map(() => 1);

    let score = 0;
    let total = 0;
    for (let i = 0; i < correct.length; i += 1) {
      total += marks[i];
      if (answersMatch(cleanAnswers[i], correct[i], Boolean(multiFlags[i]))) {
        score += marks[i];
      }
    }

    const isExamHidden = quiz.type === "exam" && quiz.resultsPublished !== true;
    const nowTs = serverTimestamp();

    const storedAnswers = cleanAnswers.map((a) => (Array.isArray(a) ? a.join(",") : a));

    t.set(
      attemptRef,
      {
        quizId,
        classId: profile.classId,
        type: quiz.type || "quiz",
        studentUid: uid,
        studentName: profile.name || "",
        status: "submitted",
        answers: storedAnswers,
        score: isExamHidden ? null : score,
        total: isExamHidden ? null : total,
        resultsPublished: !isExamHidden,
        questionCount: correct.length,
        submittedAt: nowTs,
        at: nowTs
      },
      {merge: true}
    );

    if (isExamHidden) {
      t.set(privateGradeRef, {
        quizId,
        studentUid: uid,
        score,
        total,
        at: nowTs
      });
      return {submitted: true, resultsPublished: false};
    }

    const response = {score, total};
    if (quiz.releaseAnswers === true) {
      response.correctAnswers = correct.map((entry, idx) =>
        multiFlags[idx] ? parseExpectedIndices(entry) : entry
      );
    }
    return response;
  });
});

exports.publishQuizResults = onCall(opts, async (req) => {
  const {uid} = await requireActiveUser(req, "teacher");
  if (!isPlainObject(req.data) || typeof req.data.quizId !== "string") {
    throw new HttpsError("invalid-argument", "Valid quizId required.");
  }
  const quizId = req.data.quizId.trim();
  const releaseAnswers = Boolean(req.data.releaseAnswers);

  const quizSnap = await db.doc(`quizzes/${quizId}`).get();
  if (!quizSnap.exists) throw new HttpsError("not-found", "Quiz/Exam not found.");
  const quiz = quizSnap.data();

  const privateSnap = await db
    .collection("quiz_grades_private")
    .where("quizId", "==", quizId)
    .get();

  const batch = db.batch();
  batch.update(db.doc(`quizzes/${quizId}`), {
    resultsPublished: true,
    releaseAnswers,
    updatedAt: serverTimestamp()
  });

  const studentUids = [];
  for (const docSnap of privateSnap.docs) {
    const g = docSnap.data();
    studentUids.push(g.studentUid);
    batch.set(
      db.doc(`quiz_attempts/${quizId}_${g.studentUid}`),
      {
        score: g.score,
        total: g.total,
        resultsPublished: true
      },
      {merge: true}
    );
  }

  batch.set(db.collection("audit_logs").doc(), {
    action: "publishResults",
    by: uid,
    target: quizId,
    releaseAnswers,
    at: serverTimestamp()
  });

  await batch.commit();

  if (studentUids.length > 0) {
    await sendUserNotifications({
      uids: studentUids,
      type: "results",
      title: `Results published: ${quiz.title}`,
      body: "Your marks are now available.",
      linkHash: quiz.type === "exam" ? "#exams" : "#quizzes"
    });
  }

  return {ok: true, publishedCount: studentUids.length};
});
