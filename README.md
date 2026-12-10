# Tution X

Tuition centre management and learning system for **Classes 1–10** (Teacher and Student roles).

- **Frontend**: Plain HTML5, CSS3, ES Modules, Bootstrap 5 (no build step, strict CSP).
- **Backend**: Firebase Auth, Cloud Firestore, Cloud Storage, Cloud Functions v2 (Node.js 22, region `asia-south1`), FCM.
- **Integrations**: Jitsi Meet (live classes), Razorpay (Test Mode fees & HMAC verification).

---

## Prerequisites
- **Node.js 22+** and **npm 10+**
- **Java JDK 17+** (required locally by the Firebase Firestore and Storage Emulators)
- **Firebase CLI**: `npm install -g firebase-tools`

## Local Setup & Emulator Workflow (Free — No Paid Plan Needed)
1. Install root and Cloud Functions dependencies:
   ```bash
   npm install
   cd backend/functions && npm install && cd ../..
   ```
2. Optional (for Razorpay Test Mode checkout in emulator): copy [.env.example](file:///c:/tution-x/.env.example) to `backend/functions/.env` and add your Razorpay **test** keys (`rzp_test_...`). Never commit `.env` or service-account JSON files.
3. Start the Firebase Emulator Suite (`Auth`, `Firestore`, `Functions`, `Storage`, `Hosting`):
   ```bash
   npm run dev
   ```
4. In a second terminal, seed sample teacher, student, class, timetable, assignment, quiz, and fee data into the running emulators:
   ```bash
   npm run seed
   ```
5. Open the app in your browser:
   - **Website**: `http://127.0.0.1:5000` (or `http://localhost:5000`)
   - **Emulator UI**: `http://127.0.0.1:4000` (view Auth accounts, Firestore docs, logs)

### Seeded Test Accounts (Local Emulator Only)
- **Teacher (Email + Password)**: `teacher@gmail.com` / `teacher123`
- **Student 1 (Class 5 — Student-First + Family Information)**: `student1` (or `student1@tutionx.test`) / `student123`
- **Student 2 (Class 8 — Student-First + Family Information)**: `student2` (or `student2@tutionx.test`) / `student123`

> **One Account, One Login**: Teachers and students sign in through the single Email/Password login screen (Phone OTP and separate Parent accounts are not used). In local emulator mode only, entering a plain username like `student1` or `student2` automatically resolves to `<username>@tutionx.test`. After login, students land on a 6-action learning dashboard (`Join Class`, `Class Schedule`, `My Homework`, `Study Materials`, `Practice Quiz`, `Live Classes`), with attendance, academic progress, fees, reminders, and teacher communication grouped inside **Family Information**.

> **Java & Proxy Setup**: `npm run dev`, `npm run test:rules`, and `npm run test:functions:emulator` automatically run through [scripts/run-emulators.js](file:///c:/tution-x/scripts/run-emulators.js), which detects installed JDK 17/21+ (e.g., Eclipse Temurin) and adds `127.0.0.1,localhost` to `NO_PROXY` if an HTTP proxy is active in your terminal. If `java -version` still fails in an existing terminal after installing JDK, open a new PowerShell window or restart Antigravity.

## Automated Tests
Run the full security rules, unit, and emulator integration test suite:
```bash
npm test
```
Individual suites:
- `npm run test:rules` — Firestore & Storage security rules (`@firebase/rules-unit-testing`)
- `npm run test:functions:unit` — `createStudent` partial-failure Auth rollback unit tests
- `npm run test:functions:emulator` — Auth (Email/Password, username seed accounts `student1` & `student2`, cross-student isolation, backend phone guards), rate limiting, student lifecycle, timetable clashes, attendance audit logs, assignments, quizzes/exams, Razorpay signature/webhook idempotency, fee reminders, Jitsi rooms, and chat.

## Production Deployment Notes
- Cloud Functions v2, daily Cloud Scheduler reminders (`sendFeeReminders`), Secret Manager, and GCS backups require the Firebase **Blaze** plan in production.
- See [documentation/deployment.md](file:///c:/tution-x/documentation/deployment.md) for creating the first teacher, setting Razorpay secrets via `firebase functions:secrets:set`, configuring FCM, JaaS upgrade notes, and Firestore backup/restore procedures.
- Full technical docs live in `documentation/` ([architecture.md](file:///c:/tution-x/documentation/architecture.md), [database.md](file:///c:/tution-x/documentation/database.md), [security.md](file:///c:/tution-x/documentation/security.md), [api.md](file:///c:/tution-x/documentation/api.md), [android-guide.md](file:///c:/tution-x/documentation/android-guide.md)).
