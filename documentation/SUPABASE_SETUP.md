# Tution X — Supabase Setup Guide (Free Plan)

## 1. Create a Supabase Project
1. Sign in at [supabase.com](https://supabase.com) and create a new project (Free Plan).
2. Choose a region closest to India (for example `ap-south-1` Mumbai) and save your database password securely.
3. Open **Project Settings -> API** and copy:
   - `Project URL` (`SUPABASE_URL`)
   - `anon` / `public` key (`SUPABASE_ANON_KEY`)
   - `service_role` secret key (`SUPABASE_SERVICE_ROLE_KEY`) — **server-only, never commit or put in frontend**.

## 2. Apply SQL Migrations (Exact Order)
Open **SQL Editor -> New query** in Supabase Dashboard and run the three migration files in order:
1. `supabase/migrations/001_schema.sql` — Creates all 32 normalized PostgreSQL tables, constraints, FKs, indexes, and `updated_at` triggers.
2. `supabase/migrations/002_rls_and_storage.sql` — Enables Row Level Security (RLS) on every table, creates security-definer helper functions, creates column protection trigger `guard_profile_client_update`, and creates all 5 private Storage buckets (`study-materials`, `recorded-lessons`, `assignments-teacher`, `assignment-submissions`, `avatars`).
3. `supabase/migrations/003_realtime_and_cron.sql` — Registers `conversations`, `messages`, `notifications`, `announcements`, and `fee_records` in the `supabase_realtime` publication.

## 3. Configure Authentication Settings
1. Open **Authentication -> Providers -> Email**:
   - Ensure Email provider is enabled.
   - Disable public signups if desired, OR leave enabled while relying on teacher-only provisioning (Tution X disables public signup UI and provisions students strictly via `POST /api/rpc/createStudent` using `auth.admin.createUser`).
2. Open **Authentication -> URL Configuration**:
   - Set **Site URL** to your production domain (e.g. `https://tution-x.vercel.app`) or `http://localhost:3000` during local dev.
   - Add Redirect URLs:
     - `http://localhost:3000/index.html`
     - `https://<your-vercel-domain>/index.html`

## 4. Configure Local Environment & Seed Initial Accounts
1. Copy `.env.example` to `.env` in `C:\tution-x\.env` and fill `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`.
2. Run:
   ```bash
   npm run seed
   ```
   This seeds `teacher@gmail.com` (`teacher123`), `student1@tutionx.test` (`student123`, Class 5), `student2@tutionx.test` (`student123`, Class 8), sample classes, subjects, timetable slots, attendance, assignment, quiz + answer key (`quiz_keys`), fee records, and welcome announcement.

## 5. Free Plan Notes
- Supabase Free Plan supports up to 50,000 MAUs, 500 MB PostgreSQL storage, 1 GB file storage, and 2 GB bandwidth cleanly without billing.
- Built-in `pg_cron` may vary by free-tier project; therefore Tution X triggers daily fee due reminders via Node scheduler (`npm run scheduler`) or Vercel Cron calling `/api/cron/fee-reminders` with `Authorization: Bearer <CRON_SECRET>`.
