# Google Meet Integration Guide (Tution X)

Tution X uses **Google Meet** for live online classes on Classes 1–10 with a **₹0 budget default** and an **optional Google Workspace OAuth integration**.

---

## Method A: Manual Google Meet Links (Mandatory, ₹0, Recommended)

Works out-of-the-box with **no Google Cloud project, no OAuth consent screen, and no billing**:

1. Apply database migration `supabase/migrations/006_google_meet.sql` in **Supabase SQL Editor**.
2. In the Teacher dashboard (`#live`), click **Open Google Meet** (`https://meet.google.com/new`) to create a Google Meet room.
3. Copy the meeting link (for example `https://meet.google.com/abc-defg-hij`).
4. Paste it into **Schedule Google Meet Class**, choose Class 1–10, subject, title, date/time, and duration.
5. Backend (`createLiveClass` / `updateLiveClass`) enforces:
   - Official `https://meet.google.com/...` URL only (rejects `/new`, Jitsi, non-HTTPS, credentials, ports, and open-redirect query parameters).
   - No overlapping active classes for the same teacher.
   - Protected link storage in `public.live_class_links` (teacher-only RLS) so students cannot inspect the link before the teacher marks the class `Live now`.
6. When class begins, click **Start class** (marks session `Live now` and triggers OneSignal push + in-app notification to enrolled active students).
7. Students tap **Join class** -> backend `requestJoinLiveClass` verifies active enrollment in that exact class + `status = 'live'`, logs `attendance_pending`, and opens Google Meet cleanly.
8. After class, click **Verify attendance** to review join timestamps/clicks and sync verified presence into the daily `attendance` ledger.

---

## Method B: Optional Google OAuth 2.0 & Calendar Auto-Creation

### Important Account Limitation
Google Workspace accounts allow Calendar API `conferenceData.createRequest` (`hangoutsMeet`) and Meet REST API space creation reliably. **Free personal `@gmail.com` accounts** often reject programmatic Meet creation on external OAuth apps, and **participant duration/join logs** via Google Meet REST API / Reports API require Google Workspace editions.

### Setup Steps (If Using Google Workspace)
1. Open [Google Cloud Console](https://console.cloud.google.com/), create or select a project.
2. Enable **Google Calendar API**.
3. Configure **OAuth consent screen**:
   - User Type: External (Testing mode with teacher email as Test User, or Internal if using Workspace organization).
   - Scopes: `https://www.googleapis.com/auth/calendar.events` and `https://www.googleapis.com/auth/userinfo.email`.
4. Create **Credentials -> OAuth 2.0 Client ID -> Web application**:
   - Authorized redirect URI (Production): `https://tution-x.vercel.app/api/oauth/google/callback`
   - Authorized redirect URI (Local dev): `http://localhost:3000/api/oauth/google/callback`
5. Set backend environment variables in Vercel Project Settings (NEVER expose on frontend):
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REDIRECT_URI` (optional override)
   - `GOOGLE_TOKEN_ENCRYPTION_KEY` (generate a random 64-character hex string for AES-256-GCM token encryption)
6. Teachers can connect/disconnect in `#live`. If an account rejects auto-creation, Tution X falls back seamlessly to **Method A** manual links.

---

## Free-Tier Pre-Class Reminder Scheduling (Vercel Hobby Plan)

Vercel's free **Hobby** plan allows at most 1 scheduled cron per day, which cannot run 5-minute pre-class polling natively.

Options at ₹0:
1. **Built-in Teacher Trigger**: Teachers can click **Remind** (`sendLiveClassReminder`) on any scheduled class anytime.
2. **External Free Scheduler**: Configure a free cron trigger (e.g., GitHub Actions scheduled every 5–10 minutes or cron-job.org) to call:
   - `GET https://tution-x.vercel.app/api/cron/class-reminders`
   - Header: `Authorization: Bearer <CRON_SECRET>`
   - Deduplicates 15-minute and 5-minute reminders via `public.class_reminders`.
