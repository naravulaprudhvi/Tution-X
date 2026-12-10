# Tution X — Environment Variables Reference

Copy `.env.example` to `.env` for local Node.js development. **Never commit `.env` or server secrets to Git.**

| Variable | Scope | Required | Description |
|---|---|---|---|
| `PORT` | Server | Optional (`3000`) | HTTP port for local Node server (`backend/server/server.js`). |
| `APP_ORIGIN` | Server | Recommended | Origin URL used for CORS and OneSignal notification click target links (e.g. `https://tution-x.vercel.app`). |
| `SUPABASE_URL` | Public + Server | Yes | Supabase project URL (`https://<ref>.supabase.co`). |
| `SUPABASE_ANON_KEY` | Public | Yes | Supabase public `anon` key exposed to browser via `GET /api/public-config`. Protected by PostgreSQL RLS. |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-only** | Yes | Supabase administrative key for Node RPC handlers, webhook verification, and seed scripts. Never expose to frontend. |
| `ONESIGNAL_APP_ID` | Public + Server | Recommended | OneSignal public App ID exposed to browser via `/api/public-config`. |
| `ONESIGNAL_REST_API_KEY` | **Server-only** | For Push | OneSignal REST API secret used exclusively by `backend/server/onesignal.js`. Never expose to frontend. |
| `RAZORPAY_KEY_ID` | Public Checkout + Server | For Online Fees | Razorpay Test/Live key ID (`rzp_test_...`). |
| `RAZORPAY_KEY_SECRET` | **Server-only** | For Online Fees | Razorpay secret used to create orders and verify HMAC checkout signatures. |
| `RAZORPAY_WEBHOOK_SECRET` | **Server-only** | For Webhooks | Razorpay webhook secret used to verify `X-Razorpay-Signature` against raw body. |
| `CRON_SECRET` | **Server-only** | For Scheduled Reminders | Bearer token checked by `POST/GET /api/cron/fee-reminders`. |

## Optional Static Frontend Fallback (`frontend/assets/js/services/supabaseConfig.js`)
If deploying static files on a non-Vercel host without `/api/public-config`, public keys (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ONESIGNAL_APP_ID`, `apiBaseUrl`) can be placed directly in `supabaseConfig.js`. On Vercel or `npm run dev`, they are automatically hydrated at runtime from `/api/public-config`.
