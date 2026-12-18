"use strict";
// Teacher Portal: Examination Violation Monitoring (20270104).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function loadXlsx() {
  const window = { ExamApp: {} };
  vm.runInNewContext(read("js/shared/xlsx-writer.js"), { window, TextEncoder, Uint8Array, Blob: function () {}, document: {}, URL: {}, setTimeout });
  return window.ExamApp.xlsxWriter;
}

function loadLockdown() {
  const window = { ExamApp: { ApiError: function () {} }, screen: {} };
  const document = { documentElement: { requestFullscreen() {} }, fullscreenEnabled: true };
  vm.runInNewContext(read("js/classroom/exam-lockdown.js"), { window, document, navigator: {}, localStorage: {}, sessionStorage: {}, setTimeout, clearTimeout, setInterval, clearInterval });
  return window.ExamApp.examLockdown;
}

// Reads the entries of a stored (uncompressed) zip and checks every CRC.
function unzip(bytes, crc32) {
  const buf = Buffer.from(bytes), files = {};
  let at = 0;
  while (buf.readUInt32LE(at) === 0x04034b50) {
    const method = buf.readUInt16LE(at + 8), crc = buf.readUInt32LE(at + 14), size = buf.readUInt32LE(at + 18);
    const nameLen = buf.readUInt16LE(at + 26), extraLen = buf.readUInt16LE(at + 28);
    const name = buf.toString("utf8", at + 30, at + 30 + nameLen);
    const start = at + 30 + nameLen + extraLen, data = buf.subarray(start, start + size);
    assert.equal(method, 0, name + " is stored");
    assert.equal(crc32(new Uint8Array(data)) >>> 0, crc, name + " CRC");
    files[name] = data.toString("utf8");
    at = start + size;
  }
  assert.ok(buf.indexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) > at - 1, "end of central directory present");
  return files;
}

test("sidebar, route and page are wired", () => {
  assert.match(read("teacher access/js/components/teacher-shell.js"), /\{ key: "violations",\s+label: "Violation Monitoring" \}/);
  const cfg = read("teacher access/js/teacher-config.js");
  assert.match(cfg, /violations: "violations\.html"/);
  assert.match(cfg, /builtPages:[^\]]*"violations"/);
  assert.match(read("teacher access/js/components/teacher-ui.js"), /violations: function/);
  assert.ok(!fs.existsSync(path.join(ROOT, "Central management/violations.html")) && !fs.existsSync(path.join(ROOT, "teacher access/student access/violations.html")), "unique page name");
});

test("page loads its scripts in order and allows the realtime socket", () => {
  const html = read("teacher access/violations.html");
  const at = (s) => html.indexOf(s);
  const api = at('<script src="../js/services/portal-academic-api.js"'), rt = at('<script src="../js/services/realtime-channel.js"'),
    xl = at('<script src="../js/shared/xlsx-writer.js"'), page = at('<script src="js/pages/violations.js');
  assert.ok(api > 0 && rt > api && xl > api && page > rt && page > xl);
  assert.match(html, /connect-src 'self' https:\/\/pqmtkrteoelkwoodourq\.supabase\.co wss:\/\/pqmtkrteoelkwoodourq\.supabase\.co;/);
  assert.match(html, /script-src 'self';/);
  assert.match(html, /<title>[^<]*Violation/);
});

