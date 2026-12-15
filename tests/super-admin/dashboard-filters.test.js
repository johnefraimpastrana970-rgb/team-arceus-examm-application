"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../../Central management/js/pages/dashboard.js"),
  "utf8",
);

function dashboardFilters() {
  const app = {
    teacherUI: { h: () => {} },
    adminShell: { page: () => {} },
    adminConfig: { routes: {} },
  };
  vm.runInNewContext(source, { window: { ExamApp: app } });
  return app.adminDashboardFilters;
}

test("program filter returns all programs by default and matches a selected program exactly", () => {
  const filters = dashboardFilters();
  const programs = [
    { program: "BS Civil Engineering", count: 12 },
    { program: "BS Computer Engineering", count: 9 },
  ];

  assert.equal(filters.programs(programs, "").length, 2);
  assert.equal(filters.programs(programs, "BS Civil Engineering")[0].count, 12);
  assert.equal(filters.programs(programs, "Civil").length, 0);
});

test("activity filter includes the selected local date boundaries and rejects invalid ranges", () => {
  const filters = dashboardFilters();
  const atStart = new Date(2026, 11, 12, 0, 0, 0).toISOString();
  const atEnd = new Date(2026, 11, 12, 23, 59, 59, 999).toISOString();
  const outside = new Date(2026, 11, 13, 0, 0, 0).toISOString();
  const items = [
    { id: "start", at: atStart },
    { id: "end", at: atEnd },
    { id: "outside", at: outside },
    { id: "invalid", at: "not-a-date" },
  ];

  assert.equal(filters.activity(items, "2026-12-12", "2026-12-12").map((item) => item.id).join(","), "start,end");
  assert.equal(filters.activity(items, "2026-12-13", "2026-12-12").length, 0);
});
