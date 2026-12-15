"use strict";
// Teacher Portal: Live Monitoring of the teacher's own examinations (20261228).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("sidebar, route and page are wired", () => {
  assert.match(read("teacher access/js/components/teacher-shell.js"), /\{ key: "monitoring",\s+label: "Live Monitoring" \}/);
  const cfg = read("teacher access/js/teacher-config.js");
  assert.match(cfg, /monitoring: "exam-monitor\.html"/);
  assert.match(cfg, /"exams", "monitoring", "examPosts"/);
  const html = read("teacher access/exam-monitor.html");
  const apiAt = html.indexOf('<script src="../js/services/portal-academic-api.js"'), pageAt = html.indexOf('<script src="js/pages/monitoring.js');
  assert.ok(apiAt > 0 && pageAt > apiAt);
  assert.ok(!fs.existsSync(path.join(ROOT, "Central management/exam-monitor.html")) && !fs.existsSync(path.join(ROOT, "teacher access/student access/exam-monitor.html")), "unique page name");
  assert.match(read("teacher access/js/pages/monitoring.js"), /T\.page\("monitoring"/);
  assert.match(read("teacher access/js/pages/exams.js"), /"Monitor live"/);
  assert.match(read("js/services/portal-academic-api.js"), /teacherLiveMonitoring: "teacher_live_monitoring"/);
});

test("migration: own examinations only, nothing for anon", () => {
  const sql = read("supabase/migrations/20261228000000_teacher_live_monitoring.sql");
  assert.match(sql, /v_teacher text := public\.academic__teacher_id\(\)/);
  assert.equal((sql.match(/teacher_id = v_teacher/g) || []).length, 3, "exams, attempts and warnings are all limited to the teacher");
  assert.match(sql, /grant execute on function public\.teacher_live_monitoring\(\) to authenticated, service_role/);
  assert.doesNotMatch(sql, /to anon/);
  assert.doesNotMatch(sql, /'answer'/);
});
