# Tution X — Firebase-to-Supabase + OneSignal Migration Report

**Project Directory:** `C:\tution-x`  
**Audit & Migration Date:** 2026-12-10  
**Status:** Completed (Code, Schema, RLS, OneSignal Web Push, Node Backend, Frontend Services/Pages, Migration Utility, Tests & Documentation)

> Verification note: Automated Node test suite (`npm test` -> `17/17` passed) executed with in-memory Supabase/OneSignal HTTP mocks and local Node HTTP server because live Supabase/OneSignal project credentials were not provided in `.env`. See [TESTING_REPORT.md](TESTING_REPORT.md) for exact live-credential checks pending.

---

## 1. Existing Firebase Architecture
- **Frontend**: Plain HTML5, CSS3 (`frontend/assets/css/app.css`), Bootstrap 5.3.3, ES Modules (`frontend/assets/js/**`), no build step, deployed as static hosting (previously Firebase Hosting + Vercel static).
- **Firebase Client SDK (`10.12.2` via `gstatic.com`)** in `frontend/assets/js/fb.js`:
  - `firebase-app.js` (`initializeApp`)
  - `firebase-auth.js` (`getAuth`, `signInWithEmailAndPassword`, `signOut`, `sendPasswordResetEmail`, `onAuthStateChanged`, `connectAuthEmulator`)
  - `firebase-firestore.js` (`getFirestore`, `collection`, `doc`, `getDoc`, `getDocs`, `setDoc`, `addDoc`, `updateDoc`, `deleteDoc`, `query`, `where`, `orderBy`, `limit`, `startAfter`, `onSnapshot`, `getCountFromServer`, `serverTimestamp`, `arrayUnion`, `connectFirestoreEmulator`)
  - `firebase-functions.js` (`getFunctions`, `httpsCallable`, `connectFunctionsEmulator`)
  - `firebase-storage.js` (`getStorage`, `ref`, `uploadBytes`, `getDownloadURL`, `deleteObject`, `connectStorageEmulator`)
  - `firebase-messaging.js` (`getMessaging`, `getToken`)
- **Backend**: Firebase Cloud Functions v2 (`backend/functions/index.js`, Node 22, region `asia-south1`, `firebase-functions@^5.0.0`, `firebase-admin@^12.0.0`).
- **Security Rules & Indexes**: `firestore.rules`, `firestore.indexes.json`, `storage.rules`.
- **Service Worker**: `frontend/firebase-messaging-sw.js` (FCM background push handler).

---

## 2. Existing Application Features & User Roles
Two active roles (`teacher` and `student` single-account model with `Family Information`):
- **Teacher (`teacher`)**: Dashboard overview, Student management (create/edit/activate/deactivate via server), Classes & Subjects, Weekly Timetable with clash detection, Manual Daily Attendance & Monthly Reports (CSV + audit logs), Study Materials & Recorded Video Lessons, Assignments & Grading, MCQ Quizzes & Scheduled Examinations (server-side grading & answer-key isolation), Jitsi Live Classes, Fee Management (Razorpay Test Checkout + offline cash/UPI recording + automated daily due reminders + CSV reports), Performance Reports, Announcements, Notification Centre, and Teacher–Student Realtime Chat.
- **Student (`student`)**: Student-First Home (`Join Class`, `Class Schedule`, `My Homework`, `Study Materials`, `Practice Quiz`, `Live Classes`), interactive question-by-question Quizzes/Exams, Assignment uploads (PDF/JPG/PNG <= 5 MB), Study Material downloads & Video tracking, plus **Family Information** (`#family`) consolidating Attendance summary, Academic progress, Quiz & Homework performance, Fee status, Razorpay Checkout, Payment history, Printable Receipts (`receipt.html`), Fee reminders, Teacher updates, Guardian profile (`#profile`), and Teacher Chat (`#chat`).

---

