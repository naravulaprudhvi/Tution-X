import {getSupabase} from "./supabaseClient.js";

/**
 * Normalizes Postgres snake_case columns into consistent JS properties used across UI modules
 * while preserving original snake_case keys so all views operate seamlessly.
 */
export function normalizeRow(row) {
  if (!row || typeof row !== "object") return row;
  const out = {...row};
  if ("class_id" in row && !("classId" in row)) out.classId = row.class_id;
  if ("student_uid" in row && !("studentUid" in row)) out.studentUid = row.student_uid;
  if ("student_name" in row && !("studentName" in row)) out.studentName = row.student_name;
  if ("student_id" in row && !("studentId" in row)) out.studentId = row.student_id;
  if ("teacher_uid" in row && !("teacherUid" in row)) out.teacherUid = row.teacher_uid;
  if ("teacher_name" in row && !("teacherName" in row)) out.teacherName = row.teacher_name;
  if ("subject_name" in row && !("subjectName" in row)) out.subjectName = row.subject_name;
  if ("subject_id" in row && !("subjectId" in row)) out.subjectId = row.subject_id;
  if ("phone_number" in row && !("phoneNumber" in row)) out.phoneNumber = row.phone_number;
  if ("guardian_name" in row && !("guardianName" in row)) out.guardianName = row.guardian_name;
  if ("guardian_phone" in row && !("guardianPhone" in row)) out.guardianPhone = row.guardian_phone;
  if ("day_of_week" in row && !("dayOfWeek" in row)) out.dayOfWeek = row.day_of_week;
  if ("start_time" in row && !("startTime" in row)) out.startTime = row.start_time;
  if ("end_time" in row && !("endTime" in row)) out.endTime = row.end_time;
  if ("amount_paise" in row && !("amountPaise" in row)) out.amountPaise = row.amount_paise;
  if ("paid_paise" in row && !("paidPaise" in row)) out.paidPaise = row.paid_paise;
  if ("refunded_paise" in row && !("refundedPaise" in row)) out.refundedPaise = row.refunded_paise;
  if ("due_date" in row && !("dueDate" in row)) out.dueDate = row.due_date;
  if ("receipt_number" in row && !("receiptNumber" in row)) out.receiptNumber = row.receipt_number;
  if ("payment_id" in row && !("paymentId" in row)) out.paymentId = row.payment_id;
  if ("payment_method" in row && !("paymentMethod" in row)) out.paymentMethod = row.payment_method;
  if ("paid_date" in row && !("paidDate" in row)) out.paidDate = row.paid_date;
  if ("paid_at" in row && !("paidAt" in row)) out.paidAt = row.paid_at;
  if ("fee_id" in row && !("feeId" in row)) out.feeId = row.fee_id;
  if ("assignment_id" in row && !("assignmentId" in row)) out.assignmentId = row.assignment_id;
  if ("max_marks" in row && !("maxMarks" in row)) out.maxMarks = row.max_marks;
  if ("allow_late_submission" in row && !("allowLateSubmission" in row)) out.allowLateSubmission = row.allow_late_submission;
  if ("attachment_path" in row && !("attachmentPath" in row)) out.attachmentPath = row.attachment_path;
  if ("attachment_name" in row && !("attachmentName" in row)) out.attachmentName = row.attachment_name;
  if ("storage_path" in row && !("storagePath" in row)) out.storagePath = row.storage_path;
  if ("file_name" in row && !("fileName" in row)) out.fileName = row.file_name;
  if ("mime_type" in row && !("mimeType" in row)) out.mimeType = row.mime_type;
  if ("size_bytes" in row && !("sizeBytes" in row)) out.sizeBytes = row.size_bytes;
  if ("is_late" in row && !("isLate" in row)) out.isLate = row.is_late;
  if ("submitted_at" in row && !("submittedAt" in row)) out.submittedAt = row.submitted_at;
  if ("graded_at" in row && !("gradedAt" in row)) out.gradedAt = row.graded_at;
  if ("text_answer" in row && !("textAnswer" in row)) out.textAnswer = row.text_answer;
  if ("quiz_id" in row && !("quizId" in row)) out.quizId = row.quiz_id;
  if ("duration_minutes" in row && !("durationMinutes" in row)) out.durationMinutes = row.duration_minutes;
  if ("open_at" in row && !("openAt" in row)) out.openAt = row.open_at;
  if ("close_at" in row && !("closeAt" in row)) out.closeAt = row.close_at;
  if ("release_answers" in row && !("releaseAnswers" in row)) out.releaseAnswers = row.release_answers;
  if ("results_published" in row && !("resultsPublished" in row)) out.resultsPublished = row.results_published;
  if ("total_marks" in row && !("totalMarks" in row)) out.totalMarks = row.total_marks;
  if ("question_count" in row && !("questionCount" in row)) out.questionCount = row.question_count;
  if ("scheduled_at" in row && !("scheduledAt" in row)) out.scheduledAt = row.scheduled_at;
  if ("end_at" in row && !("endAt" in row)) out.endAt = row.end_at;
  if ("started_at" in row && !("startedAt" in row)) out.startedAt = row.started_at;
  if ("ended_at" in row && !("endedAt" in row)) out.endedAt = row.ended_at;
  if ("cancelled_at" in row && !("cancelledAt" in row)) out.cancelledAt = row.cancelled_at;
  if ("cancel_reason" in row && !("cancelReason" in row)) out.cancelReason = row.cancel_reason;
  if ("meeting_provider" in row && !("meetingProvider" in row)) out.meetingProvider = row.meeting_provider;
  if ("meeting_url" in row && !("meetingUrl" in row)) out.meetingUrl = row.meeting_url;
  if ("meeting_code" in row && !("meetingCode" in row)) out.meetingCode = row.meeting_code;
  if ("live_class_id" in row && !("liveClassId" in row)) out.liveClassId = row.live_class_id;
  if ("join_clicked_at" in row && !("joinClickedAt" in row)) out.joinClickedAt = row.join_clicked_at;
  if ("last_clicked_at" in row && !("lastClickedAt" in row)) out.lastClickedAt = row.last_clicked_at;
  if ("click_count" in row && !("clickCount" in row)) out.clickCount = row.click_count;
  if ("attendance_status" in row && !("attendanceStatus" in row)) out.attendanceStatus = row.attendance_status;
  if ("verified_at" in row && !("verifiedAt" in row)) out.verifiedAt = row.verified_at;
  if ("synced_date" in row && !("syncedDate" in row)) out.syncedDate = row.synced_date;
  if ("join_url" in row && !("joinUrl" in row)) out.joinUrl = row.join_url;
  if ("room_name" in row && !("roomName" in row)) out.roomName = row.room_name;
  if ("video_url" in row && !("videoUrl" in row)) out.videoUrl = row.video_url;
  if ("source_type" in row && !("sourceType" in row)) out.sourceType = row.source_type;
  if ("duration_text" in row && !("durationText" in row)) out.durationText = row.duration_text;
  if ("view_count" in row && !("viewCount" in row)) out.viewCount = row.view_count;
  if ("target_class_id" in row && !("targetClassId" in row)) out.targetClassId = row.target_class_id;
  if ("created_by_name" in row && !("createdByName" in row)) out.createdByName = row.created_by_name;
  if ("created_at" in row && !("createdAt" in row)) out.createdAt = row.created_at;
  if ("updated_at" in row && !("updatedAt" in row)) out.updatedAt = row.updated_at;
  if ("sent_at" in row && !("sentAt" in row)) out.sentAt = row.sent_at;
  if ("link_hash" in row && !("linkHash" in row)) out.linkHash = row.link_hash;
  if ("sender_uid" in row && !("senderUid" in row)) out.senderUid = row.sender_uid;
  if ("sender_name" in row && !("senderName" in row)) out.senderName = row.sender_name;
  if ("last_message" in row && !("lastMessage" in row)) out.lastMessage = row.last_message;
  if ("last_at" in row && !("lastAt" in row)) out.lastAt = row.last_at;
  if ("multi_select" in row && !("multiSelect" in row)) out.multiSelect = row.multi_select;
  return out;
}

export async function queryTable(tableName, buildFn, selectCols = "*") {
  const supabase = await getSupabase();
  let q = supabase.from(tableName).select(selectCols);
  if (typeof buildFn === "function") {
    q = buildFn(q);
  }
  const {data, error} = await q;
  if (error) throw error;
  return (data || []).map(normalizeRow);
}

export async function queryCount(tableName, buildFn) {
  const supabase = await getSupabase();
  let q = supabase.from(tableName).select("id", {count: "exact", head: true});
  if (typeof buildFn === "function") {
    q = buildFn(q);
  }
  const {count, error} = await q;
  if (error) throw error;
  return count || 0;
}

export async function queryPaginated(tableName, buildFn, pageSize = 20, offset = 0) {
  const supabase = await getSupabase();
  let q = supabase.from(tableName).select("*").range(offset, offset + pageSize);
  if (typeof buildFn === "function") {
    q = buildFn(q);
  }
  const {data, error} = await q;
  if (error) throw error;
  const rows = (data || []).map(normalizeRow);
  const hasMore = rows.length > pageSize;
  return {
    rows: hasMore ? rows.slice(0, pageSize) : rows,
    nextOffset: offset + pageSize,
    hasMore
  };
}