test("the four required columns keep their names and order", () => {
  const js = read("teacher access/js/pages/violations.js");
  assert.match(js, /T\.page\("violations"/);
  assert.match(js, /Examination Violation Monitoring/);
  assert.ok(js.includes('var COLUMNS = [["name", "Name"], ["studentId", "Student ID"], ["violationType", "Violation Type"], ["timestamp", "Timestamp"]];'));
  assert.match(js, /COLUMNS\.map\(function \(c\) \{ return c\[1\]; \}\)\.concat\(EXTRA\)/, "exports start with the required columns");
  assert.match(js, /aria-sort/);
  assert.match(js, /logViolationReport/);
});

test("the API exposes the violation calls", () => {
  const api = read("js/services/portal-academic-api.js");
  for (const [k, v] of [["teacherListViolationExams", "teacher_list_violation_exams"], ["teacherListExamViolations", "teacher_list_exam_violations"],
    ["teacherExamViolationSummary", "teacher_exam_violation_summary"], ["teacherStudentViolationHistory", "teacher_student_violation_history"],
    ["teacherReviewExamViolation", "teacher_review_exam_violation"], ["teacherLogViolationReport", "teacher_log_violation_report"],
    ["studentReportExamAccessDenied", "student_report_exam_access_denied"], ["studentListMyViolations", "student_list_my_violations"],
    ["studentLinkAppealViolations", "student_link_appeal_violations"]]) {
    assert.ok(api.includes(k + ': "' + v + '"'), k);
    assert.ok(read("supabase/migrations/20270104000000_exam_violations.sql").includes("public." + v + "("), v + " defined");
  }
});

test("xlsx files are valid zips with plain-text cells and a frozen header", () => {
  const X = loadXlsx();
  const bytes = X.workbook([{ name: "Violations", rows: [["Name", "Student ID", "Violation Type", "Timestamp"], ["=HYPERLINK(\"x\")", "24-1", "Copy attempt", "2026-12-18 10:00"], ["Ñoño & <b>", "24-2", "Switched tab", 3]] }]);
  assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
  const f = unzip(bytes, X.crc32);
  for (const n of ["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"]) assert.ok(f[n], n);
  const sheet = f["xl/worksheets/sheet1.xml"];
  assert.ok(!/<f>/.test(sheet), "no formulas");
  assert.match(sheet, /=HYPERLINK\(&quot;x&quot;\)|=HYPERLINK\("x"\)/);
  assert.match(sheet, /Ñoño &amp; &lt;b&gt;/);
  assert.match(sheet, /state="frozen"/);
  assert.match(sheet, /<autoFilter /);
  assert.equal(X.crc32(new TextEncoder().encode("123456789")) >>> 0, 0xcbf43926);
});

test("CSV neutralises formula-like values and keeps the column order", () => {
  const X = loadXlsx();
  const out = X.csv([["Name", "Student ID", "Violation Type", "Timestamp"], ["=1+1", "+63", "-x", "@sum"], ["a,b", "q\"t", "", "ok"]]);
  const lines = out.replace(/^﻿/, "").split(/\r?\n/);
  assert.equal(lines[0], "Name,Student ID,Violation Type,Timestamp");
  for (const v of ["'=1+1", "'+63", "'-x", "'@sum"]) assert.ok(lines[1].includes(v), v);
  assert.ok(lines[2].startsWith('"a,b","q""t"'));
});

test("blocked actions map to recorded types with a safe key label", () => {
  const L = loadLockdown();
  assert.equal(L.BLOCK_RECORD.menu, "right-click");
  assert.equal(L.BLOCK_RECORD.print, "shortcut");
  for (const k of ["copy", "cut", "paste", "drop"]) assert.equal(L.BLOCK_RECORD[k], k);
  assert.equal(L.keyLabel({ key: "t", ctrlKey: true }), "Ctrl+T");
  assert.equal(L.keyLabel({ key: "Tab", altKey: true }), "Alt+Tab");
  assert.equal(L.keyLabel({ key: "Control", ctrlKey: true }), "Ctrl");
  assert.match(L.keyLabel({ key: "<script>", ctrlKey: true }), /^[A-Za-z0-9+ ]{0,30}$/);
});

test("realtime channel uses the private socket and falls back politely", () => {
  const rt = read("js/services/realtime-channel.js");
  assert.match(rt, /ExamApp\.realtimeChannel = Object\.freeze\(\{ open: open, socketUrl: socketUrl \}\)/);
  assert.match(rt, /private: true/);
  assert.match(rt, /phx_join/);
  assert.match(rt, /heartbeat/);
  assert.match(rt, /unavailable/);
  const page = read("teacher access/js/pages/violations.js");
  assert.match(page, /realtimeChannel\.open/);
  assert.match(page, /20000|20 \* 1000/, "polling fallback");
});

test("the migration keeps records server-side and closed to browsers", () => {
  const sql = read("supabase/migrations/20270104000000_exam_violations.sql");
  assert.match(sql, /academic__violation_guard/);
  assert.match(sql, /auth\.uid\(\)/);
  assert.ok(!/grant[^;]*on table[^;]*academic_exam_violation_reviews[^;]*to (anon|authenticated)/i.test(sql), "no table grants");
  assert.ok(!/grant execute[^;]*to anon/i.test(sql), "nothing granted to anon");
  assert.match(sql, /to_regclass\('realtime\.messages'\)/);
});

test("students attach their own recorded events to their own open appeal", () => {
  const js = read("js/appeals-center.js");
  assert.match(js, /if \(a\.isSubmitter\) side\.appendChild\(eventsPanel\(a\)\)/);
  assert.match(js, /S\.appealViolations\(a\.reference\)/);
  assert.match(js, /S\.listMyViolations\(\)/);
  assert.match(js, /S\.linkAppealViolations\(a\.reference, ids\)/);
  assert.match(js, /if \(a\.canReply\) wrap\.appendChild\(button\("Attach recorded events"/, "only while the appeal is open");
  assert.match(js, />= 50/, "at most 50 at a time");
});

test("teachers and Super Admins see the events attached to an appeal", () => {
  assert.match(read("teacher access/js/components/teacher-appeal-ui.js"), /function events\(load, link\)/);
  assert.match(read("teacher access/js/pages/student-appeals.js"), /AU\.events\(function \(\) \{ return ExamApp\.portalAcademicApi\.teacher\.appealViolations\(a\.reference\); \}/);
  assert.match(read("Central management/js/pages/appeals.js"), /teacherOwn \? null : AU\.events\(function \(\) \{ return api\.getAppealViolations\(ctx\.token, a\.reference\); \}/);
});

test("the Super Admin report lives inside the Security Center", () => {
  const api = read("Central management/js/admin-api.js"), live = read("Central management/js/admin-live.js"), mock = read("Central management/js/admin-mock.js");
  for (const [m, rpc] of [["listViolations", "admin_list_violations"], ["getViolationSummary", "admin_violation_summary"],
    ["getStudentViolationHistory", "admin_student_violation_history"], ["reviewViolation", "admin_review_violation"],
    ["logViolationReport", "admin_log_violation_report"], ["getAppealViolations", "admin_appeal_violations"]]) {
    assert.ok(api.includes('"' + m + '"'), m + " in the contract");
    assert.ok(live.includes(m + ": function") && live.includes('rpc("' + rpc + '"'), m + " live");
    assert.ok(mock.includes('"' + m + '"'), m + " refused by the mock");
  }
  assert.match(live, /ExamApp\.adminLive = Object\.freeze\(\{\s+connection:/);
  const page = read("Central management/js/pages/violation-reports.js");
  assert.ok(page.includes('var COLUMNS = [["name", "Name"], ["studentId", "Student ID"], ["violationType", "Violation Type"], ["timestamp", "Timestamp"]];'));
  assert.match(page, /topic: "violations:admin"/);
  assert.match(page, /eventId: ev\.id/);
  assert.match(page, /removeEventListener\("visibilitychange"/, "listeners removed when the view closes");
  assert.ok(!page.includes("T.loadRegion("), "admin pages use the admin loadRegion");
  const ops = read("Central management/js/pages/operations.js");
  assert.match(ops, /\["violations", "Violation reports"\]/);
  assert.match(ops, /ExamApp\.adminViolationReports\.mount\(ctx, box\)/);
  const html = read("Central management/security-center.html");
  const at = (s) => html.indexOf(s);
  assert.ok(at('<script src="js/admin-live.js"') < at('<script src="../js/services/realtime-channel.js"'));
  assert.ok(at('<script src="js/pages/violation-reports.js') < at('<script src="js/pages/operations.js'));
  assert.ok(at('<script src="../js/shared/xlsx-writer.js"') > 0);
  assert.match(html, /wss:\/\/pqmtkrteoelkwoodourq\.supabase\.co;/);
  assert.ok(!fs.existsSync(path.join(ROOT, "Central management/violations.html")), "no new module page");
});