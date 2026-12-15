"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../../js/services/portal-profile-photo.js"),
  "utf8",
);

function harness({ fetchImpl, session, refreshSession }) {
  function ApiError(code, message, details) {
    this.name = "ApiError";
    this.code = code;
    this.message = message;
    this.details = details || {};
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  const auth = {
    getSession: () => session.value,
    updateIdentitySession: (value) => {
      session.value.identitySession = value;
      return session.value;
    },
  };
  const app = {
    ApiError,
    supabaseConfig: { url: "https://project.supabase.co", anonKey: "public-key" },
    auth,
    teacherAuth: auth,
    portalIdentityAuth: { refreshSession },
  };
  vm.runInNewContext(source, {
    window: { ExamApp: app },
    fetch: fetchImpl,
    Date,
    Promise,
    JSON,
    Number,
    Math,
    createImageBitmap: undefined,
    document: {},
  });
  return { photo: app.portalProfilePhoto, ApiError };
}

test("private photo load requests the signed-in user's authenticated object", async () => {
  const calls = [];
  const session = {
    value: {
      identityUserId: "auth-user-id",
      identitySession: { access_token: "current-access-token", refresh_token: "refresh-token", expires_at: 1893456000 },
    },
  };
  const { photo } = harness({
    session,
    refreshSession: async () => { throw new Error("Not expected"); },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200, blob: async () => ({ type: "image/jpeg" }) };
    },
  });

  const blob = await photo.load("student");

  assert.equal(blob.type, "image/jpeg");
  assert.match(calls[0].url, /\/storage\/v1\/object\/authenticated\/portal-profile-photos\/auth-user-id\/avatar\.jpg/);
  assert.equal(calls[0].options.headers.Authorization, "Bearer current-access-token");
  assert.equal(calls[0].options.headers.apikey, "public-key");
});

test("expired identity sessions are refreshed before accessing the private photo", async () => {
  const calls = [];
  const session = {
    value: {
      identityUserId: "auth-user-id",
      identitySession: { access_token: "expired-token", refresh_token: "refresh-token", expires_at: 1 },
    },
  };
  const { photo } = harness({
    session,
    refreshSession: async (refreshToken) => {
      assert.equal(refreshToken, "refresh-token");
      return { access_token: "refreshed-token", refresh_token: "next-refresh", expires_at: 1893456000 };
    },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200, blob: async () => ({ type: "image/jpeg" }) };
    },
  });

  await photo.load("teacher");

  assert.equal(calls[0].options.headers.Authorization, "Bearer refreshed-token");
  assert.equal(session.value.identitySession.refresh_token, "next-refresh");
});

test("demo sessions cannot access cloud profile photos", async () => {
  let requests = 0;
  const { photo } = harness({
    session: { value: { token: "mock-token" } },
    refreshSession: async () => ({}),
    fetchImpl: async () => { requests += 1; },
  });

  await assert.rejects(photo.load("student"), (error) => error.code === "CLOUD_SESSION_REQUIRED");
  assert.equal(requests, 0);
});
