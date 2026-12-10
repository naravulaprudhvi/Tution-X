import {getSupabase, apiCall} from "./supabaseClient.js";
import {normalizeRow} from "./databaseService.js";

export async function fetchUserNotifications(uid, maxRows = 50) {
  const supabase = await getSupabase();
  const {data, error} = await supabase
    .from("notifications")
    .select("*")
    .eq("user_id", uid)
    .order("created_at", {ascending: false})
    .limit(maxRows);
  if (error) throw error;
  return (data || []).map(normalizeRow);
}

export async function fetchNotificationPreferences(uid) {
  const supabase = await getSupabase();
  const {data} = await supabase
    .from("notification_preferences")
    .select("*")
    .eq("user_id", uid)
    .maybeSingle();
  return data || {
    push_enabled: true,
    attendance_alerts: true,
    fee_reminders: true,
    assignment_updates: true,
    quiz_updates: true,
    announcements: true,
    chat_messages: true,
    timetable_changes: true
  };
}

export async function saveNotificationPreferences(prefs) {
  return apiCall("updateNotificationPreferences", prefs);
}

export async function markNotificationRead(notifId = "") {
  return apiCall("markNotificationsRead", notifId ? {notifId} : {});
}
