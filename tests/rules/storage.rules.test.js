process.env.NO_PROXY = process.env.NO_PROXY ? `${process.env.NO_PROXY},127.0.0.1,localhost` : "127.0.0.1,localhost";
process.env.no_proxy = process.env.NO_PROXY;

const { describe, it, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds
} = require("@firebase/rules-unit-testing");
const { ref, uploadBytes, getBytes } = require("firebase/storage");

const PROJECT_ID = "demo-tution-x-storage-test";
let testEnv;

before(async () => {
  const rules = fs.readFileSync(path.resolve(__dirname, "../../storage.rules"), "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    storage: { rules }
  });
});

after(async () => {
  if (testEnv) await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearStorage();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const st = ctx.storage();
    const sample = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]);
    await uploadBytes(ref(st, "materials/5/notes.pdf"), sample, { contentType: "application/pdf" });
    await uploadBytes(ref(st, "materials/8/notes.pdf"), sample, { contentType: "application/pdf" });
    await uploadBytes(ref(st, "assignments/5/a1/teacher/prompt.pdf"), sample, { contentType: "application/pdf" });
    await uploadBytes(ref(st, "assignments/8/a2/teacher/prompt.pdf"), sample, { contentType: "application/pdf" });
    await uploadBytes(ref(st, "assignments/5/a1/submissions/student_1/hw.pdf"), sample, { contentType: "application/pdf" });
    await uploadBytes(ref(st, "assignments/8/a2/submissions/student_2/hw.pdf"), sample, { contentType: "application/pdf" });
    await uploadBytes(ref(st, "recorded_lessons/5/lesson1.mp4"), new Uint8Array([0, 1, 2]), { contentType: "video/mp4" });
    await uploadBytes(ref(st, "recorded_lessons/8/lesson1.mp4"), new Uint8Array([0, 1, 2]), { contentType: "video/mp4" });
  });
});

describe("Storage security rules", () => {
  it("denies unauthenticated users from reading or writing any files", async () => {
    const st = testEnv.unauthenticatedContext().storage();
    await assertFails(getBytes(ref(st, "materials/5/notes.pdf")));
    await assertFails(getBytes(ref(st, "assignments/5/a1/teacher/prompt.pdf")));
    await assertFails(getBytes(ref(st, "recorded_lessons/5/lesson1.mp4")));
    await assertFails(
      uploadBytes(ref(st, "assignments/5/a1/submissions/student_1/x.pdf"), new Uint8Array([1]), {
        contentType: "application/pdf"
      })
    );
  });

  it("denies authenticated users without a teacher/student role claim (unclaimed account)", async () => {
    const st = testEnv.authenticatedContext("unclaimed_uid", {}).storage();
    await assertFails(getBytes(ref(st, "materials/5/notes.pdf")));
    await assertFails(getBytes(ref(st, "assignments/5/a1/teacher/prompt.pdf")));
    await assertFails(getBytes(ref(st, "recorded_lessons/5/lesson1.mp4")));
    await assertFails(getBytes(ref(st, "assignments/5/a1/submissions/unclaimed_uid/hw.pdf")));
    await assertFails(
      uploadBytes(ref(st, "assignments/5/a1/submissions/unclaimed_uid/hw.pdf"), new Uint8Array([1, 2]), {
        contentType: "application/pdf"
      })
    );
  });

  it("enforces cross-class isolation, submission ownership, file type, and 5 MB limit for students", async () => {
    const st = testEnv.authenticatedContext("student_1", { role: "student", classId: 5 }).storage();

    // Own class allowed
    await assertSucceeds(getBytes(ref(st, "materials/5/notes.pdf")));
    await assertSucceeds(getBytes(ref(st, "recorded_lessons/5/lesson1.mp4")));
    await assertSucceeds(getBytes(ref(st, "assignments/5/a1/teacher/prompt.pdf")));
    await assertSucceeds(getBytes(ref(st, "assignments/5/a1/submissions/student_1/hw.pdf")));
    await assertSucceeds(
      uploadBytes(ref(st, "assignments/5/a1/submissions/student_1/new.pdf"), new Uint8Array([1, 2, 3]), {
        contentType: "application/pdf"
      })
    );

    // Cross-class denied
    await assertFails(getBytes(ref(st, "materials/8/notes.pdf")));
    await assertFails(getBytes(ref(st, "recorded_lessons/8/lesson1.mp4")));
    await assertFails(getBytes(ref(st, "assignments/8/a2/teacher/prompt.pdf")));

    // Cross-student submission read/write denied
    await assertFails(getBytes(ref(st, "assignments/8/a2/submissions/student_2/hw.pdf")));
    await assertFails(
      uploadBytes(ref(st, "assignments/5/a1/submissions/student_2/new.pdf"), new Uint8Array([1, 2, 3]), {
        contentType: "application/pdf"
      })
    );

    // Disallowed MIME type or >5 MB denied
    await assertFails(
      uploadBytes(ref(st, "assignments/5/a1/submissions/student_1/bad.html"), new Uint8Array([1, 2, 3]), {
        contentType: "text/html"
      })
    );
    await assertFails(
      uploadBytes(
        ref(st, "assignments/5/a1/submissions/student_1/big.pdf"),
        new Uint8Array(5 * 1024 * 1024 + 10),
        { contentType: "application/pdf" }
      )
    );

    // Cannot upload teacher resources
    await assertFails(
      uploadBytes(ref(st, "materials/5/hack.pdf"), new Uint8Array([1, 2]), {
        contentType: "application/pdf"
      })
    );
    await assertFails(
      uploadBytes(ref(st, "assignments/5/a1/teacher/hack.pdf"), new Uint8Array([1, 2]), {
        contentType: "application/pdf"
      })
    );
    await assertFails(
      uploadBytes(ref(st, "recorded_lessons/5/hack.mp4"), new Uint8Array([1, 2]), {
        contentType: "video/mp4"
      })
    );
  });

  it("allows teachers to upload materials, teacher files, and read submissions", async () => {
    const st = testEnv.authenticatedContext("teacher_1", { role: "teacher" }).storage();
    await assertSucceeds(
      uploadBytes(ref(st, "materials/5/ch2.pdf"), new Uint8Array([1, 2, 3]), {
        contentType: "application/pdf"
      })
    );
    await assertSucceeds(getBytes(ref(st, "assignments/5/a1/submissions/student_1/hw.pdf")));
  });
});
