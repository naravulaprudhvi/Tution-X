# Tution X — OneSignal Web Push Setup Guide (Free Plan)

Tution X uses **OneSignal Web SDK v16** for browser push notifications across desktop and Android Chrome (replacing Firebase Cloud Messaging completely).

## 1. Create OneSignal Web Push App
1. Sign in at [onesignal.com](https://onesignal.com) and create a new **Web** app on the free plan.
2. Configure **Typical Site** (recommended):
   - **Site Name**: `Tution X`
   - **Site URL**: `https://<your-vercel-domain>` (or `http://localhost:3000` for local testing)
   - **Service Worker**: Leave default filename `OneSignalSDKWorker.js` at root scope `/` (already included at `frontend/OneSignalSDKWorker.js`).
3. Open **Settings -> Keys & IDs** and copy:
   - **OneSignal App ID** -> set as `ONESIGNAL_APP_ID` in `.env` and Vercel Environment Variables.
   - **REST API Key** -> set as `ONESIGNAL_REST_API_KEY` in `.env` and Vercel server-only Environment Variables (**NEVER place in frontend code**).

## 2. How User Targeting & Privacy Work
1. When an authenticated student or teacher opens `dashboard.html`, `frontend/assets/js/services/onesignalService.js` initializes OneSignal v16 and calls `OneSignal.login(<supabase_uuid>)` so OneSignal maps browser subscriptions directly to Supabase user IDs (`external_id`).
2. When the user signs out, `logoutOneSignal()` calls `OneSignal.logout()` so shared devices do not receive previous-user alerts.
3. Users can opt in explicitly via **Notifications -> Enable browser push (OneSignal)** or **Profile -> Enable browser alerts**, and customize per-category toggles stored in `public.notification_preferences`:
   - `push_enabled` (master switch)
   - `attendance_alerts`
   - `fee_reminders`
   - `assignment_updates`
   - `quiz_updates`
   - `announcements`
   - `chat_messages`
   - `timetable_changes`
4. Backend dispatching (`backend/server/onesignal.js`) reads `notification_preferences`, filters out opted-out users, calls `POST https://api.onesignal.com/notifications` with `include_aliases: { external_id }`, and records `accepted`, `failed`, or `skipped` in `public.notification_deliveries`.

## 3. Verifying Web Push Locally
1. Run `npm run dev` on `http://localhost:3000` (localhost is treated as a secure context by browsers and `allowLocalhostAsSecureOrigin: true` is enabled).
2. Sign in as a teacher or student -> open `#notifications` -> click **Enable browser push (OneSignal)**.
3. Grant browser permission and confirm status shows `Subscribed` with a OneSignal subscription ID.
4. Create an announcement or run fee reminders -> verify delivery log inside `notification_deliveries`.
