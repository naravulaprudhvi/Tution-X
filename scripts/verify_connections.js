/**
 * Verifies live Supabase (Auth, Postgres schema, Storage buckets, RLS) and OneSignal REST connectivity
 * without printing or exposing any private secret keys.
 * Usage: node scripts/verify_connections.js [--send-test-push] [--external-id <uid>]
 */

const config = require("../backend/server/config");
const {createClient} = require("@supabase/supabase-js");

async function main() {
  const args = process.argv.slice(2);
  const sendPush = args.includes("--send-test-push");
  const extIdx = args.indexOf("--external-id");
  const externalId = extIdx !== -1 && args[extIdx + 1] ? args[extIdx + 1].trim() : "";

  console.log("=== 1. Configuration Presence (Secrets Redacted) ===");
  console.log({
    supabaseUrl: config.SUPABASE_URL || "(missing)",
    hasPublishableKey: Boolean(config.SUPABASE_ANON_KEY),
    hasSecretKey: Boolean(config.SUPABASE_SERVICE_ROLE_KEY),
    onesignalAppId: config.ONESIGNAL_APP_ID || "(missing)",
    hasOneSignalRestKey: Boolean(config.ONESIGNAL_REST_API_KEY)
  });

  if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY || !config.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Missing Supabase configuration in .env");
  }

  console.log("\n=== 2. Supabase Connectivity & Schema Status ===");
  const anonClient = createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
    auth: {persistSession: false, autoRefreshToken: false}
  });
  const adminClient = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {persistSession: false, autoRefreshToken: false}
  });

  const {data: usersList, error: authErr} = await adminClient.auth.admin.listUsers({page: 1, perPage: 10});
  console.log(
    "Auth admin.listUsers:",
    authErr ? {ok: false, error: authErr.message} : {ok: true, userCount: (usersList?.users || []).length}
  );

  const {data: buckets, error: bktErr} = await adminClient.storage.listBuckets();
  console.log(
    "Storage.listBuckets:",
    bktErr
      ? {ok: false, error: bktErr.message}
      : {ok: true, buckets: (buckets || []).map((b) => `${b.id}(public:${b.public})`)}
  );

  const tablesToProbe = [
    "profiles",
    "classes",
    "subjects",
    "timetable_slots",
    "attendance",
    "materials",
    "recorded_lessons",
    "assignments",
    "assignment_submissions",
    "quizzes",
    "quiz_questions",
    "quiz_keys",
    "quiz_attempts",
    "fee_records",
    "fee_payments",
    "notifications",
    "notification_preferences",
    "notification_deliveries"
  ];

  const missingTables = [];
  for (const tbl of tablesToProbe) {
    const {error} = await adminClient.from(tbl).select("*").limit(1);
    if (error) {
      missingTables.push({table: tbl, error: error.message});
    }
  }
  console.log("Database schema check:", {
    checked: tablesToProbe.length,
    missingCount: missingTables.length,
    missingTables: missingTables.slice(0, 5)
  });

  if (missingTables.length === 0) {
    const {data: anonProf, error: anonProfErr} = await anonClient.from("profiles").select("id").limit(1);
    const {data: anonKeys, error: anonKeysErr} = await anonClient.from("quiz_keys").select("quiz_id").limit(1);
    console.log("RLS check (anonymous key):", {
      profilesBlockedOrEmpty: Boolean(anonProfErr) || (anonProf || []).length === 0,
      quizKeysBlocked: Boolean(anonKeysErr) || (anonKeys || []).length === 0
    });
  }

  console.log("\n=== 3. OneSignal REST API Connectivity ===");
  if (!config.ONESIGNAL_APP_ID || !config.ONESIGNAL_REST_API_KEY) {
    console.log("OneSignal check skipped: ONESIGNAL_APP_ID or ONESIGNAL_REST_API_KEY missing.");
    return;
  }

  const osResp = await fetch(`https://api.onesignal.com/apps/${encodeURIComponent(config.ONESIGNAL_APP_ID)}`, {
    headers: {Authorization: `Key ${config.ONESIGNAL_REST_API_KEY}`}
  });
  const osJson = await osResp.json().catch(() => ({}));
  console.log("OneSignal App check:", {
    httpStatus: osResp.status,
    ok: osResp.ok,
    appName: osJson.name || null,
    chromeWebOrigin: osJson.chrome_web_origin || "(not configured in OneSignal dashboard)",
    players: osJson.players ?? null,
    messageablePlayers: osJson.messageable_players ?? null,
    errors: osJson.errors || null
  });

  if (sendPush) {
    const pushBody = {
      app_id: config.ONESIGNAL_APP_ID,
      target_channel: "push",
      headings: {en: "Tution X Test Notification"},
      contents: {en: "Your OneSignal Web Push integration is working!"},
      ...(externalId
        ? {include_aliases: {external_id: [externalId]}}
        : {included_segments: ["Total Subscriptions"]})
    };
    const pushResp = await fetch("https://api.onesignal.com/notifications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Authorization": `Key ${config.ONESIGNAL_REST_API_KEY}`
      },
      body: JSON.stringify(pushBody)
    });
    const pushJson = await pushResp.json().catch(() => ({}));
    console.log("OneSignal Test Push Dispatch:", {
      httpStatus: pushResp.status,
      ok: pushResp.ok,
      notificationId: pushJson.id || null,
      recipients: pushJson.recipients ?? 0,
      errors: pushJson.errors || null
    });
  }
}

main().catch((err) => {
  console.error("Verification failed:", err.message);
  process.exitCode = 1;
});
