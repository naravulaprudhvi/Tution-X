process.env.NO_PROXY = process.env.NO_PROXY ? `${process.env.NO_PROXY},127.0.0.1,localhost` : "127.0.0.1,localhost";
process.env.no_proxy = process.env.NO_PROXY;

const { describe, it, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds
} = require("@firebase/rules-unit-testing");
const {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc
} = require("firebase/firestore");

const PROJECT_ID = "demo-tution-x-rules-test";
let testEnv;

before(async () => {
  const rules = fs.readFileSync(path.resolve(__dirname, "../../firestore.rules"), "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules }
  });
});

after(async () => {
  if (testEnv) await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/teacher_1"), {
      name: "Meera Nair",
      email: "teacher@tutionx.test",
      role: "teacher",
      active: true
    });
    await setDoc(doc(db, "users/student_1"), {
      name: "Aarav Sharma",
      email: "aarav@tutionx.test",
      role: "student",
      classId: 5,
      active: true
    });
    await setDoc(doc(db, "users/student_2"), {
      name: "Diya Patel",
      email: "diya@tutionx.test",
      role: "student",
      classId: 8,
      active: true
    });
    await setDoc(doc(db, "users/student_inactive"), {
      name: "Inactive Student",
      email: "inactive@tutionx.test",
      role: "student",
      classId: 5,
      active: false
    });
    await setDoc(doc(db, "classes/class_5"), { name: "Class 5" });
    await setDoc(doc(db, "materials/mat_5"), { classId: 5, title: "Class 5 Notes" });
    await setDoc(doc(db, "materials/mat_8"), { classId: 8, title: "Class 8 Notes" });
    await setDoc(doc(db, "recorded_lessons/rec_8"), { classId: 8, title: "Class 8 Video" });
    await setDoc(doc(db, "assignments/assign_8"), { classId: 8, title: "Class 8 HW" });
    await setDoc(doc(db, "announcements/ann_all"), { title: "All", body: "Hi", targetClassId: "all" });
    await setDoc(doc(db, "announcements/ann_8"), { title: "C8", body: "Only 8", targetClassId: 8 });
    await setDoc(doc(db, "fee_records/fee_1"), {
      studentUid: "student_1",
      title: "Dec Fee",
      amountPaise: 250000,
      dueDate: "2026-12-15",
      status: "pending"
    });
    await setDoc(doc(db, "fee_records/fee_2"), {
      studentUid: "student_2",
      title: "Dec Fee",
      amountPaise: 300000,
      dueDate: "2026-12-15",
      status: "pending"
    });
    await setDoc(doc(db, "payments/pay_1"), {
      studentUid: "student_1",
      feeId: "fee_1",
      amountPaise: 250000
    });
    await setDoc(doc(db, "attendance/5_2026-12-08_student_1"), {
      classId: 5,
      date: "2026-12-08",
      studentUid: "student_1",
      status: "present"
    });
    await setDoc(doc(db, "quizzes/quiz_5"), { classId: 5, published: true, title: "Q5" });
    await setDoc(doc(db, "quizzes/quiz_5/questions/0"), { text: "2+2?", options: ["3", "4", "5", "6"] });
    await setDoc(doc(db, "quiz_keys/quiz_5"), { answers: [1] });
    await setDoc(doc(db, "quiz_attempts/quiz_5_student_1"), {
      quizId: "quiz_5",
      studentUid: "student_1",
      score: 1,
      total: 1
    });
    await setDoc(doc(db, "conversations/teacher_1_student_2"), {
      participants: ["teacher_1", "student_2"],
      lastMessage: "Hello Diya"
    });
    await setDoc(doc(db, "audit_logs/log_1"), { action: "createStudent", by: "teacher_1" });
  });
});

function teacherDb() {
  return testEnv.authenticatedContext("teacher_1", { role: "teacher" }).firestore();
}

function student1Db() {
  return testEnv.authenticatedContext("student_1", { role: "student" }).firestore();
}

function inactiveStudentDb() {
  return testEnv.authenticatedContext("student_inactive", { role: "student" }).firestore();
}

function anonDb() {
  return testEnv.unauthenticatedContext().firestore();
}

function unclaimedPhoneUserDb() {
  return testEnv.authenticatedContext("unclaimed_phone_uid", {}).firestore();
}

