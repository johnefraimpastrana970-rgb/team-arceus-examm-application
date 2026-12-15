"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "../..");

function createStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    values,
  };
}

function createHarness(identityAuth) {
  const sessionStorage = createStorage();
  const app = { teacherIdentityAuth: identityAuth };
  const window = { ExamApp: app, sessionStorage, location: { replace() {} } };
  const context = { window, sessionStorage, setTimeout, clearTimeout };

  [
    "js/config.js",
    "js/services/api.js",
    "teacher access/js/teacher-config.js",
    "teacher access/js/services/teacher-api.js",
    "teacher access/js/services/teacher-live-auth.js",
    "teacher access/js/teacher-auth.js",
  ].forEach((file) => {
    vm.runInNewContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
  });
  return { app, api: app.teacherApi, auth: app.teacherAuth, sessionStorage };
}

test("teacher sign-in authenticates through Supabase without creating a local mock session", async () => {
  const requested = [];
  const { app, api, auth, sessionStorage } = createHarness({
    start: async (identifier) => {
      requested.push({ action: "start", identifier });
      return {
        challengeId: "teacher-challenge",
        length: 8,
        maskedDestination: "your registered institutional email",
        expiresAt: Date.now() + 300000,
        resendAvailableAt: Date.now() + 60000,
        attemptsLeft: 5,
        resendsLeft: 3,
      };
    },
    verify: async (challengeId, code) => {
      requested.push({ action: "verify", challengeId, code });
      return {
        portal: "teacher",
        externalId: "20197808",
        authUserId: "auth-user-id",
        displayName: "Example Teacher",
        maskedEmail: "e•••••@example.edu",
        attributes: { title: "Instructor", department: "Engineering" },
        session: {
          access_token: "supabase-access-token",
          refresh_token: "supabase-refresh-token",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        },
      };
    },
    resend: async () => { throw new Error("Not expected"); },
  });

  const started = await api.startSignIn("20197808");
  const verified = await api.verifyOtp(started.challenge.challengeId, "12345678");
  auth.startSession(verified.session);
  const profile = await api.getProfile(verified.session.token);

  assert.equal(app.config.mode, "live");
  assert.equal(api.isMock(), false);
  assert.deepEqual(requested, [
    { action: "start", identifier: "20197808" },
    { action: "verify", challengeId: "teacher-challenge", code: "12345678" },
  ]);
  assert.equal(profile.fullName, "Example Teacher");
  assert.equal(profile.role, "teacher");
  assert.equal(verified.session.token, verified.session.identitySession.access_token);
  assert.equal(sessionStorage.values.size, 1);
  assert.equal(sessionStorage.getItem(app.teacherConfig.sessionKey).includes("supabase-refresh-token"), true);
});

test("invalid teacher IDs are rejected before a Supabase code request starts", async () => {
  let requests = 0;
  const { api } = createHarness({ start: async () => { requests += 1; } });

  await assert.rejects(api.startSignIn("not!valid"), (error) => error.code === "VALIDATION");
  assert.equal(requests, 0);
});

test("a legacy non-Supabase teacher session is rejected", async () => {
  const { app, api, sessionStorage } = createHarness({});
  sessionStorage.setItem(app.teacherConfig.sessionKey, JSON.stringify({
    employeeId: "20197808",
    token: "legacy-mock-token",
    identitySession: { access_token: "supabase-access-token" },
    identityProfile: { employeeId: "20197808", role: "teacher", status: "active" },
  }));

  await assert.rejects(api.getProfile("legacy-mock-token"), (error) => error.code === "SESSION_INVALID");
});
