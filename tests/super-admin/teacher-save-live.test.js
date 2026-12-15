"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function liveAdapter(payload) {
  let adapter;
  let request;
  const context = {
    window: {
      ExamApp: {
        supabaseConfig: { url: "https://example.supabase.co", anonKey: "test-anon-key" },
        adminAuth: { getSession: () => null },
        adminCsv: {},
        ApiError: class ApiError extends Error {
          constructor(code, message, details) {
            super(message);
            this.code = code;
            this.details = details;
          }
        },
        adminApi: {
          registerAdapter(mode, registered) {
            assert.equal(mode, "live");
            adapter = registered;
          },
        },
      },
    },
    fetch: (url, options) => {
      request = { url, options };
      return Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify(payload)),
      });
    },
  };
  const source = fs.readFileSync(path.join(__dirname, "../../Central management/js/admin-live.js"), "utf8");
  vm.runInNewContext(source, context);
  return { adapter, getRequest: () => request };
}

test("saving a teacher uses the authenticated database RPC and requires its saved row", async () => {
  const teacher = { employeeId: "T-2026-0010", fullName: "Ada Example" };
  const live = liveAdapter({ teacher, warnings: [] });
  const result = await live.adapter.saveTeacher("admin-token", { employeeId: " t-2026-0010 " });
  const request = live.getRequest();

  assert.deepEqual(JSON.parse(JSON.stringify(result.teacher)), teacher);
  assert.match(request.url, /\/rest\/v1\/rpc\/admin_save_teacher$/);
  assert.equal(request.options.headers.Authorization, "Bearer admin-token");
  assert.equal(JSON.parse(request.options.body).p.employeeId, " t-2026-0010 ");
});

test("saving a teacher does not report success without a matching database row", async () => {
  const live = liveAdapter({ teacher: { employeeId: "T-2026-0099" }, warnings: [] });

  await assert.rejects(
    live.adapter.saveTeacher("admin-token", { employeeId: "T-2026-0010" }),
    (err) => err.code === "SAVE_NOT_CONFIRMED"
  );
});
