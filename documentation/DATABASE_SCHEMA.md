# Tution X — PostgreSQL Database Schema & Security Model

Schema source: [supabase/migrations/001_schema.sql](../supabase/migrations/001_schema.sql) and [supabase/migrations/002_rls_and_storage.sql](../supabase/migrations/002_rls_and_storage.sql).

## Core Entity Groups

### 1. Identity & Relationships
- **`profiles`** (`id uuid PK -> auth.users(id)`): Application profile holding `role` (`student`, `teacher`, `parent`, `admin`), `name`, `email`, `username`, `phone_number`, `student_id`, `class_id` (1–10), `subjects[]`, `guardian_name`, `guardian_phone`, `address`, `active`, `password_migration_required`. Protected trigger `guard_profile_client_update` prevents students from editing `role`, `active`, `class_id`, `student_id`, `email`, `username`, `subjects`, `created_by`.
- **`parent_children`** (`parent_id, student_id`): Optional explicit parent-to-student link table ready for multi-device parent logins if added later.

### 2. Classes, Subjects, Enrollments & Timetable
- **`classes`** (`id text PK` e.g. `class_5`, `class_id integer UNIQUE`)
- **`subjects`** (`id uuid PK`, `class_id`, `name`, `code`, `teacher_uid`)
- **`enrollments`** (`id uuid PK`, `student_uid`, `class_id`, `subject_id`, `academic_session`, `status`)
- **`timetable_slots`** (`id text PK`, `class_id`, `subject_name`, `day_of_week` 1–6, `start_time`, `end_time`, `room`) — Server RPC `saveTimetableSlot` rejects overlapping slots within the same class (`409 conflict`).

### 3. Attendance
- **`attendance`** (`id text PK = {class_id}_{date}_{student_uid}`, `UNIQUE (class_id, date, student_uid)`): Prevents duplicate daily entries. Manual entry only via `saveAttendance`. Corrections automatically insert entries in `audit_logs` and notify students.

### 4. Study Materials & Recorded Lessons
- **`materials`** (`id`, `class_id`, `subject_name`, `title`, `storage_path`, `mime_type`, `size_bytes`)
- **`recorded_lessons`** (`id`, `class_id`, `subject_name`, `title`, `source_type` `link|upload`, `video_url`, `storage_path`, `view_count`)
- **`lesson_views`** (`id = {lesson_id}_{student_uid}`)

### 5. Assignments & Submissions
- **`assignments`** (`id`, `class_id`, `subject_name`, `title`, `deadline`, `max_marks`, `allow_late_submission`, `attachment_path`)
- **`assignment_submissions`** (`id = {assignment_id}_{student_uid}`, `UNIQUE (assignment_id, student_uid)`): `submitAssignment` computes `is_late` using server UTC clock, enforces class ownership, rejects closed strict deadlines, and notifies teachers.

### 6. Quizzes, Question Isolation & Server-Side Grading
- **`quizzes`** (`id`, `type` `quiz|exam`, `class_id`, `duration_minutes`, `open_at`, `close_at`, `published`, `release_answers`, `results_published`)
- **`quiz_questions`** (`id`, `quiz_id`, `question_index`, `text`, `options jsonb`, `marks`, `multi_select`) — Contains NO answer keys.
- **`quiz_keys`** (`quiz_id PK`, `answers jsonb`, `marks jsonb`, `multi_select jsonb`) — **Zero client RLS policies**; readable only by backend `service_role`.
- **`quiz_attempts`** (`id = {quiz_id}_{student_uid}`, `UNIQUE (quiz_id, student_uid)`) & **`quiz_grades_private`** (holds hidden exam scores until `publishQuizResults`).

### 7. Fees, Razorpay Payments, Refunds & Reminders
- **`fee_records`** (`id`, `student_uid`, `class_id`, `title`, `amount_paise`, `paid_paise`, `due_date`, `status`, `razorpay_order_id`, `receipt_number`)
- **`fee_payments`** (`id = razorpayPaymentId | offline_{feeId}`, `fee_id`, `amount_paise`, `method`, `receipt_number`, `refund_status`, `refunded_paise`)
- **`fee_refunds`**, **`payment_failures`**, **`fee_reminders`** (`id = {feeId}_{type}_{YYYY-MM-DD}`), **`razorpay_events`** (webhook event idempotency log; server-only).

### 8. Live Classes (Google Meet), Announcements, Chat & Notifications
- **`live_classes`** (`id`, `class_id`, `subject_name`, `title`, `description`, `scheduled_at`, `end_at`, `duration_minutes`, `meeting_provider`, `status` `scheduled|starting_soon|live|completed|ended|cancelled`) — Keeps public `join_url` blank for new sessions so students cannot inspect Meet links prior to `live`.
- **`live_class_links`** (`live_class_id PK`, `meeting_url`, `meeting_code`, `created_by`) — **Teacher-only RLS** (`is_active_teacher()`); students obtain validated Meet URLs exclusively via `requestJoinLiveClass` RPC when `status = 'live'`.
- **`live_class_attendance`** (`live_class_id`, `student_uid`, `join_clicked_at`, `click_count`, `attendance_status` `attendance_pending|verified_present|absent`, `verified_by`, `synced_date`) — Records student join clicks as pending until teacher verification.
- **`teacher_integrations`** (`teacher_uid`, `provider` `google_meet`, `google_email`, `encrypted_access_token`, `encrypted_refresh_token`, `status`) — **Service-role only** (RLS enabled, `anon`/`authenticated` revoked; stores AES-256-GCM encrypted OAuth tokens).
- **`class_reminders`** (`live_class_id`, `reminder_type` `15m|5m|starting_soon|live_now|cancelled`, `sent_at`) — Prevents duplicate reminder notifications.
- **`announcements`** (`id`, `target_class_id` `all` or `1..10`, `title`, `body`)
- **`conversations`** (`id = {teacher_uid}_{student_uid}`) & **`messages`** (`conversation_id`, `sender_uid`, `text`)
- **`notifications`** (`user_id`, `type`, `title`, `body`, `link_hash`, `event_key UNIQUE`, `read`)
- **`notification_preferences`** (`user_id PK`, `push_enabled`, per-category booleans)
- **`notification_deliveries`** (`event_key`, `status`, `onesignal_id`, `recipient_count`, `error_message`)
- **`audit_logs`**, **`rate_limits`** (server-only).
