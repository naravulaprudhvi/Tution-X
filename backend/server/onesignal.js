const config = require("./config");
const {getSupabaseAdmin} = require("./supabaseAdmin");

const PREF_COL_BY_TYPE = {
  attendance: "attendance_alerts",
  fee_due: "fee_reminders",
  fee_reminder: "fee_reminders",
  payment_success: "fee_reminders",
  payment_failed: "fee_reminders",
  refund_processed: "fee_reminders",
  refund_failed: "fee_reminders",
  assignment: "assignment_updates",
  assignment_submitted: "assignment_updates",
  assignment_graded: "assignment_updates",
  quiz: "quiz_updates",
  exam_results: "quiz_updates",
  announcement: "announcements",
  chat: "chat_messages",
  timetable: "timetable_changes",
  live_class: "timetable_changes",
  live_class_scheduled: "timetable_changes",
  live_class_starting_soon: "timetable_changes",
  live_class_reminder: "timetable_changes",
  live_class_started: "timetable_changes",
  live_class_rescheduled: "timetable_changes",
  live_class_cancelled: "timetable_changes"
};

/**
 * Dispatch OneSignal Web Push using External User IDs (Supabase Auth UUIDs).
 * Never stores or leaks REST API keys to the client and records exact delivery state
 * (queued / accepted / failed / skipped) in notification_deliveries.
 */
async function sendOneSignalPush({userIds, title, body, linkHash = "#home", type = "info", eventKey = null}) {
  const uniqueIds = Array.from(new Set((userIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return {status: "skipped", reason: "no_targets", recipientCount: 0};
  }

  const supabase = getSupabaseAdmin();

  if (!config.ONESIGNAL_APP_ID || !config.ONESIGNAL_REST_API_KEY) {
    await supabase
      .from("notification_deliveries")
      .insert({
        event_key: eventKey,
        target_type: "user",
        target_value: `${uniqueIds.length} user(s)`,
        status: "skipped",
        recipient_count: uniqueIds.length,
        error_message: "OneSignal credentials not configured on server."
      })
      .then(() => {})
      .catch(() => {});
    return {status: "skipped", reason: "onesignal_not_configured", recipientCount: uniqueIds.length};
  }

  // Respect user notification preferences stored in Supabase
  let eligibleIds = uniqueIds;
  try {
    const prefCol = PREF_COL_BY_TYPE[type];
    const {data: prefs} = await supabase
      .from("notification_preferences")
      .select("*")
      .in("user_id", uniqueIds);

    if (Array.isArray(prefs) && prefs.length > 0) {
      const prefMap = new Map(prefs.map((p) => [p.user_id, p]));
      eligibleIds = uniqueIds.filter((uid) => {
        const p = prefMap.get(uid);
        if (!p) return true; // default opt-in if preferences row not yet customized
        if (p.push_enabled === false) return false;
        if (prefCol && p[prefCol] === false) return false;
        return true;
      });
    }
  } catch {
    // Non-fatal; fall back to sending to requested targets
  }

  if (eligibleIds.length === 0) {
    await supabase
      .from("notification_deliveries")
      .insert({
        event_key: eventKey,
        target_type: "user",
        target_value: "0 eligible after preferences",
        status: "skipped",
        recipient_count: 0
      })
      .then(() => {})
      .catch(() => {});
    return {status: "skipped", reason: "opted_out", recipientCount: 0};
  }

  const targetUrl = config.APP_ORIGIN
    ? `${config.APP_ORIGIN.replace(/\/$/, "")}/dashboard.html${linkHash}`
    : `/dashboard.html${linkHash}`;

  const payload = {
    app_id: config.ONESIGNAL_APP_ID,
    target_channel: "push",
    include_aliases: {external_id: eligibleIds},
    headings: {en: String(title || "Tution X").slice(0, 120)},
    contents: {en: String(body || "You have a new update.").slice(0, 240)},
    url: targetUrl,
    data: {type, linkHash}
  };

  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const resp = await fetch("https://api.onesignal.com/notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Authorization": `Key ${config.ONESIGNAL_REST_API_KEY}`
        },
        body: JSON.stringify(payload)
      });
      const json = await resp.json().catch(() => ({}));

      if (resp.ok && !json.errors) {
        await supabase
          .from("notification_deliveries")
          .insert({
            event_key: eventKey,
            target_type: "user",
            target_value: `${eligibleIds.length} user(s)`,
            status: "accepted",
            onesignal_id: json.id || null,
            recipient_count: Number(json.recipients || eligibleIds.length),
            response_meta: json
          })
          .then(() => {})
          .catch(() => {});
        return {status: "accepted", onesignalId: json.id || null, recipientCount: eligibleIds.length};
      }

      lastErr =
        (Array.isArray(json.errors) ? json.errors.join("; ") : JSON.stringify(json.errors || json)) ||
        `HTTP ${resp.status}`;
      if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
        break; // Do not retry non-transient 4xx validation/config errors
      }
    } catch (err) {
      lastErr = err && err.message ? err.message : "Network error contacting OneSignal";
    }
  }

  await supabase
    .from("notification_deliveries")
    .insert({
      event_key: eventKey,
      target_type: "user",
      target_value: `${eligibleIds.length} user(s)`,
      status: "failed",
      recipient_count: eligibleIds.length,
      error_message: String(lastErr || "Unknown OneSignal error").slice(0, 400)
    })
    .then(() => {})
    .catch(() => {});

  return {status: "failed", error: lastErr, recipientCount: eligibleIds.length};
}

module.exports = {sendOneSignalPush};
