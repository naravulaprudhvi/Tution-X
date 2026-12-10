// Seeds the local Firebase Emulator Suite with sample teacher, students, classes,
// subjects, timetable, attendance, assignments, quiz, fee records, and notices.
// Usage: npm run seed (while `npm run dev` emulators are running)

process.env.NO_PROXY = process.env.NO_PROXY ? `${process.env.NO_PROXY},127.0.0.1,localhost` : "127.0.0.1,localhost";
process.env.no_proxy = process.env.NO_PROXY;
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";

const admin = require("firebase-admin");

const PROJECT_ID = process.env.GCLOUD_PROJECT || "demo-tution-x";

admin.initializeApp({ projectId: PROJECT_ID });

const auth = admin.auth();
const db = admin.firestore();

async function ensureUser({ email, password, phoneNumber, displayName, role, extraDoc }) {
  let user;
  try {
    user = await auth.getUserByEmail(email);
    await auth.updateUser(user.uid, {
      displayName,
      password,
      disabled: false,
      ...(phoneNumber ? { phoneNumber } : {})
    });
  } catch (err) {
    if (err.code !== "auth/user-not-found") throw err;
    user = await auth.createUser({
      email,
      password,
      displayName,
      ...(phoneNumber ? { phoneNumber } : {})
    });
  }

  const claims =
    role === "student" ? { role, classId: extraDoc.classId } : { role };
  await auth.setCustomUserClaims(user.uid, claims);

  await db.doc(`users/${user.uid}`).set(
    {
      name: displayName,
      email,
      phoneNumber: phoneNumber || null,
      role,
      active: true,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      ...extraDoc
    },
    { merge: true }
  );

  return user;
}

async function removeDeprecatedDemoUsers(emails) {
  for (const email of emails) {
    try {
      const existing = await auth.getUserByEmail(email);
      await auth.deleteUser(existing.uid);
      await db.doc(`users/${existing.uid}`).delete().catch(() => {});
    } catch (err) {
      if (err.code !== "auth/user-not-found") throw err;
    }
  }
}

