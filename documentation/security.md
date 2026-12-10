# Tution X — Security Architecture

## Authentication & Role Isolation
- **No self-registration**: Teacher accounts are provisioned only out-of-band via Admin SDK; student accounts are provisioned exclusively by active teachers via `createStudent`.
- **Signed custom claims**: Every user role (`teacher` or `student`) and student `classId` are stored in Firebase Auth custom claims signed by Admin SDK. Client code never decides roles.
- **Active status enforcement**:
  - `setStudentStatus` updates `users/{uid}.active`, sets Firebase Auth `disabled: !active`, and revokes refresh tokens when deactivating.
  - Both [login.js](file:///c:/tution-x/frontend/assets/js/pages/login.js) and [app.js](file:///c:/tution-x/frontend/assets/js/app.js) verify `getIdTokenResult(true)` AND `users/{uid}.active === true && role === claimRole`. Any mismatch triggers `signOut(auth)`.
  - [firestore.rules](file:///c:/tution-x/firestore.rules) enforces `isActiveUser()` (`exists` + `active == true`) on every app collection.
- **Strict 2-Role Separation (Single Student Account Model)**:
  - `teacher` (Teacher/Admin): full management dashboard and student account provisioning.
  - `student`: single unified account and login experience. Primary navigation focuses on learning (`Home`, `Class Schedule`, `My Homework`, `Study Materials`, `Practice Quiz`, `Live Classes`), while monitoring and billing (`Attendance summary`, `Academic progress`, `Quiz & homework stats`, `Fees & Payments`, `Fee reminders`, `Teacher updates`) live inside a secondary **Family Information** (`#family`) view under the same authenticated student context (`users/{uid}`). No separate parent login or account exists.
- **Login Method**: All roles sign in with Email + Password (with local-emulator-only username resolution for seeded test accounts). Phone OTP UI has been removed from the web login screen.

## Future Multi-Device Parent Account-Linking Design (Not Active)
If separate parent-device logins are ever required in the future:
1. Do **not** allow parents to link themselves by entering a Student ID on the client (that would allow student-ID enumeration).
2. Have an active Teacher invoke a server-side Cloud Function (`createParent` / `linkParentChild`) or verify a short-lived teacher-issued OTP/invite token bound to the specific parent email/phone.
3. Store signed `role: "parent"` custom claims plus server-maintained `childUids[]` and `childClassIds[]` on the parent's `users/{parentUid}` document, and enforce `request.auth.uid in get(.../users/$(studentUid)).data.parentUids` inside `firestore.rules` (read-only for student records).

## Data & Payment Security
- **Quizzes & Exams**: Question text/options live in `quizzes/{id}/questions`; answer keys live exclusively in `quiz_keys/{id}` (teacher-only). Exam scores before publication live in `quiz_grades_private` (server-only).
- **Razorpay Payments**: `createPaymentOrder` creates orders server-side (`RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET`). `verifyPayment` and `razorpayWebhook` verify HMAC-SHA256 using `crypto.timingSafeEqual` and mark `fee_records` paid inside an idempotent Firestore transaction. Client writes to `payments` and fee status updates are denied in `firestore.rules`.
- **Audit Logging**: Sensitive mutations (`createStudent`, `updateStudent`, `activateStudent`, `deactivateStudent`, `saveTimetableSlot`, `attendanceCorrection`, `gradeAssignment`, `saveQuiz`/`saveExam`, `publishResults`, `createFeeRecord`, `offlinePayment`, `paymentVerified`) append immutable server-written entries to `audit_logs`.
- **CSP**: Strict `<meta http-equiv="Content-Security-Policy">` on all HTML pages without `'unsafe-inline'` or `'unsafe-eval'` in `script-src`.
