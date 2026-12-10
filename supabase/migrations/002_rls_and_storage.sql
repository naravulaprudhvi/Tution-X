-- Tution X — Phase 3 Row Level Security (RLS) & Private Storage Bucket Policies
-- Zero client trust: roles and class ownership always read from authenticated JWT + profiles table.

-- Helper functions (SECURITY DEFINER avoids infinite recursion in profiles RLS)
create or replace function public.current_profile()
returns public.profiles
language sql
stable
security definer
set search_path = public
as $$
  select * from public.profiles where id = auth.uid() limit 1;
$$;

create or replace function public.is_active_teacher()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('teacher', 'admin') and active = true
  );
$$;

create or replace function public.is_active_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and active = true
  );
$$;

create or replace function public.is_active_student()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'student' and active = true
  );
$$;

create or replace function public.current_student_class()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select class_id from public.profiles
  where id = auth.uid() and role = 'student' and active = true
  limit 1;
$$;

create or replace function public.is_linked_parent_of(stu_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    join public.parent_children pc on pc.parent_id = p.id
    where p.id = auth.uid() and p.role = 'parent' and p.active = true and pc.student_id = stu_uid
  );
$$;

create or replace function public.parent_has_class(cid integer)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    join public.parent_children pc on pc.parent_id = p.id
    join public.profiles s on s.id = pc.student_id
    where p.id = auth.uid() and p.role = 'parent' and p.active = true and s.class_id = cid
  );
$$;

-- Enable RLS on ALL tables
alter table public.profiles enable row level security;
alter table public.parent_children enable row level security;
alter table public.classes enable row level security;
alter table public.subjects enable row level security;
alter table public.enrollments enable row level security;
alter table public.timetable_slots enable row level security;
alter table public.attendance enable row level security;
alter table public.materials enable row level security;
alter table public.recorded_lessons enable row level security;
alter table public.lesson_views enable row level security;
alter table public.assignments enable row level security;
alter table public.assignment_submissions enable row level security;
alter table public.quizzes enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_keys enable row level security;
alter table public.quiz_attempts enable row level security;
alter table public.quiz_grades_private enable row level security;
alter table public.fee_records enable row level security;
alter table public.fee_payments enable row level security;
alter table public.fee_refunds enable row level security;
alter table public.payment_failures enable row level security;
alter table public.fee_reminders enable row level security;
alter table public.razorpay_events enable row level security;
alter table public.live_classes enable row level security;
alter table public.announcements enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.audit_logs enable row level security;
alter table public.rate_limits enable row level security;

-- PROFILES
-- Owners can read their own profile (so disabled/inactive accounts detect active=false cleanly);
-- Teachers/Admins can read profiles; Parents can read linked children.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select
using (
  auth.uid() = id
  or public.is_active_teacher()
  or public.is_linked_parent_of(id)
);

-- Active student may ONLY update guardian_name, guardian_phone, address, avatar_path (protected fields locked via trigger below)
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles for update
using (auth.uid() = id and active = true)
with check (auth.uid() = id);

create or replace function public.guard_profile_client_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Service role (auth.uid() is null) may mutate any column
  if auth.uid() is null then
    return new;
  end if;
  -- Non-service clients can never change role, active, class_id, student_id, email, subjects, or created_by
  if new.role is distinct from old.role
     or new.active is distinct from old.active
     or new.class_id is distinct from old.class_id
     or new.student_id is distinct from old.student_id
     or new.email is distinct from old.email
     or new.username is distinct from old.username
     or new.subjects is distinct from old.subjects
     or new.created_by is distinct from old.created_by then
    raise exception 'Protected profile fields can only be updated by the backend server.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_update on public.profiles;
create trigger trg_guard_profile_update before update on public.profiles
for each row execute function public.guard_profile_client_update();

-- PARENT_CHILDREN (read-only for owner/teacher)
create policy parent_children_select on public.parent_children for select
using (auth.uid() = parent_id or public.is_active_teacher());

-- CLASSES & SUBJECTS & ENROLLMENTS
create policy classes_select on public.classes for select
using (public.is_active_teacher() or public.is_active_student() or exists (select 1 from public.parent_children pc where pc.parent_id = auth.uid()));
create policy classes_write_teacher on public.classes for all
using (public.is_active_teacher()) with check (public.is_active_teacher());

