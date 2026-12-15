"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "../..");
const source = fs.readFileSync(path.join(root, "js/services/portal-academic-api.js"), "utf8");

function ApiError(code, message, details) {
  Error.call(this, message);
  this.name = "ApiError";
  this.code = code;
  this.message = message;
  this.details = details || {};
}
ApiError.prototype = Object.create(Error.prototype);
ApiError.prototype.constructor = ApiError;

function createHarness(options = {}) {
  const requests = [];
  const signedOut = [];
  const session = options.session === null ? null : {
    identityUserId: "auth-user-id",
    identitySession: {
      access_token: "access-token",
      refresh_token: "refresh-token",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    },
  };
  const auth = {
    getSession: () => session,
    isAuthError: (error) => ["SESSION_INVALID", "STUDENT_SESSION_INVALID", "TEACHER_SESSION_INVALID"].includes(error.code),
    signOut: (error) => signedOut.push(error.code),
    updateIdentitySession: (value) => {
      session.identitySession = value;
      return session;
    },
  };
  const app = {
    ApiError,
    auth,
    teacherAuth: auth,
    supabaseConfig: { url: "https://example.supabase.co", anonKey: "public-key" },
    portalIdentityAuth: {
      refreshSession: async (refreshToken) => {
        assert.equal(refreshToken, "refresh-token");
        return {
          access_token: "refreshed-access-token",
          refresh_token: "refresh-token",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        };
      },
    },
  };
  const fetch = async (url, init) => {
    requests.push({ url, init });
    if (options.response) return options.response(url, init);
    return { ok: true, status: 200, text: async () => "[]" };
  };
  vm.runInNewContext(source, {
    window: { ExamApp: app },
    fetch,
    Date,
    Promise,
    setTimeout,
    clearTimeout,
  }, { filename: "portal-academic-api.js" });
  return { api: app.portalAcademicApi, requests, session, signedOut };
}

test("student class list uses the authenticated RPC and returns a live, non-demo summary", async () => {
  const { api, requests } = createHarness({
    response: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify([{
        classId: "class-uuid",
        subjectCode: "ENG101",
        subjectName: "Engineering Mathematics",
        program: "BSCpE",
        yearLevel: 2,
        section: "2A",
        academicYear: "2026-2027",
        semester: "first",
        teacherName: "Example Teacher",
        joinedAt: "2026-12-01T10:00:00Z",
      }]),
    }),
  });

  const classes = await api.student.listClasses();
  assert.equal(requests[0].url, "https://example.supabase.co/rest/v1/rpc/student_list_academic_classes");
  assert.equal(requests[0].init.headers.Authorization, "Bearer access-token");
  assert.deepEqual(JSON.parse(requests[0].init.body), {});
  assert.equal(classes[0].id, "class-uuid");
  assert.equal(classes[0].title, "Engineering Mathematics");
  assert.equal(classes[0].instructorName, "Example Teacher");
  assert.equal(classes[0].demo, false);
  assert.equal(classes[0].academicOnly, true);
  assert.match(classes[0].description, /2026-2027/);
});

test("student code lookup and joining call their own server-validated RPCs", async () => {
  const { api, requests } = createHarness({
    response: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        classId: "class-uuid",
        subjectCode: "ENG101",
        subjectName: "Engineering Mathematics",
        program: "BSCpE",
        yearLevel: 2,
        section: "2A",
        academicYear: "2026-2027",
        semester: "first",
        teacherName: "Example Teacher",
      }),
    }),
  });

  const preview = await api.student.findClassByCode("ABCD23456789");
  assert.equal(preview.memberCount, "Not available");
  assert.equal(preview.academicOnly, true);
  await api.student.joinClass("ABCD23456789");
  assert.match(requests[0].url, /student_find_academic_class_by_code$/);
  assert.deepEqual(JSON.parse(requests[0].init.body), { p_code: "ABCD23456789" });
  assert.match(requests[1].url, /student_join_academic_class$/);
  assert.deepEqual(JSON.parse(requests[1].init.body), { p_code: "ABCD23456789" });
});

test("teacher class-code actions call authenticated audited RPCs", async () => {
  const { api, requests } = createHarness({
    response: async (url) => {
      if (url.endsWith("teacher_revoke_academic_class_code")) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ revoked: true }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify("ABCD23456789") };
    },
  });

  assert.equal(await api.teacher.revealClassCode("class-uuid"), "ABCD23456789");
  assert.equal(await api.teacher.rotateClassCode("class-uuid"), "ABCD23456789");
  assert.equal((await api.teacher.revokeClassCode("class-uuid")).revoked, true);
  assert.match(requests[0].url, /teacher_reveal_academic_class_code$/);
  assert.deepEqual(JSON.parse(requests[0].init.body), { p_class_id: "class-uuid" });
  assert.match(requests[1].url, /teacher_rotate_academic_class_code$/);
  assert.deepEqual(JSON.parse(requests[1].init.body), { p_class_id: "class-uuid", p_expires_at: null });
  assert.match(requests[2].url, /teacher_revoke_academic_class_code$/);
});

test("expired sessions refresh before an academic RPC", async () => {
  const { api, requests, session } = createHarness({
    response: async () => ({ ok: true, status: 200, text: async () => "[]" }),
  });
  session.identitySession.expires_at = Math.floor(Date.now() / 1000) + 30;

  await api.teacher.listClasses();

  assert.equal(session.identitySession.access_token, "refreshed-access-token");
  assert.equal(requests[0].init.headers.Authorization, "Bearer refreshed-access-token");
});

test("academic RPCs use the verified JWT even when older sign-in responses omit the Auth user ID", async () => {
  const { api, requests, session } = createHarness({
    response: async () => ({ ok: true, status: 200, text: async () => "[]" }),
  });
  delete session.identityUserId;

  await api.student.listClasses();

  assert.equal(requests[0].init.headers.Authorization, "Bearer access-token");
});

test("database authorization errors remain explicit and are not replaced with demo data", async () => {
  const { api } = createHarness({
    response: async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ code: "P0001", message: "[NOT_ELIGIBLE] Academic record does not match." }),
    }),
  });

  await assert.rejects(api.student.findClassByCode("ABCD23456789"), (error) =>
    error.code === "NOT_ELIGIBLE" && /Academic record/.test(error.message));
});

test("inactive portal identities trigger sign-out instead of leaving a stale session active", async () => {
  const { api, signedOut } = createHarness({
    response: async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ code: "P0001", message: "[STUDENT_SESSION_INVALID] Student is no longer enrolled." }),
    }),
  });

  await assert.rejects(api.student.listClasses(), (error) => error.code === "STUDENT_SESSION_INVALID");
  assert.deepEqual(signedOut, ["STUDENT_SESSION_INVALID"]);
});

test("demo sessions cannot make live academic RPCs", async () => {
  const { api, requests } = createHarness({ session: null });

  await assert.rejects(api.student.listClasses(), (error) => error.code === "CLOUD_SESSION_REQUIRED");
  assert.equal(requests.length, 0);
});

test("missing class provisioning functions produce a deployment error", async () => {
  const { api } = createHarness({
    response: async () => ({
      ok: false,
      status: 404,
      text: async () => JSON.stringify({ code: "PGRST202", message: "Function not found." }),
    }),
  });

  await assert.rejects(api.teacher.listClasses(), (error) =>
    error.code === "BACKEND_NOT_READY" && /migration/.test(error.message));
});