async function seed() {
  if (!process.env.FIREBASE_AUTH_EMULATOR_HOST || !process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error("Refusing to seed without Firebase Emulator environment variables set.");
  }

  console.log(`Seeding Firebase Emulators for project "${PROJECT_ID}"...`);

  await removeDeprecatedDemoUsers([
    "aarav@tutionx.test",
    "diya@tutionx.test",
    "parent1@tutionx.test",
    "parent2@tutionx.test"
  ]);

  const teacher = await ensureUser({
    email: "teacher@gmail.com",
    password: "teacher123",
    displayName: "Meera Nair",
    role: "teacher",
    extraDoc: {}
  });

  const student1 = await ensureUser({
    email: "student1@tutionx.test",
    password: "student123",
    displayName: "Student One",
    role: "student",
    extraDoc: {
      studentId: "TX-STU-001",
      username: "student1",
      classId: 5,
      subjects: ["Mathematics", "Science"]
    }
  });

  const student2 = await ensureUser({
    email: "student2@tutionx.test",
    password: "student123",
    displayName: "Student Two",
    role: "student",
    extraDoc: {
      studentId: "TX-STU-002",
      username: "student2",
      classId: 8,
      subjects: ["Mathematics", "Physics"]
    }
  });

  await db.doc("classes/class_5").set({
    classId: 5,
    name: "Class 5 - Foundation",
    section: "Morning Batch",
    teacherUid: teacher.uid,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("classes/class_8").set({
    classId: 8,
    name: "Class 8 - Science & Maths",
    section: "Evening Batch",
    teacherUid: teacher.uid,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("subjects/sub_5_math").set({
    classId: 5,
    name: "Mathematics",
    code: "MATH-05",
    teacherUid: teacher.uid,
    teacherName: "Meera Nair",
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("subjects/sub_5_sci").set({
    classId: 5,
    name: "Science",
    code: "SCI-05",
    teacherUid: teacher.uid,
    teacherName: "Meera Nair",
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("subjects/sub_8_math").set({
    classId: 8,
    name: "Mathematics",
    code: "MATH-08",
    teacherUid: teacher.uid,
    teacherName: "Meera Nair",
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  const jsDay = new Date().getDay();
  const todayDow = jsDay === 0 ? 1 : jsDay;

  await db.doc("timetable/seed_slot_1").set({
    classId: 5,
    subjectName: "Mathematics",
    teacherUid: teacher.uid,
    teacherName: "Meera Nair",
    dayOfWeek: todayDow,
    startTime: "16:00",
    endTime: "17:00",
    room: "Room 1",
    updatedBy: teacher.uid,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("timetable/seed_slot_2").set({
    classId: 8,
    subjectName: "Mathematics",
    teacherUid: teacher.uid,
    teacherName: "Meera Nair",
    dayOfWeek: todayDow,
    startTime: "17:15",
    endTime: "18:15",
    room: "Room 1",
    updatedBy: teacher.uid,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("fee_records/seed_fee_1").set({
    studentUid: student1.uid,
    studentName: "Student One",
    classId: 5,
    title: "December Tuition Fee",
    amountPaise: 250000,
    paidPaise: 0,
    dueDate: "2026-12-15",
    status: "pending",
    createdBy: teacher.uid,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("fee_records/seed_fee_2").set({
    studentUid: student2.uid,
    studentName: "Student Two",
    classId: 8,
    title: "December Tuition Fee",
    amountPaise: 320000,
    paidPaise: 0,
    dueDate: "2026-12-15",
    status: "pending",
    createdBy: teacher.uid,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("fee_records/seed_fee_3").set({
    studentUid: student1.uid,
    studentName: "Student One",
    classId: 5,
    title: "November Tuition Fee",
    amountPaise: 250000,
    paidPaise: 250000,
    dueDate: "2026-11-15",
    status: "paid",
    paymentMethod: "offline",
    paymentId: "offline_seed_fee_3",
    receiptNumber: "TX-20261115-SEEDF3",
    paidDate: "2026-11-14",
    createdBy: teacher.uid,
    paidAt: admin.firestore.FieldValue.serverTimestamp(),
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("payments/offline_seed_fee_3").set({
    feeId: "seed_fee_3",
    studentUid: student1.uid,
    studentName: "Student One",
    classId: 5,
    title: "November Tuition Fee",
    amountPaise: 250000,
    currency: "INR",
    method: "cash",
    receiptNumber: "TX-20261115-SEEDF3",
    status: "recorded",
    paidDate: "2026-11-14",
    paidAt: admin.firestore.FieldValue.serverTimestamp(),
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("attendance/5_2026-12-08_" + student1.uid).set({
    classId: 5,
    date: "2026-12-08",
    studentUid: student1.uid,
    studentName: "Student One",
    status: "present",
    note: "",
    markedBy: teacher.uid,
    updatedBy: teacher.uid,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("announcements/seed_notice_1").set({
    title: "Winter Revision Schedule",
    body: "Extra practice sessions for Classes 5 and 8 begin next Monday at 4:30 PM.",
    targetClassId: "all",
    createdBy: teacher.uid,
    createdByName: "Meera Nair",
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("assignments/seed_assign_1").set({
    classId: 5,
    subjectName: "Mathematics",
    title: "Fractions & Decimals Worksheet",
    instructions: "Solve questions 1 to 10 in your notebook and upload a clear photo or PDF.",
    deadline: new Date(Date.now() + 5 * 86400000).toISOString(),
    maxMarks: 20,
    allowLateSubmission: false,
    attachmentUrl: "",
    createdBy: teacher.uid,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("quizzes/seed_quiz_1").set({
    title: "Class 5 Maths Practice Quiz",
    description: "Quick 3-question check on basic arithmetic.",
    classId: 5,
    subjectName: "Mathematics",
    type: "quiz",
    published: true,
    durationMinutes: 15,
    releaseAnswers: true,
    resultsPublished: true,
    totalMarks: 3,
    questionCount: 3,
    createdBy: teacher.uid,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("quizzes/seed_quiz_1/questions/0").set({
    index: 0,
    text: "What is 12 x 4?",
    options: ["36", "48", "44", "52"],
    marks: 1,
    multiSelect: false
  });
  await db.doc("quizzes/seed_quiz_1/questions/1").set({
    index: 1,
    text: "What is 3/4 as a percentage?",
    options: ["25%", "50%", "75%", "80%"],
    marks: 1,
    multiSelect: false
  });
  await db.doc("quizzes/seed_quiz_1/questions/2").set({
    index: 2,
    text: "Which is the smallest prime number?",
    options: ["2", "1", "3", "5"],
    marks: 1,
    multiSelect: false
  });

  await db.doc("quiz_keys/seed_quiz_1").set({
    answers: [1, 2, 0],
    marks: [1, 1, 1],
    multiSelect: [false, false, false]
  });

  await db.doc("materials/seed_mat_1").set({
    classId: 5,
    subjectName: "Mathematics",
    title: "Class 5 Fractions Formula Sheet",
    description: "Quick revision notes on proper fractions, improper fractions, and decimals.",
    fileName: "fractions-notes.pdf",
    storagePath: "",
    fileUrl: "",
    mimeType: "application/pdf",
    sizeBytes: 0,
    uploadedBy: teacher.uid,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  await db.doc("live_classes/seed_live_1").set({
    classId: 5,
    subjectName: "Mathematics",
    title: "Class 5 Maths Interactive Session",
    scheduledAt: new Date(Date.now() + 30 * 60000).toISOString(),
    durationMinutes: 45,
    roomName: "tutionx-seed-class5-demo",
    joinUrl: "https://meet.jit.si/tutionx-seed-class5-demo",
    status: "live",
    teacherUid: teacher.uid,
    teacherName: "Meera Nair",
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  console.log("Seed complete:");
  console.log(`  Teacher: teacher@gmail.com / teacher123 (uid: ${teacher.uid})`);
  console.log(`  Student 1: username "student1" (email: student1@tutionx.test) / student123 (id: TX-STU-001, Class 5, uid: ${student1.uid})`);
  console.log(`  Student 2: username "student2" (email: student2@tutionx.test) / student123 (id: TX-STU-002, Class 8, uid: ${student2.uid})`);
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