create policy subjects_select on public.subjects for select
using (public.is_active_teacher() or (public.is_active_student() and class_id = public.current_student_class()) or public.parent_has_class(class_id));
create policy subjects_write_teacher on public.subjects for all
using (public.is_active_teacher()) with check (public.is_active_teacher());

create policy enrollments_select on public.enrollments for select
using (public.is_active_teacher() or (public.is_active_student() and student_uid = auth.uid()) or public.is_linked_parent_of(student_uid));

-- TIMETABLE
create policy timetable_select on public.timetable_slots for select
using (public.is_active_teacher() or (public.is_active_student() and class_id = public.current_student_class()) or public.parent_has_class(class_id));
create policy timetable_delete_teacher on public.timetable_slots for delete
using (public.is_active_teacher());

-- ATTENDANCE (write via backend server only)
create policy attendance_select on public.attendance for select
using (public.is_active_teacher() or (public.is_active_student() and student_uid = auth.uid()) or public.is_linked_parent_of(student_uid));

-- MATERIALS & RECORDED LESSONS & LESSON VIEWS
create policy materials_select on public.materials for select
using (public.is_active_teacher() or (public.is_active_student() and class_id = public.current_student_class()) or public.parent_has_class(class_id));
create policy materials_write_teacher on public.materials for all
using (public.is_active_teacher()) with check (public.is_active_teacher());

create policy lessons_select on public.recorded_lessons for select
using (public.is_active_teacher() or (public.is_active_student() and class_id = public.current_student_class()) or public.parent_has_class(class_id));
create policy lessons_write_teacher on public.recorded_lessons for all
using (public.is_active_teacher()) with check (public.is_active_teacher());

create policy lesson_views_select on public.lesson_views for select
using (public.is_active_teacher() or (public.is_active_student() and student_uid = auth.uid()) or public.is_linked_parent_of(student_uid));

-- ASSIGNMENTS & SUBMISSIONS
create policy assignments_select on public.assignments for select
using (public.is_active_teacher() or (public.is_active_student() and class_id = public.current_student_class()) or public.parent_has_class(class_id));
create policy assignments_write_teacher on public.assignments for all
using (public.is_active_teacher()) with check (public.is_active_teacher());

create policy submissions_select on public.assignment_submissions for select
using (public.is_active_teacher() or (public.is_active_student() and student_uid = auth.uid()) or public.is_linked_parent_of(student_uid));

-- QUIZZES, QUESTIONS, ATTEMPTS (quiz_keys & quiz_grades_private have ZERO client policies!)
create policy quizzes_select on public.quizzes for select
using (
  public.is_active_teacher()
  or (public.is_active_student() and class_id = public.current_student_class() and published = true)
  or (public.parent_has_class(class_id) and published = true)
);
create policy quizzes_write_teacher on public.quizzes for all
using (public.is_active_teacher()) with check (public.is_active_teacher());

create policy quiz_questions_select on public.quiz_questions for select
using (
  public.is_active_teacher()
  or exists (
    select 1 from public.quizzes q
    where q.id = quiz_id and q.published = true and (
      (public.is_active_student() and q.class_id = public.current_student_class())
      or public.parent_has_class(q.class_id)
    )
  )
);
create policy quiz_questions_write_teacher on public.quiz_questions for all
using (public.is_active_teacher()) with check (public.is_active_teacher());

create policy quiz_attempts_select on public.quiz_attempts for select
using (public.is_active_teacher() or (public.is_active_student() and student_uid = auth.uid()) or public.is_linked_parent_of(student_uid));

-- FEES, PAYMENTS, REFUNDS, REMINDERS
create policy fee_records_select on public.fee_records for select
using (public.is_active_teacher() or (public.is_active_student() and student_uid = auth.uid()) or public.is_linked_parent_of(student_uid));

create policy fee_payments_select on public.fee_payments for select
using (public.is_active_teacher() or (public.is_active_student() and student_uid = auth.uid()) or public.is_linked_parent_of(student_uid));

create policy fee_refunds_select on public.fee_refunds for select
using (public.is_active_teacher() or (public.is_active_student() and student_uid = auth.uid()) or public.is_linked_parent_of(student_uid));

