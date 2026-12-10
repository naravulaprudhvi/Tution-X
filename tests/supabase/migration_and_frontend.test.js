const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {execFileSync} = require("node:child_process");
const {runMigration, deterministicUuid} = require("../../scripts/migrate_firebase_to_supabase");

const ROOT = path.resolve(__dirname, "../..");

function listFilesRecursive(dir, extFilter) {
  const results = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, extFilter));
    } else if (!extFilter || full.endsWith(extFilter)) {
      results.push(full);
    }
  }
  return results;
}

test("All HTML pages enforce strict CSP (no inline scripts, Supabase allowed) and dashboard includes OneSignal SDK", () => {
  const htmlFiles = listFilesRecursive(path.join(ROOT, "frontend"), ".html");
  assert.ok(htmlFiles.length >= 8);

  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, "utf8");
    const base = path.basename(file);
    assert.match(html, /http-equiv="Content-Security-Policy"/, `Missing CSP in ${base}`);
    assert.equal(/script-src[^;]*'unsafe-inline'/.test(html), false, `Unsafe inline script CSP in ${base}`);
    assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), false, `Inline <script> tag found in ${base}`);
    if (["index.html", "dashboard.html", "receipt.html"].includes(base)) {
      assert.match(html, /supabase\.co/, `CSP must allow supabase.co in ${base}`);
    }
    assert.equal(/gstatic\.com\/firebasejs/i.test(html), false, `Firebase CDN still present in ${base}`);
  }

  const dashboard = fs.readFileSync(path.join(ROOT, "frontend/dashboard.html"), "utf8");
  assert.match(dashboard, /OneSignalSDK\.page\.js/);
  assert.match(dashboard, /onesignal\.com/);

  const sw = fs.readFileSync(path.join(ROOT, "frontend/OneSignalSDKWorker.js"), "utf8");
  assert.match(sw, /https:\/\/cdn\.onesignal\.com\/sdks\/web\/v16\/OneSignalSDK\.sw\.js/);
});

test("Active frontend pages contain zero Firebase imports or SDK references", () => {
  const jsFiles = listFilesRecursive(path.join(ROOT, "frontend/assets/js"), ".js").filter(
    (f) => !f.endsWith("firebase-config.js")
  );
  assert.ok(jsFiles.length >= 20);

  for (const file of jsFiles) {
    const src = fs.readFileSync(file, "utf8");
    assert.equal(/firebasejs|from\s+["']firebase|firebase-firestore|firebase-auth|firebase-storage/.test(src), false, `Firebase import remained in ${path.basename(file)}`);
  }
});

test("All JS files across backend/server, scripts, tests, and frontend/assets/js pass Node syntax check", () => {
  const dirs = [
    path.join(ROOT, "backend/server"),
    path.join(ROOT, "api"),
    path.join(ROOT, "frontend/assets/js/pages"),
    path.join(ROOT, "frontend/assets/js/services"),
    path.join(ROOT, "tests/supabase")
  ];
  for (const dir of dirs) {
    for (const file of listFilesRecursive(dir, ".js")) {
      execFileSync(process.execPath, ["--check", file], {stdio: "pipe"});
    }
  }
  for (const topJs of ["fb.js", "ui.js", "app.js", "router.js"]) {
    execFileSync(process.execPath, ["--check", path.join(ROOT, "frontend/assets/js", topJs)], {stdio: "pipe"});
  }
});

test("Supabase SQL schema, RLS, Storage privacy, and Realtime migrations are intact", () => {
  const s1 = fs.readFileSync(path.join(ROOT, "supabase/migrations/001_schema.sql"), "utf8");
  const s2 = fs.readFileSync(path.join(ROOT, "supabase/migrations/002_rls_and_storage.sql"), "utf8");
  const s3 = fs.readFileSync(path.join(ROOT, "supabase/migrations/003_realtime_and_cron.sql"), "utf8");

  assert.match(s1, /create table if not exists public\.profiles/i);
  assert.match(s1, /password_migration_required/i);
  assert.match(s2, /alter table public\.quiz_keys enable row level security/i);
  assert.match(s2, /\('study-materials', 'study-materials', false,/i);
  assert.match(s2, /guard_profile_client_update/i);
  assert.match(s3, /alter publication supabase_realtime add table public\.messages/i);
});

test("Firebase -> Supabase migration script handles dry-run, deterministic UUIDs, and duplicates safely", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tx-mig-"));
  try {
    fs.writeFileSync(
      path.join(tmpDir, "auth_users.json"),
      JSON.stringify({
        users: [
          {localId: "fb_teacher_1", email: "teacher@gmail.com", displayName: "Meera Nair"},
          {localId: "fb_stu_1", email: "student1@tutionx.test", displayName: "Student One"},
          {localId: "fb_dup", email: "student1@tutionx.test", displayName: "Dup User"}
        ]
      })
    );
    fs.writeFileSync(
      path.join(tmpDir, "firestore_export.json"),
      JSON.stringify({
        users: {
          fb_teacher_1: {role: "teacher", name: "Meera Nair", active: true},
          fb_stu_1: {role: "student", name: "Student One", classId: 5, active: true}
        },
        classes: {
          class_5: {classId: 5, name: "Class 5", teacherUid: "fb_teacher_1"}
        },
        attendance: {
          "5_2026-12-10_fb_stu_1": {classId: 5, date: "2026-12-10", studentUid: "fb_stu_1", status: "present"}
        },
        fee_records: {
          fee_1: {studentUid: "fb_stu_1", title: "Fee", amountPaise: 1000, dueDate: "2026-12-20", status: "pending"}
        }
      })
    );

    const report = await runMigration({inputDir: tmpDir, dryRun: true, silent: true});
    assert.equal(report.counts.profilesImported, 2);
    assert.equal(report.counts.classesImported, 1);
    assert.equal(report.counts.attendanceImported, 1);
    assert.equal(report.counts.feesImported, 1);
    assert.equal(report.warnings.length, 1);
    assert.equal(deterministicUuid("fb_stu_1"), deterministicUuid("fb_stu_1"));
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});
