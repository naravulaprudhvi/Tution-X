-- Tution X — Phase 3 Normalized PostgreSQL Schema (Supabase)
-- Replaces all Cloud Firestore collections with normalized tables, constraints, FKs, and indexes.

create extension if not exists "pgcrypto";

-- Automatic updated_at trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Profiles (1:1 with auth.users.id)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('student', 'teacher', 'parent', 'admin')),
  name text not null check (char_length(name) between 2 and 80),
  email text not null unique,
  username text unique,
  phone_number text unique,
  student_id text unique,
  class_id integer check (class_id is null or (class_id between 1 and 10)),
  subjects text[] not null default '{}',
  avatar_path text,
  guardian_name text default '',
  guardian_phone text default '',
  address text default '',
  active boolean not null default true,
  password_migration_required boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_role_class_active on public.profiles(role, class_id, active);
create index if not exists idx_profiles_name on public.profiles(name);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at before update on public.profiles
for each row execute function public.set_updated_at();

-- Optional parent-child link table for future multi-device parent readiness
create table if not exists public.parent_children (
  parent_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (parent_id, student_id)
);

-- 2. Classes & Subjects & Enrollments
create table if not exists public.classes (
  id text primary key, -- e.g. 'class_5'
  class_id integer not null unique check (class_id between 1 and 10),
  name text not null check (char_length(name) between 1 and 60),
  section text default '',
  teacher_uid uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_classes_updated_at on public.classes;
create trigger trg_classes_updated_at before update on public.classes
for each row execute function public.set_updated_at();

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  class_id integer not null check (class_id between 1 and 10),
  name text not null check (char_length(name) between 1 and 60),
  code text default '',
  teacher_uid uuid references public.profiles(id) on delete set null,
  teacher_name text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_subjects_class_name on public.subjects(class_id, name);

drop trigger if exists trg_subjects_updated_at on public.subjects;
create trigger trg_subjects_updated_at before update on public.subjects
for each row execute function public.set_updated_at();

create table if not exists public.enrollments (
  id uuid primary key default gen_random_uuid(),
  student_uid uuid not null references public.profiles(id) on delete cascade,
  class_id integer not null check (class_id between 1 and 10),
  subject_id uuid references public.subjects(id) on delete set null,
  academic_session text not null default '2026-27',
  status text not null default 'active' check (status in ('active', 'completed', 'dropped')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Timetable
create table if not exists public.timetable_slots (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  class_id integer not null check (class_id between 1 and 10),
  subject_id text default '',
  subject_name text not null check (char_length(subject_name) between 1 and 60),
  teacher_uid uuid references public.profiles(id) on delete set null,
  teacher_name text not null default 'Teacher',
  day_of_week integer not null check (day_of_week between 1 and 6),
  start_time text not null check (start_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  end_time text not null check (end_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  room text default '',
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_timetable_class_day on public.timetable_slots(class_id, day_of_week, start_time);

drop trigger if exists trg_timetable_updated_at on public.timetable_slots;
create trigger trg_timetable_updated_at before update on public.timetable_slots
for each row execute function public.set_updated_at();

-- 4. Attendance (composite natural key guarantees no duplicate daily student attendance)
create table if not exists public.attendance (
  id text primary key, -- {class_id}_{date}_{student_uid}
  class_id integer not null check (class_id between 1 and 10),
  date date not null,
  student_uid uuid not null references public.profiles(id) on delete cascade,
  student_name text not null default '',
  status text not null check (status in ('present', 'absent', 'holiday')),
  note text not null default '',
  marked_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_id, date, student_uid)
);

create index if not exists idx_attendance_student_date on public.attendance(student_uid, date desc);
create index if not exists idx_attendance_class_date on public.attendance(class_id, date desc);

drop trigger if exists trg_attendance_updated_at on public.attendance;
create trigger trg_attendance_updated_at before update on public.attendance
for each row execute function public.set_updated_at();

-- 5. Study Materials & Recorded Lessons
create table if not exists public.materials (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  class_id integer not null check (class_id between 1 and 10),
  subject_name text not null default '',
  title text not null check (char_length(title) between 1 and 140),
  description text default '',
  file_name text default '',
  storage_path text default '',
  mime_type text default '',
  size_bytes bigint not null default 0,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_materials_class_created on public.materials(class_id, created_at desc);

drop trigger if exists trg_materials_updated_at on public.materials;
create trigger trg_materials_updated_at before update on public.materials
for each row execute function public.set_updated_at();

create table if not exists public.recorded_lessons (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  class_id integer not null check (class_id between 1 and 10),
  subject_name text not null default '',
  title text not null check (char_length(title) between 1 and 140),
  description text default '',
  source_type text not null default 'link' check (source_type in ('link', 'upload')),
  video_url text default '',
  storage_path text default '',
  duration_text text default '',
  view_count integer not null default 0,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_lessons_class_created on public.recorded_lessons(class_id, created_at desc);

drop trigger if exists trg_lessons_updated_at on public.recorded_lessons;
create trigger trg_lessons_updated_at before update on public.recorded_lessons
for each row execute function public.set_updated_at();

create table if not exists public.lesson_views (
  id text primary key, -- {lesson_id}_{student_uid}
  lesson_id text not null references public.recorded_lessons(id) on delete cascade,
  class_id integer not null check (class_id between 1 and 10),
  student_uid uuid not null references public.profiles(id) on delete cascade,
  views integer not null default 1,
  last_viewed_at timestamptz not null default now()
);

-- 6. Assignments & Submissions
create table if not exists public.assignments (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  class_id integer not null check (class_id between 1 and 10),
  subject_name text not null default '',
  title text not null check (char_length(title) between 1 and 140),
  instructions text default '',
  deadline timestamptz not null,
  max_marks integer not null default 100 check (max_marks > 0),
  allow_late_submission boolean not null default false,
  attachment_path text default '',
  attachment_name text default '',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_assignments_class_deadline on public.assignments(class_id, deadline asc);

drop trigger if exists trg_assignments_updated_at on public.assignments;
create trigger trg_assignments_updated_at before update on public.assignments
for each row execute function public.set_updated_at();

create table if not exists public.assignment_submissions (
  id text primary key, -- {assignment_id}_{student_uid}
  assignment_id text not null references public.assignments(id) on delete cascade,
  class_id integer not null check (class_id between 1 and 10),
  student_uid uuid not null references public.profiles(id) on delete cascade,
  student_name text not null default '',
  text_answer text default '',
  storage_path text default '',
  file_name text default '',
  mime_type text default '',
  size_bytes bigint not null default 0,
  is_late boolean not null default false,
  status text not null default 'submitted' check (status in ('submitted', 'graded')),
  marks numeric(6,2),
  feedback text default '',
  submitted_at timestamptz not null default now(),
  graded_at timestamptz,
  graded_by uuid references public.profiles(id) on delete set null,
  unique (assignment_id, student_uid)
);

create index if not exists idx_submissions_assignment on public.assignment_submissions(assignment_id, submitted_at desc);
create index if not exists idx_submissions_student on public.assignment_submissions(student_uid);

-- 7. Quizzes, Questions, Server-Only Answer Keys, & Attempts
create table if not exists public.quizzes (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  title text not null check (char_length(title) between 2 and 140),
  description text default '',
  class_id integer not null check (class_id between 1 and 10),
  subject_name text default '',
  type text not null default 'quiz' check (type in ('quiz', 'exam')),
  duration_minutes integer not null default 15 check (duration_minutes between 1 and 180),
  open_at timestamptz,
  close_at timestamptz,
  published boolean not null default false,
  release_answers boolean not null default false,
  results_published boolean not null default true,
  total_marks integer not null default 0,
  question_count integer not null default 0,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_quizzes_class_pub on public.quizzes(class_id, published, created_at desc);

drop trigger if exists trg_quizzes_updated_at on public.quizzes;
create trigger trg_quizzes_updated_at before update on public.quizzes
for each row execute function public.set_updated_at();

create table if not exists public.quiz_questions (
  id text primary key, -- {quiz_id}_{idx}
  quiz_id text not null references public.quizzes(id) on delete cascade,
  idx integer not null check (idx >= 0),
  text text not null,
  options jsonb not null, -- string[4]
  marks integer not null default 1 check (marks > 0),
  multi_select boolean not null default false,
  unique (quiz_id, idx)
);

-- Server-only answer keys (RLS denies ALL client reads/writes)
create table if not exists public.quiz_keys (
  quiz_id text primary key references public.quizzes(id) on delete cascade,
  answers jsonb not null,
  marks jsonb not null,
  multi_select jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.quiz_attempts (
  id text primary key, -- {quiz_id}_{student_uid}
  quiz_id text not null references public.quizzes(id) on delete cascade,
  class_id integer not null check (class_id between 1 and 10),
  type text not null default 'quiz',
  student_uid uuid not null references public.profiles(id) on delete cascade,
  student_name text not null default '',
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted')),
  started_at timestamptz not null default now(),
  answers jsonb,
  score integer,
  total integer,
  results_published boolean not null default true,
  submitted_at timestamptz,
  unique (quiz_id, student_uid)
);

create index if not exists idx_quiz_attempts_student on public.quiz_attempts(student_uid, submitted_at desc);

-- Private unpublished exam grades (server-only)
create table if not exists public.quiz_grades_private (
  id text primary key, -- {quiz_id}_{student_uid}
  quiz_id text not null references public.quizzes(id) on delete cascade,
  student_uid uuid not null references public.profiles(id) on delete cascade,
  score integer not null,
  total integer not null,
  submitted_at timestamptz not null default now()
);

-- 8. Fees, Payments, Refunds, Reminders & Razorpay Events
create table if not exists public.fee_records (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  student_uid uuid not null references public.profiles(id) on delete cascade,
  student_name text not null default '',
  class_id integer check (class_id between 1 and 10),
  title text not null check (char_length(title) between 2 and 120),
  amount_paise integer not null check (amount_paise > 0),
  paid_paise integer not null default 0,
  refunded_paise integer not null default 0,
  due_date date not null,
  status text not null default 'pending' check (status in ('pending', 'overdue', 'paid', 'refunded')),
  razorpay_order_id text,
  payment_id text,
  payment_method text,
  receipt_number text,
  refund_status text,
  last_payment_failure jsonb,
  paid_date date,
  paid_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_fee_records_student_due on public.fee_records(student_uid, due_date desc);
create index if not exists idx_fee_records_status_due on public.fee_records(status, due_date);
create index if not exists idx_fee_records_rzp_order on public.fee_records(razorpay_order_id);

drop trigger if exists trg_fee_records_updated_at on public.fee_records;
create trigger trg_fee_records_updated_at before update on public.fee_records
for each row execute function public.set_updated_at();

create table if not exists public.fee_payments (
  id text primary key, -- razorpay payment id or offline_{fee_id}
  fee_id text not null references public.fee_records(id) on delete cascade,
  student_uid uuid not null references public.profiles(id) on delete cascade,
  student_name text not null default '',
  class_id integer check (class_id between 1 and 10),
  title text not null default '',
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR',
  method text not null,
  reference text,
  razorpay_order_id text,
  razorpay_payment_id text,
  receipt_number text not null,
  status text not null,
  refund_status text,
  refunded_paise integer not null default 0,
  latest_refund_id text,
  source text,
  recorded_by uuid references public.profiles(id) on delete set null,
  paid_date date,
  paid_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_fee_payments_student_paid on public.fee_payments(student_uid, paid_at desc);

drop trigger if exists trg_fee_payments_updated_at on public.fee_payments;
create trigger trg_fee_payments_updated_at before update on public.fee_payments
for each row execute function public.set_updated_at();

create table if not exists public.fee_refunds (
  id text primary key, -- razorpay refund id
  payment_id text not null references public.fee_payments(id) on delete cascade,
  fee_id text references public.fee_records(id) on delete set null,
  student_uid uuid not null references public.profiles(id) on delete cascade,
  student_name text not null default '',
  class_id integer,
  amount_paise integer not null,
  currency text not null default 'INR',
  status text not null check (status in ('created', 'processed', 'failed')),
  applied_to_totals boolean not null default false,
  failure_reason text,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.payment_failures (
  id text primary key,
  fee_id text not null references public.fee_records(id) on delete cascade,
  student_uid uuid not null references public.profiles(id) on delete cascade,
  razorpay_order_id text,
  razorpay_payment_id text,
  error_code text,
  error_description text,
  created_at timestamptz not null default now()
);

create table if not exists public.fee_reminders (
  id text primary key, -- {fee_id}_{type}_{date}
  fee_id text not null references public.fee_records(id) on delete cascade,
  student_uid uuid not null references public.profiles(id) on delete cascade,
  student_name text not null default '',
  title text not null default '',
  amount_paise integer not null,
  due_date date not null,
  type text not null check (type in ('upcoming_3d', 'due_today', 'overdue_3d')),
  date date not null,
  triggered_by text not null default 'scheduler',
  sent_at timestamptz not null default now()
);

create index if not exists idx_fee_reminders_student_sent on public.fee_reminders(student_uid, sent_at desc);

-- Server-only Razorpay webhook idempotency log
create table if not exists public.razorpay_events (
  id text primary key,
  event_id text not null,
  event_name text not null,
  status text not null check (status in ('processing', 'processed', 'error')),
  outcome jsonb,
  error_message text,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 9. Live Classes, Announcements, Chat, Notifications & Preferences
create table if not exists public.live_classes (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  class_id integer not null check (class_id between 1 and 10),
  subject_id text default '',
  subject_name text default '',
  title text not null check (char_length(title) between 2 and 120),
  scheduled_at timestamptz not null,
  duration_minutes integer not null default 45 check (duration_minutes between 10 and 180),
  room_name text not null,
  join_url text not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'ended')),
  teacher_uid uuid references public.profiles(id) on delete set null,
  teacher_name text not null default 'Teacher',
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_live_classes_class_sched on public.live_classes(class_id, scheduled_at desc);

drop trigger if exists trg_live_classes_updated_at on public.live_classes;
create trigger trg_live_classes_updated_at before update on public.live_classes
for each row execute function public.set_updated_at();

create table if not exists public.announcements (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  title text not null check (char_length(title) between 2 and 140),
  body text not null check (char_length(body) between 2 and 2000),
  target_class_id text not null default 'all', -- 'all' or '1'..'10'
  created_by uuid references public.profiles(id) on delete set null,
  created_by_name text not null default 'Teacher',
  created_at timestamptz not null default now()
);

create index if not exists idx_announcements_created on public.announcements(created_at desc);

create table if not exists public.conversations (
  id text primary key, -- {teacher_uid}_{student_uid}
  teacher_uid uuid not null references public.profiles(id) on delete cascade,
  teacher_name text not null default 'Teacher',
  student_uid uuid not null references public.profiles(id) on delete cascade,
  student_name text not null default 'Student',
  class_id integer,
  last_message text default '',
  last_sender_uid uuid,
  last_at timestamptz not null default now(),
  unread_teacher integer not null default 0,
  unread_student integer not null default 0
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id text not null references public.conversations(id) on delete cascade,
  sender_uid uuid not null references public.profiles(id) on delete cascade,
  sender_name text not null default '',
  text text not null check (char_length(text) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_conv_created on public.messages(conversation_id, created_at asc);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null default 'info',
  title text not null check (char_length(title) <= 140),
  body text not null check (char_length(body) <= 500),
  link_hash text not null default '#home',
  event_key text unique, -- prevents duplicate notifications for same logical event
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user_read on public.notifications(user_id, read, created_at desc);

create table if not exists public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  push_enabled boolean not null default true,
  attendance_alerts boolean not null default true,
  fee_reminders boolean not null default true,
  assignment_updates boolean not null default true,
  quiz_updates boolean not null default true,
  announcements boolean not null default true,
  chat_messages boolean not null default true,
  timetable_changes boolean not null default true,
  onesignal_subscription_id text,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_notif_prefs_updated_at on public.notification_preferences;
create trigger trg_notif_prefs_updated_at before update on public.notification_preferences
for each row execute function public.set_updated_at();

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_key text,
  target_type text not null, -- user, class, role
  target_value text not null,
  status text not null check (status in ('queued', 'accepted', 'delivered', 'failed', 'skipped')),
  onesignal_id text,
  recipient_count integer not null default 0,
  error_message text,
  response_meta jsonb,
  created_at timestamptz not null default now()
);

-- 10. Audit Logs & Rate Limits (server-managed)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  actor_uid text not null,
  target text default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_created on public.audit_logs(created_at desc);

create table if not exists public.rate_limits (
  id text primary key,
  scope text not null,
  count integer not null default 1,
  window_start_ms bigint not null,
  updated_at timestamptz not null default now()
);