create policy payment_failures_select on public.payment_failures for select
using (public.is_active_teacher() or (public.is_active_student() and student_uid = auth.uid()) or public.is_linked_parent_of(student_uid));

create policy fee_reminders_select on public.fee_reminders for select
using (public.is_active_teacher() or (public.is_active_student() and student_uid = auth.uid()) or public.is_linked_parent_of(student_uid));

-- LIVE CLASSES, ANNOUNCEMENTS, CHAT, NOTIFICATIONS
create policy live_classes_select on public.live_classes for select
using (public.is_active_teacher() or (public.is_active_student() and class_id = public.current_student_class()) or public.parent_has_class(class_id));

create policy announcements_select on public.announcements for select
using (
  public.is_active_teacher()
  or (public.is_active_student() and (target_class_id = 'all' or target_class_id = public.current_student_class()::text))
  or (target_class_id = 'all' or (target_class_id ~ '^\d+$' and public.parent_has_class(target_class_id::integer)))
);
create policy announcements_write_teacher on public.announcements for all
using (public.is_active_teacher()) with check (public.is_active_teacher());

create policy conversations_select on public.conversations for select
using ((public.is_active_teacher() or public.is_active_student()) and (teacher_uid = auth.uid() or student_uid = auth.uid()));

create policy messages_select on public.messages for select
using (
  exists (
    select 1 from public.conversations c
    where c.id = conversation_id and (c.teacher_uid = auth.uid() or c.student_uid = auth.uid())
  )
);

create policy notifications_select on public.notifications for select
using (user_id = auth.uid() and (public.is_active_teacher() or public.is_active_student()));
create policy notifications_update_read on public.notifications for update
using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy notif_prefs_owner on public.notification_preferences for all
using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy notif_deliveries_teacher on public.notification_deliveries for select
using (public.is_active_teacher());

create policy audit_logs_teacher on public.audit_logs for select
using (public.is_active_teacher());

-- PRIVATE SUPABASE STORAGE BUCKETS & POLICIES
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('study-materials', 'study-materials', false, 26214400, array['application/pdf','image/jpeg','image/png','text/plain','application/msword','application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('recorded-lessons', 'recorded-lessons', false, 104857600, array['video/mp4','video/webm','video/quicktime']),
  ('assignments-teacher', 'assignments-teacher', false, 10485760, array['application/pdf','image/jpeg','image/png','text/plain','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  ('assignment-submissions', 'assignment-submissions', false, 5242880, array['application/pdf','image/jpeg','image/png']),
  ('avatars', 'avatars', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Storage RLS (bucket_id + folder class_id / uid ownership)
drop policy if exists storage_teacher_all on storage.objects;
create policy storage_teacher_all on storage.objects for all
using (public.is_active_teacher() and bucket_id in ('study-materials','recorded-lessons','assignments-teacher','assignment-submissions','avatars'))
with check (public.is_active_teacher() and bucket_id in ('study-materials','recorded-lessons','assignments-teacher','assignment-submissions','avatars'));

drop policy if exists storage_student_read_class on storage.objects;
create policy storage_student_read_class on storage.objects for select
using (
  public.is_active_student()
  and bucket_id in ('study-materials','recorded-lessons','assignments-teacher')
  and (storage.foldername(name))[1] = public.current_student_class()::text
);

drop policy if exists storage_student_submission_rw on storage.objects;
create policy storage_student_submission_rw on storage.objects for all
using (
  public.is_active_student()
  and bucket_id = 'assignment-submissions'
  and (storage.foldername(name))[1] = public.current_student_class()::text
  and (storage.foldername(name))[3] = auth.uid()::text
)
with check (
  public.is_active_student()
  and bucket_id = 'assignment-submissions'
  and (storage.foldername(name))[1] = public.current_student_class()::text
  and (storage.foldername(name))[3] = auth.uid()::text
);

drop policy if exists storage_avatar_owner on storage.objects;
create policy storage_avatar_owner on storage.objects for all
using (
  auth.uid() is not null
  and bucket_id = 'avatars'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  auth.uid() is not null
  and bucket_id = 'avatars'
  and (storage.foldername(name))[1] = auth.uid()::text
);
