# Tution X — System Architecture

## Overview
Tution X is a tuition centre management and online learning platform for **Classes 1–10** with two strict roles: **Teacher** and **Student**.

## Stack
- **Frontend**: Plain HTML5, CSS3, ES Modules (no build step), Bootstrap 5.3.3, Bootstrap Icons 1.11.3.
- **Backend**: Firebase Authentication, Cloud Firestore, Cloud Storage, Cloud Functions v2 (Node.js 22, region `asia-south1`), Firebase Cloud Messaging (FCM).
- **Integrations**: Jitsi Meet (live classes), Razorpay (fees in INR, Test Mode during development).
- **Future Client**: Kotlin + Jetpack Compose Android app sharing the exact same Firebase project, Security Rules, Storage rules, and `asia-south1` Cloud Functions.

## Module Structure
```
frontend/
  index.html, features.html, contact.html, privacy.html, terms.html, offline.html
  dashboard.html, receipt.html, firebase-messaging-sw.js
  assets/css/app.css
  assets/js/
    fb.js               # Firebase SDK init, Emulator auto-connect, callFn, FCM registration
    firebase-config.js  # Public Firebase Web App config
    ui.js               # Modals, confirm dialog, toasts, pagination, CSV export, formatters
    router.js           # Role-guarded hash router with listener cleanup
    app.js              # Auth + active-profile guard, live unread notification badge
    pages/              # One ES module per feature (login, home, students, student-profile,
                        # classes, timetable, attendance, materials, assignments, quizzes,
                        # live, fees, reports, chat, notices, profile, notifications, receipt)

backend/functions/
  index.js              # Re-exports all Cloud Functions
  lib/common.js         # Shared validation, rate limiter, audit & notification helpers
  lib/auth.js           # Student provisioning, status toggle, phone OTP verification
  lib/academics.js      # Timetable clash detection, attendance, assignments, quizzes/exams
  lib/payments.js       # Fees, Razorpay orders/HMAC verify/webhook, daily scheduled reminders
  lib/comms.js          # Jitsi live classes, announcements, chat, notifications, healthCheck
```

## Security Boundaries
1. **Roles come only from Firebase Auth custom claims** (`{ role: "teacher" }` or `{ role: "student", classId }`), never from client-supplied fields.
2. **Active profile enforcement**: Every login (`index.html`, `app.js`), Firestore rule (`isActiveUser()`), and Cloud Function (`requireActiveUser()`) verifies `users/{uid}.active === true`.
3. **Server-authoritative operations**: Student account creation/editing/deactivation, quiz answer keys and grading, Razorpay signature verification, offline payment recording, attendance corrections, timetable clash checks, and chat writes all execute in Cloud Functions.
4. **Strict Content Security Policy**: Zero `'unsafe-inline'` or `'unsafe-eval'` in `script-src` across all HTML pages.
