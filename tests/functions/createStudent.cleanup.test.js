const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

function loadWithFakeAdmin(fakeAdmin) {
  const functionsDir = path.resolve(__dirname, "../../backend/functions");
  const functionsIndexPath = path.join(functionsDir, "index.js");

  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(functionsDir)) {
      delete require.cache[key];
    }
  }

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "firebase-admin") return fakeAdmin;
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    return require(functionsIndexPath);
  } finally {
    Module._load = originalLoad;
  }
}

describe("createStudent partial-failure rollback unit test", () => {
  it("deletes created Auth user if Firestore batch.commit fails", async () => {
    const deletedUids = [];
    let claimsSet = null;

    const fakeAuth = {
      createUser: async ({ email, displayName }) => ({ uid: "orphan_uid_1", email, displayName }),
      setCustomUserClaims: async (uid, claims) => {
        claimsSet = { uid, claims };
      },
      deleteUser: async (uid) => {
        deletedUids.push(uid);
      }
    };

    const fakeDb = {
      doc: (p) => ({ path: p }),
      collection: (c) => ({ doc: () => ({ path: `${c}/auto` }) }),
      batch: () => ({
        set: () => {},
        commit: async () => {
          throw new Error("Simulated Firestore write failure");
        }
      })
    };

    const fakeAdmin = {
      apps: [{ name: "mock" }],
      initializeApp: () => {},
      auth: () => fakeAuth,
      firestore: Object.assign(() => fakeDb, {
        FieldValue: { serverTimestamp: () => "SERVER_TS" }
      })
    };

    const fns = loadWithFakeAdmin(fakeAdmin);

    await assert.rejects(
      () =>
        fns.createStudent.run({
          auth: { uid: "teacher_1", token: { role: "teacher" } },
          data: {
            name: "Test Student",
            email: "rollback@tutionx.test",
            classId: 4,
            password: "Password@123"
          }
        }),
      (err) => {
        assert.equal(err.code, "internal");
        return true;
      }
    );

    assert.deepEqual(claimsSet, { uid: "orphan_uid_1", claims: { role: "student", classId: 4 } });
    assert.deepEqual(deletedUids, ["orphan_uid_1"]);
  });

  it("deletes created Auth user if setCustomUserClaims fails", async () => {
    const deletedUids = [];

    const fakeAuth = {
      createUser: async () => ({ uid: "orphan_uid_2" }),
      setCustomUserClaims: async () => {
        throw new Error("Simulated claims failure");
      },
      deleteUser: async (uid) => {
        deletedUids.push(uid);
      }
    };

    const fakeAdmin = {
      apps: [{ name: "mock" }],
      initializeApp: () => {},
      auth: () => fakeAuth,
      firestore: Object.assign(() => ({}), {
        FieldValue: { serverTimestamp: () => "SERVER_TS" }
      })
    };

    const fns = loadWithFakeAdmin(fakeAdmin);

    await assert.rejects(
      () =>
        fns.createStudent.run({
          auth: { uid: "teacher_1", token: { role: "teacher" } },
          data: {
            name: "Test Student 2",
            email: "rollback2@tutionx.test",
            classId: 5,
            password: "Password@123"
          }
        }),
      (err) => {
        assert.equal(err.code, "internal");
        return true;
      }
    );

    assert.deepEqual(deletedUids, ["orphan_uid_2"]);
  });
});
