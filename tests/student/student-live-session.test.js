"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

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
  const app = { studentIdentityAuth: identityAuth };
  const window = { ExamApp: app, sessionStorage, location: { replace() {} } };
  const context = { window, sessionStorage, crypto: webcrypto, Uint8Array };

  [
    "js/config.js",
    "js/validation.js",
    "js/services/api.js",
    "js/services/student-live-auth.js",
    "js/auth.js",
  ].forEach((file) => {
    vm.runInNewContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
  });
  return { app, api: app.api, auth: app.auth, sessionStorage };
}

test("student sign-in authenticates through Supabase without creating browser mock data", async () => {
  const requested = [];
  const { app, api, auth, sessionStorage } = createHarness({
    start: async (id) => {
      requested.push({ action: "start", id });
      return {
        challengeId: "student-challenge",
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
        portal: "student",
        externalId: "20261234",
        authUserId: "auth-user-id",
        displayName: "Example Student",
        maskedEmail: "s•••••@example.edu",
        attributes: { program: "Computer Engineering", yearLevel: 2, section: "ECE - 2A" },
        session: {
          access_token: "supabase-access-token",
          refresh_token: "supabase-refresh-token",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        },
      };
    },
    resend: async () => { throw new Error("Not expected"); },
  });

  const login = await api.startLogin("20261234");
  assert.equal(app.config.mode, "live");
  assert.equal(api.isMock(), false);
  const challenge = await api.sendLoginOtp(login.loginId, "primary");
  const verified = await api.verifyOtp(challenge.challengeId, "12345678");
  const session = await api.completeLogin(verified.login.loginId);
  auth.startSession(session);
  const profile = await api.getProfile(session.token);

  assert.deepEqual(requested, [
    { action: "start", id: "20261234" },
    { action: "verify", challengeId: "student-challenge", code: "12345678" },
  ]);
  assert.equal(profile.fullName, "Example Student");
  assert.equal(profile.program, "Computer Engineering");
  assert.equal(session.token, session.identitySession.access_token);
  assert.equal(sessionStorage.values.size, 1);
  assert.equal(sessionStorage.getItem(app.config.sessionKey).includes("supabase-refresh-token"), true);
});

test("invalid student IDs are rejected before a Supabase code request starts", async () => {
  let requests = 0;
  const { api } = createHarness({ start: async () => { requests += 1; } });

  await assert.rejects(api.startLogin("not valid"), (error) => error.code === "INVALID_STUDENT_ID");
  assert.equal(requests, 0);
});

test("a legacy non-Supabase student session is rejected", async () => {
  const { app, api, sessionStorage } = createHarness({});
  sessionStorage.setItem(app.config.sessionKey, JSON.stringify({
    studentId: "20261234",
    token: "legacy-mock-token",
    identitySession: { access_token: "supabase-access-token" },
    identityProfile: { studentId: "20261234" },
  }));

  await assert.rejects(api.getProfile("legacy-mock-token"), (error) => error.code === "SESSION_INVALID");
});
