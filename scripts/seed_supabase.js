/**
 * Seeds a Supabase project with initial sample users & academic data for Classes 1-10.
 * Usage: npm run seed
 * Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env
 */

const config = require("../backend/server/config");
const {createClient} = require("@supabase/supabase-js");

function isoDaysFromNow(days) {
  return new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
}

async function ensureSupabaseUser(supabase, {email, password, name, role, extraProfile}) {
  const {data: listData, error: listErr} = await supabase.auth.admin.listUsers({page: 1, perPage: 1000});
  if (listErr) throw listErr;
  let user = (listData?.users || []).find((u) => (u.email || "").toLowerCase() === email.toLowerCase());

  if (user) {
    const {data: updated, error: updErr} = await supabase.auth.admin.updateUserById(user.id, {
      password,
      ban_duration: "none",
      app_metadata: {role, ...(role === "student" ? {classId: extraProfile.class_id} : {})},
      user_metadata: {name}
    });
    if (updErr) throw updErr;
    user = updated.user;
  } else {
    const {data: created, error: crtErr} = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: {role, ...(role === "student" ? {classId: extraProfile.class_id} : {})},
      user_metadata: {name}
    });
    if (crtErr) throw crtErr;
    user = created.user;
  }

  const {error: profErr} = await supabase.from("profiles").upsert({
    id: user.id,
    role,
    name,
    email: email.toLowerCase(),
    active: true,
    ...extraProfile
  });
  if (profErr) throw profErr;

  return user;
}

async function seed() {
  if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env to run the seed script.");
  }

  const supabase = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {autoRefreshToken: false, persistSession: false}
  });

  console.log(`Seeding Supabase project: ${config.SUPABASE_URL}`);

  const teacher = await ensureSupabaseUser(supabase, {
    email: "teacher@gmail.com",
    password: process.env.SEED_TEACHER_PASSWORD || "teacher123",
    name: "Meera Nair",
    role: "teacher",
    extraProfile: {}
  });

  const student1 = await ensureSupabaseUser(supabase, {
    email: "student1@tutionx.test",
    password: process.env.SEED_STUDENT_PASSWORD || "student123",
    name: "Student One",
    role: "student",
    extraProfile: {
      student_id: "TX-STU-001",
      username: "student1",
      class_id: 5,
      subjects: ["Mathematics", "Science"],
      created_by: teacher.id
    }
  });

  const student2 = await ensureSupabaseUser(supabase, {
    email: "student2@tutionx.test",
    password: process.env.SEED_STUDENT_PASSWORD || "student123",
    name: "Student Two",
    role: "student",
    extraProfile: {
      student_id: "TX-STU-002",
      username: "student2",
      class_id: 8,
      subjects: ["Mathematics", "Physics"],
      created_by: teacher.id
    }
  });

  await supabase.from("classes").upsert([
    {id: "class_5", class_id: 5, name: "Class 5 - Foundation", section: "Morning Batch", teacher_uid: teacher.id},
    {id: "class_8", class_id: 8, name: "Class 8 - Science & Maths", section: "Evening Batch", teacher_uid: teacher.id}
  ]);

  await supabase.from("subjects").insert([
    {class_id: 5, name: "Mathematics", code: "MATH-05", teacher_uid: teacher.id, teacher_name: "Meera Nair"},
    {class_id: 5, name: "Science", code: "SCI-05", teacher_uid: teacher.id, teacher_name: "Meera Nair"},
    {class_id: 8, name: "Physics", code: "PHY-08", teacher_uid: teacher.id, teacher_name: "Meera Nair"}
  ]);

  await supabase.from("timetable_slots").upsert([
    {
      id: "slot_5_mon_math",
      class_id: 5,
      subject_name: "Mathematics",
      teacher_uid: teacher.id,
      teacher_name: "Meera Nair",
      day_of_week: 1,
      start_time: "16:00",
      end_time: "17:00",
      room: "Room 1"
    },
    {
      id: "slot_8_mon_phy",
      class_id: 8,
      subject_name: "Physics",
      teacher_uid: teacher.id,
      teacher_name: "Meera Nair",
      day_of_week: 1,
      start_time: "17:15",
      end_time: "18:15",
      room: "Room 2"
    }
  ]);

  const todayStr = isoDaysFromNow(0);
  await supabase.from("attendance").upsert([
    {
      id: `5_${todayStr}_${student1.id}`,
      class_id: 5,
      date: todayStr,
      student_uid: student1.id,
      student_name: "Student One",
      status: "present",
      marked_by: teacher.id,
      updated_by: teacher.id
    }
  ]);

  await supabase.from("assignments").upsert([
    {
      id: "assign_5_fractions",
      class_id: 5,
      subject_name: "Mathematics",
      title: "Fractions Worksheet 1",
      instructions: "Solve Q1 to Q10 and upload a clear photo or PDF.",
      deadline: new Date(Date.now() + 5 * 86400_000).toISOString(),
      max_marks: 20,
      allow_late_submission: false,
      created_by: teacher.id
    }
  ]);

  await supabase.from("quizzes").upsert([
    {
      id: "quiz_5_basics",
      title: "Class 5 Foundation Quiz",
      type: "quiz",
      class_id: 5,
      subject_name: "Mathematics",
      duration_minutes: 10,
      published: true,
      release_answers: true,
      results_published: true,
      total_marks: 2,
      question_count: 2,
      created_by: teacher.id
    }
  ]);

  await supabase.from("quiz_questions").upsert([
    {
      id: "quiz_5_basics_q0",
      quiz_id: "quiz_5_basics",
      question_index: 0,
      text: "What is 3/4 + 1/4?",
      options: ["1", "2/4", "4/8", "3/8"],
      marks: 1,
      multi_select: false
    },
    {
      id: "quiz_5_basics_q1",
      quiz_id: "quiz_5_basics",
      question_index: 1,
      text: "How many sides does a pentagon have?",
      options: ["4", "5", "6", "8"],
      marks: 1,
      multi_select: false
    }
  ]);

  await supabase.from("quiz_keys").upsert({
    quiz_id: "quiz_5_basics",
    answers: [0, 1],
    marks: [1, 1],
    multi_select: [false, false],
    total_marks: 2
  });

  await supabase.from("fee_records").upsert([
    {
      id: "fee_seed_stu1",
      student_uid: student1.id,
      student_name: "Student One",
      class_id: 5,
      title: "Monthly Tuition Fee",
      amount_paise: 150000,
      due_date: isoDaysFromNow(3),
      status: "pending",
      created_by: teacher.id
    },
    {
      id: "fee_seed_stu2",
      student_uid: student2.id,
      student_name: "Student Two",
      class_id: 8,
      title: "Monthly Tuition Fee",
      amount_paise: 200000,
      due_date: isoDaysFromNow(3),
      status: "pending",
      created_by: teacher.id
    }
  ]);

  await supabase.from("announcements").upsert([
    {
      id: "notice_welcome",
      title: "Welcome to Tution X",
      body: "Check your weekly timetable, homework, and practice quizzes on the platform.",
      target_class_id: "all",
      created_by: teacher.id,
      created_by_name: "Meera Nair"
    }
  ]);

  console.log("Seed completed successfully.");
  console.log(`  Teacher : teacher@gmail.com`);
  console.log(`  Student1: student1@tutionx.test (Class 5)`);
  console.log(`  Student2: student2@tutionx.test (Class 8)`);
}

if (require.main === module) {
  seed().catch((err) => {
    console.error("Supabase seed failed:", err.message);
    process.exitCode = 1;
  });
}

module.exports = {seed};
