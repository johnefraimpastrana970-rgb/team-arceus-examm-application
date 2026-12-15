"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../../js/services/portal-identity-auth.js"),
  "utf8",
);

function harness(fetchImpl, config, location) {
  function ApiError(code, message, details) {
    this.name = "ApiError";
    this.code = code;
    this.message = message;
    this.details = details || {};
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  const window = { ExamApp: { ApiError, supabaseConfig: config }, location };
  const quietConsole = { error() {} };
  vm.runInNewContext(source, { window, fetch: fetchImpl, Promise, Object, Number, JSON, console: quietConsole });
  return {
    teacher: window.ExamApp.teacherIdentityAuth,
    student: window.ExamApp.studentIdentityAuth,
    shared: window.ExamApp.portalIdentityAuth,
    ApiError,
  };
}

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(JSON.stringify(body)),
  };
}

const challenge = {
  challengeId: "remote-challenge-id",
  purpose: "portal-sign-in",
  maskedDestination: "your registered institutional email",
  length: 8,
  expiresAt: Date.now() + 300000,
  resendAvailableAt: Date.now() + 60000,
  attemptsLeft: 5,
  resendsLeft: 3,
};

test("start and resend use the teacher identifier-auth endpoint and preserve challenge data", async () => {
  const calls = [];
  const { teacher } = harness((url, options) => {
    calls.push({ url, options });
    return Promise.resolve(response(202, { challenge }));
  }, { url: "https://project.supabase.co/", anonKey: "public-key" });

  const started = await teacher.start("20197808");
  const resent = await teacher.resend("remote-challenge-id");

  assert.equal(calls[0].url, "https://project.supabase.co/functions/v1/identifier-auth");
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.headers.apikey, "public-key");
  assert.equal(calls[0].options.headers.Authorization, "Bearer public-key");
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    action: "start",
    portal: "teacher",
    identifier: "20197808",
  });
  assert.equal(started.challengeId, "remote-challenge-id");
  assert.equal(calls[1].options.body, JSON.stringify({
    action: "resend",
    portal: "teacher",
    challengeId: "remote-challenge-id",
  }));
  assert.equal(resent.resendsLeft, 3);
});

test("verify requires a teacher identity and a Supabase session", async () => {
  const calls = [];
  const verified = {
    portal: "teacher",
    externalId: "20197808",
    authUserId: "auth-user-id",
    displayName: "Teacher",
    maskedEmail: "t•••••@example.edu",
    attributes: { title: "Instructor", department: "Engineering" },
    session: { access_token: "verified-session-token", refresh_token: "refresh-token", expires_in: 3600 },
  };
  const { teacher } = harness((url, options) => {
    calls.push(JSON.parse(options.body));
    return Promise.resolve(response(200, verified));
  }, { url: "https://project.supabase.co", anonKey: "public-key" });

  const result = await teacher.verify("remote-challenge-id", "12345678");
  assert.equal(result.externalId, "20197808");
  assert.equal(result.authUserId, "auth-user-id");
  assert.equal(result.session.refresh_token, "refresh-token");
  assert.deepEqual(result.attributes, { title: "Instructor", department: "Engineering" });
  assert.deepEqual(calls[0], {
    action: "verify",
    portal: "teacher",
    challengeId: "remote-challenge-id",
    code: "12345678",
  });
});

test("verify remains compatible with the earlier Edge Function response without enabling photo uploads", async () => {
  const { teacher } = harness(
    () => Promise.resolve(response(200, {
      portal: "teacher",
      externalId: "20197808",
      displayName: "Teacher",
      maskedEmail: "t•••••@example.edu",
      session: {
        access_token: "verified-session-token",
        refresh_token: "refresh-token",
        expires_in: 3600,
      },
    })),
    { url: "https://project.supabase.co", anonKey: "public-key" },
  );

  const result = await teacher.verify("remote-challenge-id", "12345678");

  assert.equal(result.authUserId, "");
  assert.equal(Object.keys(result.attributes).length, 0);
  assert.equal(result.session.access_token, "verified-session-token");
});

test("invalid remote OTP responses are mapped to the verifier's error state", async () => {
  const { teacher } = harness(
    () => Promise.resolve(response(400, { error: "The ID or code is invalid. Check it and try again." })),
    { url: "https://project.supabase.co", anonKey: "public-key" },
  );

  await assert.rejects(teacher.verify("remote-challenge-id", "00000000"), (error) => {
    assert.equal(error.code, "SIGNIN_FAILED");
    return true;
  });
});

test("start rejects a challenge whose OTP length does not match the live email contract", async () => {
  const { teacher } = harness(
    () => Promise.resolve(response(202, { challenge: Object.assign({}, challenge, { length: 6 }) })),
    { url: "https://project.supabase.co", anonKey: "public-key" },
  );

  await assert.rejects(teacher.start("20197808"), (error) => {
    assert.equal(error.code, "BAD_RESPONSE");
    return true;
  });
});

test("email delivery failures remain visible as service errors", async () => {
  const { teacher } = harness(
    () => Promise.resolve(response(503, { error: "Sign-in could not be started. Please try again later." })),
    { url: "https://project.supabase.co", anonKey: "public-key" },
  );

  await assert.rejects(teacher.start("20197808"), (error) => {
    assert.equal(error.code, "SERVICE_UNAVAILABLE");
    assert.match(error.message, /try again later/i);
    return true;
  });
});

test("network and configuration failures are explicit", async () => {
  const networkAuth = harness(
    () => Promise.reject(new TypeError("Failed to fetch")),
    { url: "https://project.supabase.co", anonKey: "public-key" },
  ).teacher;
  const unconfiguredAuth = harness(() => Promise.resolve(response(202, { challenge })), null).teacher;

  await assert.rejects(networkAuth.start("20197808"), (error) => {
    assert.equal(error.code, "NETWORK");
    assert.match(error.message, /connection/i);
    return true;
  });
  await assert.rejects(unconfiguredAuth.start("20197808"), (error) => {
    assert.equal(error.code, "CONFIGURATION");
    return true;
  });
});

test("a site address the sign-in function refuses is reported as such, not as a network problem", async () => {
  const requests = [];
  const blocked = harness((url, options) => {
    requests.push(options);
    // CORS refusal: the real request fails, an opaque no-cors probe succeeds.
    return options && options.mode === "no-cors"
      ? Promise.resolve({ ok: false, status: 0, type: "opaque" })
      : Promise.reject(new TypeError("Failed to fetch"));
  }, { url: "https://project.supabase.co", anonKey: "public-key" },
  { protocol: "http:", origin: "http://127.0.0.1:5500" }).student;

  await assert.rejects(blocked.start("2024-00001"), (error) => {
    assert.equal(error.code, "ORIGIN_NOT_ALLOWED");
    assert.match(error.message, /127\.0\.0\.1:5500/);
    return true;
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].body, undefined, "the probe never resends the sign-in request");

  const fromFile = harness(() => Promise.reject(new TypeError("Failed to fetch")),
    { url: "https://project.supabase.co", anonKey: "public-key" },
    { protocol: "file:", origin: "null" }).student;
  await assert.rejects(fromFile.start("2024-00001"), (error) => {
    assert.equal(error.code, "ORIGIN_NOT_ALLOWED");
    assert.match(error.message, /opened as a file/);
    return true;
  });
});
