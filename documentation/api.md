# Tution X — Cloud Functions API Reference (v2, `asia-south1`)

All callable functions use standard Firebase Callable RPC (`httpsCallable(fns, name)`). Errors throw `HttpsError` with standard Firebase codes (`unauthenticated`, `permission-denied`, `invalid-argument`, `not-found`, `already-exists`, `failed-precondition`, `deadline-exceeded`, `resource-exhausted`, `internal`).

## Authentication & Student Administration
| Name | Auth / Role | Input | Output |
| :--- | :--- | :--- | :--- |
| `createStudent` | Teacher (active) | `{ name, email, classId (1-10), password (8+), phoneNumber? (E.164), subjects? }` | `{ uid }` |
| `updateStudent` | Teacher (active) | `{ uid, name?, classId?, phoneNumber?, subjects?, guardianName?, guardianPhone? }` | `{ ok: true, uid }` |
| `setStudentStatus` | Teacher (active) | `{ uid, active: boolean }` | `{ ok: true, uid, active }` |
| `checkPhoneLogin` | Unauthenticated (rate-limited) | `{ phoneNumber }` (E.164) | `{ allowed: true }` (uniform; non-enumerating) |
| `completePhoneLogin` | Authenticated (OTP verified) | `{}` | `{ ok: true, role: "student" }` |

## Academics & Assessments
| Name | Auth / Role | Input | Output |
| :--- | :--- | :--- | :--- |
| `saveTimetableSlot` | Teacher (active) | `{ slotId?, classId, dayOfWeek (1-6), subjectName, startTime, endTime, teacherUid?, teacherName?, room? }` | `{ ok: true, slotId }` (`already-exists` on clash) |
| `saveAttendance` | Teacher (active) | `{ classId, date (YYYY-MM-DD), entries: [{ studentUid, studentName?, status, note? }] }` | `{ ok: true, saved, corrections }` |
| `recordLessonView` | Student (active) | `{ lessonId }` | `{ ok: true }` |
| `submitAssignment` | Student (active) | `{ assignmentId, textAnswer?, fileUrl?, storagePath?, fileName?, mimeType?, sizeBytes? }` | `{ ok: true, isLate }` |
| `gradeAssignment` | Teacher (active) | `{ submissionId, marks, feedback? }` | `{ ok: true }` |
| `saveQuizWithKey` | Teacher (active) | `{ quizId?, type ('quiz'|'exam'), classId, title, durationMinutes, openAt?, closeAt?, published, releaseAnswers, resultsPublished?, questions: [...] }` | `{ ok: true, quizId }` |
| `deleteQuiz` | Teacher (active) | `{ quizId }` | `{ ok: true, quizId }` |
| `startQuizAttempt` | Student (active) | `{ quizId }` | `{ ok: true, startedAtMs, durationMinutes }` |
| `submitQuiz` | Student (active) | `{ quizId, answers }` | `{ score, total, correctAnswers? }` or `{ submitted: true, resultsPublished: false }` |
| `publishQuizResults` | Teacher (active) | `{ quizId, releaseAnswers?: boolean }` | `{ ok: true, publishedCount }` |

## Fees, Payments & Reminders
| Name | Auth / Role | Input | Output |
| :--- | :--- | :--- | :--- |
| `createFeeRecords` | Teacher (active) | `{ mode ('student'|'class'), studentUid?, classId?, title, amountPaise, dueDate }` | `{ ok: true, createdCount, feeIds }` |
| `recordOfflinePayment` | Teacher (active) | `{ feeId, method ('cash'|'upi'|'bank_transfer'|'cheque'), reference?, paidDate? }` | `{ ok: true, paymentId, receiptNumber }` |
| `createPaymentOrder` | Active Student owner | `{ feeId }` | `{ ok: true, orderId, amountPaise, currency, keyId, feeTitle }` |
| `verifyPayment` | Active Student owner | `{ feeId, razorpayOrderId, razorpayPaymentId, razorpaySignature }` | `{ ok: true, alreadyPaid, paymentId, receiptNumber }` |
| `razorpayWebhook` | HTTPS POST (`X-Razorpay-Signature`, `X-Razorpay-Event-Id`) | Razorpay raw event JSON (`payment.captured`, `order.paid`, `payment.failed`, `refund.created`, `refund.processed`, `refund.failed`) | `200 { ok: true, alreadyPaid?, duplicateEvent?, refundStatus? }` |
| `sendFeeReminders` | Scheduled (`0 9 * * *` `Asia/Kolkata`) | — | Automated daily run |
| `triggerFeeReminders` | Teacher (active) | `{ date? (YYYY-MM-DD) }` | `{ ok: true, date, sent, skipped, markedOverdue }` |

## Communication & Health
| Name | Auth / Role | Input | Output |
| :--- | :--- | :--- | :--- |
| `createLiveClass` | Teacher (active) | `{ classId, subjectName?, title, scheduledAt, durationMinutes }` | `{ ok: true, liveClassId, roomName, joinUrl }` |
| `updateLiveClassStatus` | Teacher (active) | `{ liveClassId, status ('scheduled'|'live'|'ended') }` | `{ ok: true, status }` |
| `createAnnouncement` | Teacher (active) | `{ title, body, targetClassId ('all' | 1..10) }` | `{ ok: true, id }` |
| `listTeachersForChat` | Teacher or Student (active) | `{}` | `{ teachers: [{ uid, name }] }` |
| `sendChatMessage` | Teacher or Student (active) | `{ recipientUid, text }` | `{ ok: true, convId, messageId }` |
| `markConversationRead` | Teacher or Student (active) | `{ convId }` | `{ ok: true }` |
| `markNotificationsRead` | Teacher or Student (active) | `{ notifId? }` | `{ ok: true }` |
| `healthCheck` | Public HTTP GET | — | `200 { ok: true, service, region, timestamp }` |
