# Tution X — Database & Storage Reference

All composite indexes are defined in [firestore.indexes.json](file:///c:/tution-x/firestore.indexes.json). Access control is enforced in [firestore.rules](file:///c:/tution-x/firestore.rules) and [storage.rules](file:///c:/tution-x/storage.rules).

## Firestore Collections

| Collection / Path | Key Fields | Read Access | Write Access |
| :--- | :--- | :--- | :--- |
| `users/{uid}` | `name`, `email`, `phoneNumber`, `role` (`teacher`/`student`), `studentId`, `classId` (1–10), `subjects[]`, `active`, `guardianName`, `guardianPhone`, `address`, `createdBy`, `createdAt`, `updatedAt` | Owner (with app role) or active Teacher | Cloud Functions only (`createStudent`, `updateStudent`, `setStudentStatus`); active student updates `guardianName`, `guardianPhone`, `address`, `updatedAt` |
| `classes/{id}` | `classId`, `name` (<=60), `section`, `teacherUid`, `createdAt` | Active Teacher or active Student | Active Teacher |
| `subjects/{id}` | `classId` (1–10), `name` (<=60), `code`, `teacherUid`, `teacherName`, `createdAt` | Active Teacher or Student in matching `classId` | Active Teacher |
| `timetable/{id}` | `classId`, `subjectId`, `subjectName`, `teacherUid`, `teacherName`, `dayOfWeek` (1–6), `startTime`, `endTime`, `room`, `updatedAt` | Active Teacher or Student in matching `classId` | Create/Update via `saveTimetableSlot` (clash-checked); Delete by active Teacher |
| `attendance/{classId}_{date}_{studentUid}` | `classId`, `date` (`YYYY-MM-DD`), `studentUid`, `studentName`, `status` (`present`/`absent`/`holiday`), `note`, `markedBy`, `updatedBy`, `updatedAt` | Active Teacher or owning Student | Cloud Function `saveAttendance` only (logs corrections to `audit_logs`) |
| `materials/{id}` | `classId`, `subjectName`, `title`, `description`, `fileName`, `storagePath`, `fileUrl`, `mimeType`, `sizeBytes`, `uploadedBy`, `createdAt` | Active Teacher or Student in matching `classId` | Active Teacher |
| `recorded_lessons/{id}` | `classId`, `subjectName`, `title`, `description`, `sourceType` (`link`/`upload`), `videoUrl`, `storagePath`, `durationText`, `viewCount`, `uploadedBy`, `createdAt` | Active Teacher or Student in matching `classId` | Active Teacher |
| `lesson_views/{lessonId}_{uid}` | `lessonId`, `classId`, `studentUid`, `views`, `lastViewedAt` | Active Teacher or owning Student | Cloud Function `recordLessonView` only |
| `assignments/{id}` | `classId`, `subjectName`, `title`, `instructions`, `deadline`, `maxMarks`, `allowLateSubmission`, `attachmentUrl`, `attachmentPath`, `attachmentName`, `createdBy`, `createdAt` | Active Teacher or Student in matching `classId` | Active Teacher |
| `assignment_submissions/{assignmentId}_{uid}` | `assignmentId`, `classId`, `studentUid`, `studentName`, `textAnswer`, `fileUrl`, `storagePath`, `fileName`, `mimeType`, `sizeBytes`, `isLate`, `status`, `marks`, `feedback`, `submittedAt`, `gradedAt` | Active Teacher or owning Student | Cloud Functions `submitAssignment` & `gradeAssignment` only |
| `quizzes/{id}` | `title`, `description`, `classId`, `subjectName`, `type` (`quiz`/`exam`), `durationMinutes`, `openAt`, `closeAt`, `published`, `releaseAnswers`, `resultsPublished`, `totalMarks`, `questionCount` | Active Teacher or published-quiz Student in matching `classId` | Active Teacher / `saveQuizWithKey` |
| `quizzes/{id}/questions/{index}` | `index`, `text`, `options[4]`, `marks`, `multiSelect` (no answers) | Active Teacher or published-quiz Student in matching `classId` | Active Teacher / `saveQuizWithKey` |
| `quiz_keys/{id}` | `answers[]`, `marks[]`, `multiSelect[]` | Active Teacher only | Active Teacher / `saveQuizWithKey` |
| `quiz_attempts/{quizId}_{uid}` | `quizId`, `classId`, `type`, `studentUid`, `studentName`, `status`, `startedAt`, `answers`, `score`, `total`, `resultsPublished`, `submittedAt` | Active Teacher or owning Student | Cloud Functions `startQuizAttempt`, `submitQuiz`, `publishQuizResults` only |
| `quiz_grades_private/{quizId}_{uid}` | `quizId`, `studentUid`, `score`, `total` (hidden exam scores prior to publish) | None (server only) | Cloud Functions only |
| `fee_records/{id}` | `studentUid`, `studentName`, `classId`, `title`, `amountPaise`, `paidPaise`, `dueDate`, `status` (`pending`/`overdue`/`paid`), `razorpayOrderId`, `paymentId`, `paymentMethod`, `receiptNumber`, `paidAt` | Active Teacher or owning Student | Create pending by Teacher / `createFeeRecords`; updates via `verifyPayment`, `razorpayWebhook`, `recordOfflinePayment`, `runFeeReminders` only |
| `payments/{id}` | `feeId`, `studentUid`, `studentName`, `classId`, `title`, `amountPaise`, `currency`, `method`, `razorpayOrderId`, `razorpayPaymentId`, `receiptNumber`, `status`, `refundStatus`, `refundedPaise`, `source`, `paidAt` | Active Teacher or owning Student | Cloud Functions only |
| `refunds/{id}` | `refundId`, `paymentId`, `feeId`, `studentUid`, `amountPaise`, `status` (`created`/`processed`/`failed`), `appliedToTotals`, `failureReason`, `createdAt`, `updatedAt` | Active Teacher or owning Student | Cloud Functions (`razorpayWebhook`) only |
| `payment_failures/{id}` | `feeId`, `studentUid`, `razorpayOrderId`, `razorpayPaymentId`, `errorCode`, `errorDescription`, `createdAt` | Active Teacher or owning Student | Cloud Functions (`razorpayWebhook`) only |
| `razorpay_events/{id}` | `eventId`, `event`, `status`, `outcome`, `processedAt` (webhook delivery dedup) | None (server only) | Cloud Functions (`razorpayWebhook`) only |
| `fee_reminders/{feeId}_{type}_{date}` | `feeId`, `studentUid`, `title`, `amountPaise`, `dueDate`, `type` (`upcoming_3d`/`due_today`/`overdue_3d`), `date`, `sentAt` | Active Teacher or owning Student | Cloud Functions only |
| `live_classes/{id}` | `classId`, `subjectName`, `title`, `scheduledAt`, `durationMinutes`, `roomName`, `joinUrl`, `status`, `teacherUid`, `teacherName` | Active Teacher or Student in matching `classId` | Cloud Functions `createLiveClass`, `updateLiveClassStatus` only |
| `announcements/{id}` | `title`, `body`, `targetClassId` (`"all"` or `1..10`), `createdBy`, `createdByName`, `createdAt` | Active Teacher or Student (`targetClassId == "all"` or own `classId`) | Active Teacher / `createAnnouncement` |
| `conversations/{teacherUid}_{studentUid}` | `participants[2]`, `teacherUid`, `teacherName`, `studentUid`, `studentName`, `classId`, `lastMessage`, `lastSenderUid`, `lastAt`, `unreadBy` | Active participants only | Cloud Functions `sendChatMessage`, `markConversationRead` only |
| `conversations/{id}/messages/{msgId}` | `senderUid`, `senderName`, `text`, `createdAt` | Active participants only | Cloud Function `sendChatMessage` only |
| `notifications/{uid}/items/{id}` | `type`, `title`, `body`, `linkHash`, `read`, `createdAt` | Owning active user | Cloud Functions create; owner may update `read` only |
| `user_devices/{uid}` | `fcmTokens[]`, `updatedAt` | Owning active user | Owning active user |
| `audit_logs/{id}` | `action`, `by`, `target`, `...`, `at` | Active Teacher only | Cloud Functions only |
| `rate_limits/{scope}_{hash}` | `scope`, `count`, `windowStartMs`, `updatedAt` | None | Cloud Functions only |

## Cloud Storage Paths (`storage.rules`)
- `assignments/{classId}/{assignmentId}/teacher/{fileName}` — Teacher write (<=10 MB), Teacher or Class `{classId}` Student read.
- `assignments/{classId}/{assignmentId}/submissions/{studentUid}/{fileName}` — Student in `{classId}` owning `{studentUid}` write (<=5 MB, `application/pdf|image/jpeg|image/png`), Teacher or owning Student read.
- `materials/{classId}/{fileName}` — Teacher write (<=25 MB, PDF/images/TXT/Office docs), Teacher or Class `{classId}` Student read.
- `recorded_lessons/{classId}/{fileName}` — Teacher write (<=100 MB, MP4/WebM/MOV), Teacher or Class `{classId}` Student read.
