-- Tution X — Phase 6 Realtime Publication & Phase 8 Free-Tier Fee Reminder Scheduling Notes

-- Enable Postgres Changes Realtime on key collaborative/live tables
do $$
begin
  alter publication supabase_realtime add table public.conversations;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.announcements;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.fee_records;
exception when duplicate_object then null;
end $$;

-- Note on Free-Tier Fee Reminder Scheduling:
-- Supabase Free Plan supports Edge Functions and pg_cron / pg_net when enabled, OR you can run:
--   1) Vercel Cron / GitHub Actions scheduled workflow calling POST /api/cron/fee-reminders
--      with Authorization: Bearer <CRON_SECRET> daily at 03:30 UTC (09:00 AM IST), OR
--   2) Long-running Node scheduler: `node backend/server/scheduler.js`
-- All triggers share `runFeeReminders()` with `fee_reminders(id = {fee_id}_{type}_{date})` deduplication.
