const test = require("node:test");
const assert = require("node:assert/strict");
const {registerHooks} = require("node:module");
const {createMemorySupabase} = require("./mockSupabase");

// The production ES modules import the browser SDK from a CDN.
global.location = {hostname: "localhost"};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("https://cdn.jsdelivr.net/npm/@supabase/")) {
      return {url: "data:text/javascript,export const createClient = () => globalThis.testDatabase", shortCircuit: true};
    }
    return next(specifier, context);
  }
});
test.after(() => hooks.deregister());

test("Home selects the assigned live Google Meet session ahead of future rows and keeps waiting, starting_soon, cancelled, ended and empty states distinct", async () => {
  const {loadSessions, sessionState, validateGoogleMeetUrl} = await import("../../frontend/assets/js/services/classSessions.js");
  const {renderSessions} = await import("../../frontend/assets/js/pages/home.js");
  const now = Date.now();
  const minute = 60_000;
  const make = (id, status, offset, classId = 5) => ({
    id,
    status,
    title: id,
    class_id: classId,
    subject_name: "Maths",
    duration_minutes: 45,
    scheduled_at: new Date(now + offset * minute).toISOString(),
    meeting_provider: "google_meet",
    join_url: ""
  });

  global.testDatabase = createMemorySupabase({
    live_classes: [
      make("assigned", "live", -1000),
      make("other-grade", "live", -1, 6),
      make("finished", "completed", 0),
      make("late", "scheduled", -10),
      make("expired", "scheduled", -80),
      ...Array.from({length: 60}, (_, i) => make("lesson-" + i, "scheduled", (i + 1) * 10))
    ]
  });

  const rows = await loadSessions(5);
  assert.deepEqual(rows.map((r) => r.id), ["assigned", "late", "lesson-0", "lesson-1", "lesson-2", "lesson-3", "lesson-4"]);

  const history = await loadSessions(5, {history: true});
  assert.deepEqual(history.slice(0, 2).map((r) => r.id), ["assigned", "late"]);
  assert.ok(history.some((r) => r.id === "finished"));

  const html = renderSessions(rows, false, now);
  assert.match(html, /class="[^"]*btn-join-live[^"]*"[^>]*data-id="assigned"[^>]*>Join class<\/button>/);
  assert.doesNotMatch(html, /meet\.jit\.si/);
  assert.doesNotMatch(html, /meet\.google\.com/);
  assert.ok(html.indexOf("Live now") < html.indexOf("Next class"));
  assert.match(html, /In 10 min/);

  const [live, waiting, soon] = rows;
  assert.match(renderSessions([waiting, soon], false, now), /Waiting for teacher/);
  assert.doesNotMatch(renderSessions([waiting, soon], false, now), />Join class</);
  assert.match(renderSessions([{...soon, status: "starting_soon"}], false, now), /Starting soon/);
  assert.doesNotMatch(renderSessions([{...soon, status: "starting_soon"}], false, now), />Join class</);

  const staleHtml = renderSessions([live, soon], false, now, [], {stale: true});
  assert.match(staleHtml, /Checking class status/);
  assert.doesNotMatch(staleHtml, />Join class</);
  assert.doesNotMatch(staleHtml, /btn-join-live/);
  assert.doesNotMatch(renderSessions([soon], true, now, [], {stale: true}), /Start class/);

  assert.equal(sessionState(soon, now - 6 * minute).joinWindow, false);
  assert.equal(sessionState(waiting, now + 66 * minute).expired, true);
  assert.equal(sessionState(live, now).joinWindow, true);

  const endedHtml = renderSessions([{...live, status: "completed"}], false, now);
  assert.match(endedHtml, /Class ended/);
  assert.doesNotMatch(endedHtml, />Join class</);

  const cancelledHtml = renderSessions([{...live, status: "cancelled"}], false, now);
  assert.match(cancelledHtml, /Class cancelled/);
  assert.doesNotMatch(cancelledHtml, />Join class</);

  assert.match(renderSessions([], false, now), /No upcoming online class/);
  assert.match(renderSessions([], false, now, [{subjectName: "English", dayOfWeek: 3, startTime: "08:00"}]), /English/);

  assert.match(renderSessions([soon], true, now), /Start class/);
  const teacherLive = renderSessions([live], true, now);
  assert.match(teacherLive, /Open Google Meet/);
  assert.match(teacherLive, /End class/);
  assert.match(renderSessions([], true, now), /Schedule class/);

  // Client Google Meet URL validation checks
  assert.equal(validateGoogleMeetUrl("https://meet.google.com/ABC-defg-hij").canonicalUrl, "https://meet.google.com/abc-defg-hij");
  assert.equal(validateGoogleMeetUrl("https://meet.google.com/new").valid, false);
  assert.equal(validateGoogleMeetUrl("https://meet.jit.si/test").valid, false);
  assert.equal(validateGoogleMeetUrl("http://meet.google.com/abc-defg-hij").valid, false);
});
