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

test("Home selects the assigned live room ahead of future rows and keeps waiting, ended and empty states distinct", async () => {
  const {loadSessions, sessionState} = await import("../../frontend/assets/js/services/classSessions.js");
  const {renderSessions} = await import("../../frontend/assets/js/pages/home.js");
  const now = Date.now();
  const minute = 60_000;
  const make = (id, status, offset, classId = 5) => ({
    id, status, title: id, class_id: classId, subject_name: "Maths", duration_minutes: 45,
    scheduled_at: new Date(now + offset * minute).toISOString(), join_url: "https://meet.jit.si/" + id
  });
  global.testDatabase = createMemorySupabase({live_classes: [
    make("assigned", "live", -1000), make("other-grade", "live", -1, 6), make("finished", "ended", 0),
    make("late", "scheduled", -10), make("expired", "scheduled", -80),
    ...Array.from({length: 60}, (_, i) => make("lesson-" + i, "scheduled", (i + 1) * 10))
  ]});
  const rows = await loadSessions(5);
  assert.deepEqual(rows.map(r => r.id), ["assigned", "late", "lesson-0", "lesson-1", "lesson-2", "lesson-3", "lesson-4"]);
  const history = await loadSessions(5, {history: true});
  assert.deepEqual(history.slice(0, 2).map(r => r.id), ["assigned", "late"]);
  assert.ok(history.some(r => r.id === "finished"));
  const html = renderSessions(rows, false, now);
  assert.match(html, /https:\/\/meet.jit.si\/assigned"[^>]*>Join class/);
  assert.ok(html.indexOf("Live now") < html.indexOf("Next class"));
  assert.match(html, /In 10 min/);
  const [live, waiting, soon] = rows;
  assert.match(renderSessions([waiting, soon], false, now), /Waiting for teacher/);
  assert.match(renderSessions([soon], false, now), /Open Jitsi room/);
  assert.doesNotMatch(renderSessions([soon], false, now), /Enter waiting room/);
  const staleHtml = renderSessions([live, soon], false, now, [], {stale: true});
  assert.match(staleHtml, /Checking class status/);
  assert.doesNotMatch(staleHtml, />Join class</);
  assert.doesNotMatch(staleHtml, /meet\.jit\.si/);
  assert.doesNotMatch(renderSessions([soon], true, now, [], {stale: true}), /Start class/);
  assert.equal(sessionState(soon, now - 6 * minute).joinWindow, false);
  assert.equal(sessionState(waiting, now + 66 * minute).expired, true);
  const missing = renderSessions([{...live, joinUrl: ""}], false, now);
  assert.match(missing, /Meeting link unavailable/);
  assert.doesNotMatch(missing, />Join class</);
  const endedHtml = renderSessions([{...live, status: "ended"}], false, now);
  assert.doesNotMatch(endedHtml, /meet\.jit\.si/);
  assert.match(endedHtml, /Class ended/);
  assert.match(renderSessions([soon], false, now), /Opening soon/);
  assert.match(renderSessions([], false, now), /No upcoming online class/);
  assert.match(renderSessions([], false, now, [{subjectName: "English", dayOfWeek: 3, startTime: "08:00"}]), /English/);
  assert.match(renderSessions([soon], true, now), /Start class/);
  const teacherLive = renderSessions([live], true, now);
  assert.match(teacherLive, /Open Jitsi/);
  assert.match(teacherLive, /End class/);
  assert.match(renderSessions([], true, now), /Schedule class/);
});
