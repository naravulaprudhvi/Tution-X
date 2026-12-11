-- Tution X Migration 006: Google Meet Live Classes, Protected Links, OAuth Integrations, Join Activity & Reminder Logs
-- Non-destructive migration: preserves all existing live_classes and attendance records.

alter table public.live_classes
  add column if not exists description text not null default '',
  add column if not exists meeting_provider text not null default 'google_meet',
  add column if not exists google_space_name text not null default '',
  add column if not exists google_event_id text not null default '',
  add column if not exists end_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_reason text not null default '';

-- Backfill end_at cleanly for existing scheduled/live/ended rows
update public.live_classes
set end_at = scheduled_at + make_interval(mins => greatest(10, coalesce(duration_minutes, 45)))
where end_at is null;

-- Extend lifecycle statuses cleanly while preserving existing 'ended' rows
alter table public.live_classes drop constraint if exists live_classes_status_check;
alter table public.live_classes
  add constraint live_classes_status_check
  check (status in ('scheduled', 'starting_soon', 'live', 'completed', 'ended', 'cancelled'));

create index if not exists idx_live_classes_teacher_window
  on public.live_classes(teacher_uid, scheduled_at, end_at);

-- Protected Google Meet link store: students cannot inspect meeting URLs via direct table REST queries.
create table if not exists public.live_class_links (
  live_class_id text primary key references public.live_classes(id) on delete cascade,
  meeting_url text not null,
  meeting_code text not null default '',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_live_class_links_updated_at on public.live_class_links;
create trigger trg_live_class_links_updated_at before update on public.live_class_links
for each row execute function public.set_updated_at();

alter table public.live_class_links enable row level security;

drop policy if exists live_class_links_teacher_only on public.live_class_links;
create policy live_class_links_teacher_only on public.live_class_links
for all using (public.is_active_teacher())
with check (public.is_active_teacher());

-- Online class join activity & teacher attendance verification log
create table if not exists public.live_class_attendance (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  live_class_id text not null references public.live_classes(id) on delete cascade,
  class_id integer not null check (class_id between 1 and 10),
  student_uid uuid not null references public.profiles(id) on delete cascade,
  student_name text not null default '',
  join_clicked_at timestamptz,
  last_clicked_at timestamptz,
  click_count integer not null default 0,
  attendance_status text not null default 'attendance_pending'
    check (attendance_status in ('attendance_pending', 'verified_present', 'absent')),
  verified_by uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  synced_date date,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (live_class_id, student_uid)
);

create index if not exists idx_live_class_att_session
  on public.live_class_attendance(live_class_id, attendance_status);
create index if not exists idx_live_class_att_student
  on public.live_class_attendance(student_uid, created_at desc);

drop trigger if exists trg_live_class_attendance_updated_at on public.live_class_attendance;
create trigger trg_live_class_attendance_updated_at before update on public.live_class_attendance
for each row execute function public.set_updated_at();

alter table public.live_class_attendance enable row level security;

drop policy if exists live_class_attendance_select on public.live_class_attendance;
create policy live_class_attendance_select on public.live_class_attendance
for select using (
  public.is_active_teacher()
  or (public.is_active_student() and student_uid = auth.uid())
);

drop policy if exists live_class_attendance_teacher_write on public.live_class_attendance;
create policy live_class_attendance_teacher_write on public.live_class_attendance
for all using (public.is_active_teacher())
with check (public.is_active_teacher());

-- Server-only encrypted Google OAuth credentials per teacher (no client access)
create table if not exists public.teacher_integrations (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  teacher_uid uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('google_meet')),
  google_email text not null default '',
  encrypted_access_token text not null default '',
  encrypted_refresh_token text not null default '',
  token_expires_at timestamptz,
  scopes text not null default '',
  status text not null default 'connected' check (status in ('connected', 'disconnected', 'error')),
  last_error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (teacher_uid, provider)
);

drop trigger if exists trg_teacher_integrations_updated_at on public.teacher_integrations;
create trigger trg_teacher_integrations_updated_at before update on public.teacher_integrations
for each row execute function public.set_updated_at();

alter table public.teacher_integrations enable row level security;
revoke all on public.teacher_integrations from anon, authenticated;

-- Deduplicated live class reminders (15m / 5m / manual / lifecycle alerts)
create table if not exists public.class_reminders (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  live_class_id text not null references public.live_classes(id) on delete cascade,
  reminder_type text not null,
  sent_by uuid references public.profiles(id) on delete set null,
  sent_at timestamptz not null default now(),
  recipient_count integer not null default 0,
  unique (live_class_id, reminder_type)
);

alter table public.class_reminders enable row level security;

drop policy if exists class_reminders_teacher_only on public.class_reminders;
create policy class_reminders_teacher_only on public.class_reminders
for all using (public.is_active_teacher())
with check (public.is_active_teacher());
