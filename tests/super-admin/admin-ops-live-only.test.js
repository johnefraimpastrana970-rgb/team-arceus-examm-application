"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../../Central management/js/ops/admin-ops-api.js"),
  "utf8",
);

function createApi() {
  function ApiError(code, message) {
    this.code = code;
    this.message = message;
  }
  const app = { ApiError };
  vm.runInNewContext(source, { window: { ExamApp: app } });
  return app.adminOpsApi;
}

test("Central Management operations have no demo adapter and fail closed", async () => {
  const api = createApi();

  assert.equal(api.mode(), "none");
  assert.equal("isDemo" in api, false);
  await assert.rejects(api.listNotifications("session-token"), (error) => error.code === "NO_ADAPTER");
  assert.throws(() => api.registerAdapter({ mode: "demo" }), /must use live data/);
});
