const test = require("node:test");
const assert = require("node:assert/strict");
const {createMemorySupabase} = require("./mockSupabase");

const USER_OPT_IN = "20000000-0000-4000-a000-000000000001";
const USER_OPT_OUT = "20000000-0000-4000-a000-000000000002";

const mem = createMemorySupabase({
  notification_preferences: [
    {user_id: USER_OPT_IN, push_enabled: true, fee_reminders: true},
    {user_id: USER_OPT_OUT, push_enabled: false, fee_reminders: false}
  ]
});

const supaAdminPath = require.resolve("../../backend/server/supabaseAdmin");
require.cache[supaAdminPath] = {
  id: supaAdminPath,
  filename: supaAdminPath,
  loaded: true,
  exports: {getSupabaseAdmin: () => mem}
};

const config = require("../../backend/server/config");
const {sendOneSignalPush} = require("../../backend/server/onesignal");
const {sendUserNotifications} = require("../../backend/server/common");

test("OneSignal push records 'skipped' gracefully when REST key is unset", async () => {
  config.ONESIGNAL_APP_ID = "";
  config.ONESIGNAL_REST_API_KEY = "";
  const res = await sendOneSignalPush({
    userIds: [USER_OPT_IN],
    title: "Test Notice",
    body: "Hello",
    type: "announcement"
  });
  assert.equal(res.status, "skipped");
  assert.equal(res.reason, "onesignal_not_configured");
});

test("OneSignal push filters opted-out users, dispatches REST API with External ID, and records delivery", async () => {
  config.ONESIGNAL_APP_ID = "app-id-test";
  config.ONESIGNAL_REST_API_KEY = "rest-key-test";

  const origFetch = global.fetch;
  let capturedRequest = null;
  global.fetch = async (url, opts) => {
    capturedRequest = {url, opts};
    return {
      ok: true,
      status: 200,
      async json() {
        return {id: "os_notif_abc123", recipients: 1};
      }
    };
  };

  try {
    const res = await sendOneSignalPush({
      userIds: [USER_OPT_IN, USER_OPT_OUT],
      title: "Fee reminder",
      body: "Due soon",
      linkHash: "#family",
      type: "fee_reminder",
      eventKey: "fee_evt_1"
    });
    assert.equal(res.status, "accepted");
    assert.equal(res.onesignalId, "os_notif_abc123");
    assert.equal(capturedRequest.url, "https://api.onesignal.com/notifications");
    assert.equal(capturedRequest.opts.headers.Authorization, "Key rest-key-test");
    const parsedBody = JSON.parse(capturedRequest.opts.body);
    assert.deepEqual(parsedBody.include_aliases.external_id, [USER_OPT_IN]);
    assert.equal(parsedBody.data.linkHash, "#family");
  } finally {
    global.fetch = origFetch;
  }
});

test("sendUserNotifications deduplicates in-app notifications by eventKey", async () => {
  config.ONESIGNAL_APP_ID = "";
  config.ONESIGNAL_REST_API_KEY = "";

  const r1 = await sendUserNotifications({
    uids: [USER_OPT_IN],
    type: "fee_reminder",
    title: "Due today",
    body: "Please pay",
    linkHash: "#family",
    eventKey: "unique_rem_1"
  });
  assert.equal(r1.notified, 1);

  await sendUserNotifications({
    uids: [USER_OPT_IN],
    type: "fee_reminder",
    title: "Due today",
    body: "Please pay",
    linkHash: "#family",
    eventKey: "unique_rem_1"
  });
  assert.equal((mem.tables.get("notifications") || []).length, 1);
});