describe("Firestore security rules", () => {
  it("denies unauthenticated reads and writes", async () => {
    const db = anonDb();
    await assertFails(getDoc(doc(db, "users/student_1")));
    await assertFails(getDoc(doc(db, "classes/class_5")));
    await assertFails(getDoc(doc(db, "fee_records/fee_1")));
    await assertFails(setDoc(doc(db, "classes/class_9"), { name: "Class 9" }));
  });

  it("denies unclaimed accounts and inactive students from accessing app data", async () => {
    const unclaimed = unclaimedPhoneUserDb();
    await assertFails(getDoc(doc(unclaimed, "classes/class_5")));
    await assertFails(getDoc(doc(unclaimed, "users/unclaimed_phone_uid")));
    await assertFails(getDoc(doc(unclaimed, "users/student_1")));
    await assertFails(getDoc(doc(unclaimed, "fee_records/fee_1")));

    const inactive = inactiveStudentDb();
    // Inactive student may read own users doc so app can verify active === false and sign out
    await assertSucceeds(getDoc(doc(inactive, "users/student_inactive")));
    // Blocked from every other collection
    await assertFails(getDoc(doc(inactive, "classes/class_5")));
    await assertFails(getDoc(doc(inactive, "materials/mat_5")));
    await assertFails(getDoc(doc(inactive, "announcements/ann_all")));
    await assertFails(getDoc(doc(inactive, "quizzes/quiz_5")));
    await assertFails(getDoc(doc(inactive, "attendance/5_2026-12-08_student_1")));
  });

  it("enforces cross-student and cross-class data isolation", async () => {
    const db = student1Db();
    await assertSucceeds(getDoc(doc(db, "users/student_1")));
    await assertFails(getDoc(doc(db, "users/student_2")));

    await assertSucceeds(getDoc(doc(db, "fee_records/fee_1")));
    await assertFails(getDoc(doc(db, "fee_records/fee_2")));
    await assertSucceeds(getDoc(doc(db, "payments/pay_1")));

    // Cross-class isolation
    await assertSucceeds(getDoc(doc(db, "materials/mat_5")));
    await assertFails(getDoc(doc(db, "materials/mat_8")));
    await assertFails(getDoc(doc(db, "recorded_lessons/rec_8")));
    await assertFails(getDoc(doc(db, "assignments/assign_8")));
    await assertSucceeds(getDoc(doc(db, "announcements/ann_all")));
    await assertFails(getDoc(doc(db, "announcements/ann_8")));

    // Quiz keys & other student's chat/audit blocked
    await assertSucceeds(getDoc(doc(db, "quizzes/quiz_5")));
    await assertSucceeds(getDoc(doc(db, "quizzes/quiz_5/questions/0")));
    await assertFails(getDoc(doc(db, "quiz_keys/quiz_5")));
    await assertFails(getDoc(doc(db, "conversations/teacher_1_student_2")));
    await assertFails(getDoc(doc(db, "audit_logs/log_1")));
  });

  it("prevents student from changing role/active/classId or modifying protected collections", async () => {
    const db = student1Db();
    await assertSucceeds(updateDoc(doc(db, "users/student_1"), { guardianName: "Rajesh Sharma" }));
    await assertFails(updateDoc(doc(db, "users/student_1"), { role: "teacher" }));
    await assertFails(updateDoc(doc(db, "users/student_1"), { active: false }));
    await assertFails(updateDoc(doc(db, "users/student_1"), { classId: 9 }));
    await assertFails(updateDoc(doc(db, "users/student_1"), { studentId: "HACKED-999" }));
    await assertFails(updateDoc(doc(db, "users/student_1"), { username: "hacked" }));
    await assertFails(updateDoc(doc(db, "users/student_1"), { name: "Hacked" }));
    await assertFails(deleteDoc(doc(db, "users/student_1")));
    await assertFails(getDoc(doc(db, "rate_limits/otp_phone_test")));
    await assertFails(setDoc(doc(db, "rate_limits/otp_phone_test"), { count: 0 }));
    await assertFails(setDoc(doc(db, "quiz_attempts/quiz_5_student_1"), { score: 100 }));
    await assertFails(setDoc(doc(db, "announcements/fake"), { title: "Fake", body: "x" }));
    await assertFails(setDoc(doc(db, "audit_logs/fake"), { action: "fake" }));
    await assertFails(
      setDoc(doc(db, "fee_records/fee_new"), {
        studentUid: "student_1",
        status: "pending",
        amountPaise: 100
      })
    );
    await assertFails(updateDoc(doc(db, "fee_records/fee_1"), { status: "paid" }));
    await assertFails(setDoc(doc(db, "payments/pay_2"), { studentUid: "student_1" }));
    await assertFails(setDoc(doc(db, "refunds/rfnd_fake"), { studentUid: "student_1", status: "processed" }));
    await assertFails(setDoc(doc(db, "payment_failures/pay_fail_fake"), { studentUid: "student_1" }));
    await assertFails(getDoc(doc(db, "razorpay_events/evt_test_1")));
    await assertFails(setDoc(doc(db, "razorpay_events/evt_test_1"), { status: "processed" }));
    await assertFails(
      setDoc(doc(db, "attendance/5_2026-12-09_student_1"), {
        studentUid: "student_1",
        status: "present"
      })
    );
    await assertFails(setDoc(doc(db, "quiz_keys/quiz_5"), { answers: [0] }));
    await assertFails(deleteDoc(doc(db, "classes/class_5")));
  });

  it("allows teacher authorized operations and blocks unauthorized privilege or payment mutations", async () => {
    const db = teacherDb();
    await assertSucceeds(getDoc(doc(db, "users/student_1")));
    await assertSucceeds(getDoc(doc(db, "quiz_keys/quiz_5")));
    await assertSucceeds(getDoc(doc(db, "audit_logs/log_1")));

    // Users must be modified via trusted Cloud Functions (cannot bypass via client SDK)
    await assertFails(updateDoc(doc(db, "users/student_1"), { role: "teacher" }));
    await assertFails(updateDoc(doc(db, "users/teacher_1"), { role: "admin" }));

    await assertSucceeds(
      setDoc(doc(db, "fee_records/fee_new"), {
        studentUid: "student_1",
        title: "Jan Fee",
        amountPaise: 250000,
        dueDate: "2027-01-15",
        status: "pending"
      })
    );
    await assertFails(
      setDoc(doc(db, "fee_records/fee_paid_cheat"), {
        studentUid: "student_1",
        amountPaise: 100,
        status: "paid"
      })
    );
    await assertFails(updateDoc(doc(db, "fee_records/fee_1"), { status: "paid" }));
    await assertFails(setDoc(doc(db, "payments/pay_fake"), { studentUid: "student_1" }));
    await assertFails(getDoc(doc(db, "razorpay_events/evt_test_1")));
    await assertFails(setDoc(doc(db, "razorpay_events/evt_test_1"), { status: "processed" }));
    await assertFails(setDoc(doc(db, "refunds/rfnd_fake"), { studentUid: "student_1", status: "processed" }));
    await assertFails(getDoc(doc(db, "rate_limits/otp_phone_test")));
    await assertFails(setDoc(doc(db, "rate_limits/otp_phone_test"), { count: 0 }));
    await assertFails(setDoc(doc(db, "audit_logs/fake"), { action: "fake" }));

    // Announcement targetClassId validation
    await assertSucceeds(setDoc(doc(db, "announcements/ann_ok_all"), { title: "Holiday", body: "Tomorrow", targetClassId: "all" }));
    await assertSucceeds(setDoc(doc(db, "announcements/ann_ok_5"), { title: "Class 5", body: "Test", targetClassId: 5 }));
    await assertFails(setDoc(doc(db, "announcements/ann_bad_class"), { title: "Invalid", body: "Test", targetClassId: 11 }));
    await assertFails(setDoc(doc(db, "announcements/ann_missing_target"), { title: "Missing", body: "Test" }));
  });

  it("enforces two-role access control for student own records and rejects unrecognized role claims", async () => {
    const db = student1Db();
    await assertSucceeds(getDoc(doc(db, "attendance/5_2026-12-08_student_1")));
    await assertSucceeds(getDoc(doc(db, "quiz_attempts/quiz_5_student_1")));

    // Unrecognized custom role claim (no separate parent account role) gets no access
    const legacyParentClaimDb = testEnv.authenticatedContext("legacy_parent_1", { role: "parent" }).firestore();
    await assertFails(getDoc(doc(legacyParentClaimDb, "classes/class_5")));
    await assertFails(getDoc(doc(legacyParentClaimDb, "users/student_1")));
    await assertFails(getDoc(doc(legacyParentClaimDb, "fee_records/fee_1")));
  });
});
