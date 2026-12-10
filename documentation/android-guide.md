# Tution X — Android (Kotlin + Jetpack Compose) Integration Guide

The Android client shares the **exact same Firebase backend** (Auth, Firestore, Storage, Functions in `asia-south1`, and FCM). Do not build a separate backend API.

## 1. Authentication & Role Routing
- **Email + Password**: `Firebase.auth.signInWithEmailAndPassword(email, password)` (Teachers and Students).
- **Phone + OTP (Students only)**:
  1. Call `checkPhoneLogin` callable with `{ "phoneNumber": "+91..." }` (enforces rate limiting without enumeration).
  2. Trigger `PhoneAuthProvider.verifyPhoneNumber(...)` and confirm via `Firebase.auth.signInWithCredential(credential)`.
  3. Immediately call `completePhoneLogin` callable (`asia-south1`). If it fails (e.g., teacher phone, inactive student, or unprovisioned number), call `Firebase.auth.signOut()` and display the server message.
- **Role & Active Verification on App Launch**:
  1. Force-refresh token: `val token = user.getIdToken(true).await()`.
  2. Read `val role = token.claims["role"] as? String` (`"teacher"` or `"student"`) and `classId` (`(token.claims["classId"] as? Number)?.toInt()`).
  3. Read `users/{uid}` in Firestore and verify `active == true && docRole == role`; otherwise `Firebase.auth.signOut()`.

## 2. Calling Cloud Functions (`asia-south1`)
Initialize Functions with the matching region:
```kotlin
val functions = Firebase.functions("asia-south1")
// In debug builds with Android Emulator:
// functions.useEmulator("10.0.2.2", 5001)
```
Call the exact same callables documented in [api.md](file:///c:/tution-x/documentation/api.md) (e.g., `createStudent`, `saveAttendance`, `startQuizAttempt`, `submitQuiz`, `createPaymentOrder`, `verifyPayment`, `sendChatMessage`).

## 3. Direct Firestore & Storage Paths Permitted
- **Direct Firestore reads** (subject to [firestore.rules](file:///c:/tution-x/firestore.rules)):
  - `users/{uid}` (own doc, or all students if Teacher)
  - `classes`, `subjects`, `timetable`, `materials`, `recorded_lessons`, `assignments`, `quizzes`, `quizzes/{id}/questions`, `live_classes`, `announcements` (scoped by student `classId`)
  - `attendance`, `fee_records`, `payments`, `fee_reminders`, `quiz_attempts`, `assignment_submissions` (scoped to `studentUid == uid`)
  - `conversations/{convId}` & `messages` (participants only)
  - `notifications/{uid}/items` (owner only; client may update `read: true` only)
- **Direct Storage paths** (subject to [storage.rules](file:///c:/tution-x/storage.rules)):
  - Student uploads assignment attachments only to `assignments/{classId}/{assignmentId}/submissions/{uid}/{fileName}` (`<= 5 MB`, PDF/JPEG/PNG), then invokes `submitAssignment`.

## 4. Push Notifications (FCM)
- In `FirebaseMessagingService.onNewToken(token)`, write `token` to `user_devices/{uid}.fcmTokens` using `FieldValue.arrayUnion(token)` (only while signed in as an active user).
- Deep-link `remoteMessage.data["linkHash"]` (`#live`, `#fees`, `#quizzes`, `#assignments`, `#chat`, `#notices`) to the corresponding Compose screen.