## 3. All Firebase Dependencies & Touchpoints Found
- **Root / Emulator**: `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `storage.rules`, `package.json` (`@firebase/rules-unit-testing`, `firebase-admin`), `scripts/run-emulators.js`, `scripts/seed.js`, `tests/rules/*.test.js`, `tests/functions/*.test.js`.
- **Cloud Functions (`backend/functions/`)**: `package.json` (`firebase-admin`, `firebase-functions`), `index.js`, `lib/common.js`, `lib/auth.js`, `lib/academics.js`, `lib/payments.js`, `lib/comms.js` (30 exported Cloud Functions: 27 `onCall`, 2 `onRequest` (`razorpayWebhook`, `healthCheck`), 1 `onSchedule` (`sendFeeReminders`)).
- **Frontend (`frontend/`)**:
  - HTML CSP directives (`dashboard.html`, `index.html`, `receipt.html`, `features.html`, `contact.html`, `privacy.html`, `terms.html`, `offline.html`).
  - Core JS (`assets/js/firebase-config.js`, `assets/js/fb.js`, `assets/js/app.js`, `assets/js/router.js`, `assets/js/ui.js`).
  - Service Worker (`frontend/firebase-messaging-sw.js`).
  - Page Modules (`pages/*.js` — 18 files importing Firestore/Auth/Storage/Functions helpers).

---

## 4. Database Schema & Relationships (20 Collections + 4 Storage Prefixes)
- **Users & Curriculum**: `users/{uid}`, `classes/{id}`, `subjects/{id}`, `timetable/{id}`.
- **Attendance**: `attendance/{classId}_{date}_{studentUid}`.
- **Learning Content**: `materials/{id}`, `recorded_lessons/{id}`, `lesson_views/{lessonId}_{uid}`.
- **Assessments**: `assignments/{id}`, `assignment_submissions/{assignmentId}_{uid}`, `quizzes/{id}`, `quizzes/{id}/questions/{index}`, `quiz_keys/{id}`, `quiz_attempts/{quizId}_{uid}`, `quiz_grades_private/{quizId}_{uid}`.
- **Fees & Payments**: `fee_records/{id}`, `payments/{id}`, `refunds/{id}`, `payment_failures/{id}`, `fee_reminders/{feeId}_{type}_{date}`, `razorpay_events/{id}`.
- **Communication & Ops**: `live_classes/{id}`, `announcements/{id}`, `conversations/{teacherUid}_{studentUid}` + `messages/{msgId}`, `notifications/{uid}/items/{id}`, `user_devices/{uid}`, `audit_logs/{id}`, `rate_limits/{id}`.
- **Cloud Storage**: `assignments/{classId}/{assignmentId}/teacher/...`, `assignments/{classId}/{assignmentId}/submissions/{studentUid}/...`, `materials/{classId}/...`, `recorded_lessons/{classId}/...`.

---

## 5. Current Notification Architecture
- `sendUserNotifications()` and `notifyClass()` in `backend/functions/lib/common.js` write in-app notification docs (`notifications/{uid}/items`) and send best-effort multicast FCM messages using tokens in `user_devices/{uid}`.
- **Existing triggers**: Timetable creation/update, Attendance saved/absent, Material & Lesson uploaded, Assignment posted / submitted / graded, Quiz published / Exam results published, Fee created / paid / failed / refunded / due reminder (`upcoming_3d`, `due_today`, `overdue_3d`), Live class scheduled / started, Announcement published, New chat message.

---

## 6. Migration Risks & Mitigations
1. **Password hashes in Firebase Auth**: Standard exports use Firebase's modified scrypt; hashes should not be blindly copied or reset without user consent. Mitigation: preserve user IDs/emails and provide a controlled migration script + Supabase password-reset / recovery email workflow.
2. **Firebase Spark Plan / No Blaze**: Cloud Functions cannot deploy on Spark. Moving backend logic into a standard Node.js REST/RPC server + Supabase Postgres/Auth/Storage/Realtime eliminates Firebase Functions/Blaze dependency completely.
3. **Quiz key protection**: Replacing Firestore teacher-only `quiz_keys/{id}` requires strict Postgres RLS (`quiz_keys` denied to all non-teacher roles and server-side grading via Node API).
4. **Private Storage files**: Firebase `getDownloadURL` tokens must be replaced with Supabase private buckets + short-lived `createSignedUrl()` calls or authenticated backend download URLs.
5. **Browser Push HTTPS & CSP**: OneSignal Web SDK v16 requires `OneSignalSDKWorker.js` at site root over HTTPS (or `localhost` in dev) and updated CSP rules allowing `cdn.onesignal.com`, `onesignal.com`, `cdn.jsdelivr.net`, and `*.supabase.co`.

---

## 7. Proposed Replacement Architecture
- **Auth & Database**: Supabase Auth + PostgreSQL (normalized schema in `supabase/migrations/`) with strict Row Level Security (RLS) backed by JWT user identity (`auth.uid()`) and server-verified roles (`profiles.role`).
- **Storage**: Supabase Storage private buckets (`study-materials`, `recorded-lessons`, `assignments-teacher`, `assignment-submissions`, `avatars`) with bucket RLS + signed URLs.
- **Realtime**: Supabase Realtime (`postgres_changes`) for live chat messages, unread conversation counts, and in-app notification bell updates.
- **Push Notifications**: OneSignal Web SDK v16 (`OneSignalSDK.page.js` + `OneSignalSDKWorker.js`) using Supabase `user.id` as OneSignal `external_id`, server-side OneSignal REST API dispatcher in Node.js (REST API key never in browser), notification preferences, event deduplication, and delivery status tracking (`queued` / `accepted` / `failed`).
- **Node.js Backend**: Unified Node.js API & static server (`backend/server/`) handling all sensitive operations (student provisioning, quiz grading, Razorpay order/verify/webhook, fee due reminders, OneSignal dispatch, audit logging) plus optional Vercel Serverless entrypoint.
