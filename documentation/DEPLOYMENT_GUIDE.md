# Tution X — Deployment Guide (Supabase + OneSignal + Vercel / Node.js)

## Recommended Production Stack (Free Tier Friendly)
1. **Database, Auth, Storage & Realtime**: **Supabase** (Free Plan).
2. **Browser Push Notifications**: **OneSignal** Web Push v16 (Free Plan).
3. **Frontend + Backend API (`/api/*`) + Razorpay Webhook**: **Vercel** (Hobby / Free Plan via `vercel.json` + `api/[...path].js`), OR any Node 20/22 host (`npm start`).

## Step-by-Step Deployment

### 1. Supabase Project
Follow [SUPABASE_SETUP.md](SUPABASE_SETUP.md):
- Run SQL migrations `001_schema.sql`, `002_rls_and_storage.sql`, and `003_realtime_and_cron.sql`.
- Set Authentication Site URL & Redirect URLs to your Vercel domain.
- Seed initial teacher/student accounts if starting fresh (`npm run seed`).

### 2. OneSignal App
Follow [ONESIGNAL_SETUP.md](ONESIGNAL_SETUP.md):
- Configure Web Push for your production origin (`https://<domain>`), keep service worker path at `/OneSignalSDKWorker.js`.
- Copy `ONESIGNAL_APP_ID` and `ONESIGNAL_REST_API_KEY`.

### 3. Deploy to Vercel
1. Ensure root `vercel.json` and `.vercelignore` are present:
   - Static files are served from `frontend/` (including `/OneSignalSDKWorker.js` at root scope).
   - Serverless Node API runs from `api/[...path].js` -> `backend/server/app.js`.
2. In **Vercel Project Settings -> Environment Variables**, configure:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` *(Secret)*
   - `ONESIGNAL_APP_ID`
   - `ONESIGNAL_REST_API_KEY` *(Secret)*
   - `RAZORPAY_KEY_ID`
   - `RAZORPAY_KEY_SECRET` *(Secret)*
   - `RAZORPAY_WEBHOOK_SECRET` *(Secret)*
   - `CRON_SECRET` *(Secret)*
   - `APP_ORIGIN` (e.g. `https://tution-x.vercel.app`)
3. Deploy via Vercel CLI (`vercel --prod`) or GitHub integration.

### 4. Configure Razorpay Webhook
In **Razorpay Dashboard -> Settings -> Webhooks**:
- **Webhook URL**: `https://<your-domain>/api/webhooks/razorpay`
- **Secret**: Matches `RAZORPAY_WEBHOOK_SECRET`
- **Active Events**: `payment.captured`, `order.paid`, `payment.failed`, `refund.created`, `refund.processed`, `refund.failed`

### 5. Configure Daily Fee Reminders (09:00 AM IST)
- **Option A (Node host)**: Run `npm run scheduler` alongside `npm start`.
- **Option B (Vercel / GitHub Actions Free Cron)**: Call `POST https://<your-domain>/api/cron/fee-reminders` daily at `03:30 UTC` (`09:00 AM IST`) with header `Authorization: Bearer <CRON_SECRET>`.
