"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "../..");

function createStorage(initial) {
  const values = new Map(Object.entries(initial || {}).map(([key, value]) => [key, JSON.stringify(value)]));
  return {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test("cloud student sessions get their verified profile but never fall back to mock API methods", async () => {
  const profile = { studentId: "STU-1234", fullName: "Example Student", enrollmentStatus: "enrolled" };
  const sessionStorage = createStorage({
    "icct-exam.session": {
      studentId: "STU-1234",
      token: "supabase-access-token",
      identitySession: { access_token: "supabase-access-token" },
      identityProfile: profile,
    },
  });
  const app = {};
  const window = { ExamApp: app, sessionStorage, location: { replace: () => {} } };
  const context = { window, sessionStorage, Promise };

  ["js/config.js", "js/services/api.js", "js/auth.js"].forEach((file) => {
    vm.runInNewContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
  });

  assert.equal(app.api.isMock(), false);
  assert.equal((await app.api.getProfile("supabase-access-token")).studentId, profile.studentId);
  await assert.rejects(app.api.lookupStudent("STU-1234"), (error) =>
    error.code === "FEATURE_UNAVAILABLE" && error.details.method === "lookupStudent");
});
