# Tution X — Testing & Verification Report

**Test Command:** `npm test` (`node --test --test-concurrency=1 tests/supabase/*.test.js`)  
**Latest Run Result:** `17` tests run, `17` passed, `0` failed, `0` skipped.

---

## 1. Automated Tests Verified in This Environment (With Mocked Cloud Services)

### A. Backend HTTP Server, RPC Security, Payments & Academics (`tests/supabase/backend.api.test.js`)
Uses a live local Node `http.Server` (`backend/server/app.js`) paired with an in-memory Supabase Admin query/auth stub (`tests/supabase/mockSupabase.js`):
1. **Health & public config safety**: `/api/health` returns `200 OK`; `/api/public-config` returns only `supabaseUrl`, `supabaseAnonKey`, and `onesignalAppId` and never leaks `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_SECRET`, or `RAZORPAY_WEBHOOK_SECRET`.
2. **Static assets & security**: Serves `frontend/OneSignalSDKWorker.js` (`200 OK` loading official v16 `OneSignalSDK.sw.js`) and blocks path traversal (`GET /../package.json` rejected).
3. **Role & inactive access enforcement**:
   - Unauthenticated `POST /api/rpc/createStudent` -> `401`.
   - Inactive student (`active: false`) `startQuizAttempt` -> `403`.
   - Active student attempting teacher-only endpoints (`createStudent`, `getQuizKey`, `createFeeRecords`) -> `403 permission-denied`.
4. **Timetable clash detection**: Rejects overlapping class time slots with HTTP `409`.
5. **Attendance integrity & audit logging**: Upserts `{classId}_{date}_{studentUid}`, detects status changes (`absent -> present`), and records an `audit_logs` entry (`attendanceCorrection`).
6. **Assignments**: Enforces server UTC deadline (`400` on closed strict assignment), computes `isLate` server-side, and rejects duplicate submissions (`409`).
7. **Quizzes & answer-key isolation**: Grades strictly server-side from `quiz_keys` (`score = 1 / 2` verified) and blocks second attempt (`409`).
8. **Razorpay payments & webhook**: Rejects forged signature on `verifyPayment` (`403`) and webhook `X-Razorpay-Signature` (`400`), accepts valid signed `payment.captured` webhook (`200`), marks fee `paid`, creates single payment record, and deduplicates repeat `X-Razorpay-Event-Id` (`duplicateEvent: true`, total `fee_payments` count remains `1`).
9. **Scheduled cron endpoint**: Rejects unauthenticated `/api/cron/fee-reminders` (`401`) and executes cleanly with valid `Bearer CRON_SECRET` (`200`).

### B. OneSignal Push Notifications & Deduplication (`tests/supabase/onesignal.notifications.test.js`)
1. Logs `"skipped"` cleanly when `ONESIGNAL_REST_API_KEY` is unconfigured (`onesignal_not_configured`).
2. Honors `notification_preferences` (`push_enabled: false` / per-category opt-outs), calls `POST https://api.onesignal.com/notifications` with `Authorization: Key ...`, targets `include_aliases: { external_id }`, and records `"accepted"` with `onesignalId`.
3. Deduplicates in-app `notifications` rows via `event_key`.

### C. Migration Utility, Strict CSP & Syntax Checks (`tests/supabase/migration_and_frontend.test.js`)
1. Verifies strict CSP across all 8 HTML pages under `frontend/` (zero `'unsafe-inline'` in `script-src`, zero inline `<script>` tags, zero Firebase CDN links, OneSignal SDK v16 present in `dashboard.html`).
2. Verifies zero active `frontend/assets/js/**` modules contain Firebase SDK imports.
3. Passes `node --check` on every `.js` file under `backend/server/`, `api/`, `frontend/assets/js/`, and `tests/supabase/`.
4. Verifies SQL migration files `001_schema.sql`, `002_rls_and_storage.sql`, and `003_realtime_and_cron.sql`.
5. Exercises `scripts/migrate_firebase_to_supabase.js` in `--dry-run` mode: deterministic UUID generation, duplicate-email warning handling, and full count reporting (`profiles`, `classes`, `attendance`, `fee_records`).

---

## 2. Not Yet Verified Against Live Cloud Infrastructure (Requires Your Credentials)
Because live `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ONESIGNAL_APP_ID`, and `ONESIGNAL_REST_API_KEY` were not provided yet, the following must be run once your `.env` / Vercel secrets are configured:
1. Execute `supabase/migrations/001_schema.sql`, `002_rls_and_storage.sql`, and `003_realtime_and_cron.sql` in Supabase SQL Editor.
2. Run `npm run seed` against your live Supabase project and sign in on `http://localhost:3000/index.html`.
3. End-to-end live browser check:
   - Private Storage signed URL uploads/downloads in `study-materials`, `assignments-teacher`, and `assignment-submissions`.
   - Live Supabase Realtime chat messages and notification badge updates.
   - Live OneSignal Web Push permission opt-in (`#notifications`), delivery on a real browser, and offline/closed-tab push receipt.
   - Real Razorpay Test Mode checkout flow (`rzp_test_...`) and webhook delivery via public HTTPS URL.
