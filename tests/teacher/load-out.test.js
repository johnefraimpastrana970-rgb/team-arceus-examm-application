"use strict";
// Load out (teaching load) file reading: days, times and column mapping.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");

function load() {
  const window = { ExamApp: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "teacher access/js/components/load-out-ui.js"), "utf8"), { window });
  return window.ExamApp.teacherLoadOut;
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test("days in the usual load out spellings", () => {
  const L = load();
  const cases = {
    "MWF": [1, 3, 5], "TTh": [2, 4], "TTH": [2, 4], "MW": [1, 3], "Sat": [6], "SAT": [6], "S": [6],
    "M/W/F": [1, 3, 5], "Mon, Wed": [1, 3], "Tuesday & Thursday": [2, 4], "T-Th": [2, 4], "MTWThF": [1, 2, 3, 4, 5],
    "TR": [2, 4], "Su": [0], "Thu": [4], "F": [5], "": [], "W,M": [1, 3],
  };
  for (const [text, want] of Object.entries(cases)) assert.deepEqual(plain(L.parseDays(text)), want, text);
  assert.equal(L.parseDays("XYZ"), null);
  assert.equal(L.parseDays("Monday9"), null);
});

test("times and ranges, with and without AM/PM", () => {
  const L = load();
  assert.equal(L.parseTime("7:30 AM"), "07:30");
  assert.equal(L.parseTime("7:30am"), "07:30");
  assert.equal(L.parseTime("1:00 PM"), "13:00");
  assert.equal(L.parseTime("12:00 PM"), "12:00");
  assert.equal(L.parseTime("12:30 AM"), "00:30");
  assert.equal(L.parseTime("12 NN"), "12:00");
  assert.equal(L.parseTime("13:00"), "13:00");
  assert.equal(L.parseTime("1:30"), "13:30");            // 1–6 without AM/PM = afternoon
  assert.equal(L.parseTime("0730"), "07:30");
  assert.equal(L.parseTime("25:00"), null);
  assert.equal(L.parseTime("13:00 PM"), null);
  assert.deepEqual(plain(L.parseTimeRange("7:30-9:00 AM")), { start: "07:30", end: "09:00" });
  assert.deepEqual(plain(L.parseTimeRange("7:30 AM - 9:00 AM")), { start: "07:30", end: "09:00" });
  assert.deepEqual(plain(L.parseTimeRange("11:00-1:00 PM")), { start: "11:00", end: "13:00" });
  assert.deepEqual(plain(L.parseTimeRange("1:00-2:30 PM")), { start: "13:00", end: "14:30" });
  assert.deepEqual(plain(L.parseTimeRange("1-2:30")), { start: "13:00", end: "14:30" });
  assert.deepEqual(plain(L.parseTimeRange("7:30 to 10:30")), { start: "07:30", end: "10:30" });
  assert.deepEqual(plain(L.parseTimeRange("10:00 AM – 1:00 PM")), { start: "10:00", end: "13:00" });
  assert.equal(L.parseTimeRange("7:30"), null);
  assert.equal(L.parseTimeRange("morning"), null);
});

test("sheet mapping: title rows above the header, defaults, combined schedule, year from section", () => {
  const L = load();
  const rows = [
    { line: 1, cells: ["ICCT Colleges — Faculty Load", "", "", "", ""] },
    { line: 2, cells: ["Subject Code", "Descriptive Title", "Section", "Schedule", "Room"] },
    { line: 3, cells: ["CE 301", "Structural Theory", "BSCE - 3A", "MWF 7:30-9:00 AM", "Rm 402"] },
    { line: 4, cells: ["CE 302", "Hydraulics", "BSCE-2B", "TTh 1:00-2:30 PM", "Online"] },
    { line: 5, cells: ["CE 303", "Surveying", "BSCE - 3A", "", ""] },
    { line: 6, cells: ["CE 304", "Geotech", "BSCE - 4A", "XYZ 7-8", ""] },
    { line: 7, cells: ["", "", "", "", ""] },
  ];
  const m = L.mapSheet(rows, { academicYear: "2026-2027", semester: "1st", program: "BS Civil Engineering" });
  assert.equal(m.error, undefined);
  assert.equal(m.rows.length, 4);
  assert.deepEqual(plain(m.rows[0]), { line: 3, subjectCode: "CE 301", subjectName: "Structural Theory", program: "BS Civil Engineering",
    yearLevel: "3", section: "BSCE - 3A", academicYear: "2026-2027", semester: "1st",
    days: [1, 3, 5], start: "07:30", end: "09:00", mode: "room", location: "Rm 402" });
  assert.equal(m.rows[1].yearLevel, "2");
  assert.equal(m.rows[1].mode, "online");
  assert.deepEqual(plain(m.rows[1].days), [2, 4]);
  assert.equal(m.rows[1].start, "13:00");
  assert.equal(m.rows[2].days, undefined);                     // class only, no meeting
  // Unreadable days are sent as invalid so the DATABASE rejects the row (never a silent class without its meeting).
  assert.deepEqual(plain(m.rows[3].days), ["?"]);
  assert.match(m.hints[6][0], /days/);
});

test("sheet mapping: separate start/end columns and a missing header", () => {
  const L = load();
  const ok = L.mapSheet([
    { line: 1, cells: ["code", "subject name", "program", "year", "section", "AY", "sem", "days", "start time", "end time", "room"] },
    { line: 2, cells: ["ME101", "Statics", "BSME", "1", "1A", "2026-2027", "2nd", "TTh", "11:00", "1:00 PM", "R1"] },
  ]);
  assert.equal(ok.rows[0].start, "11:00");
  assert.equal(ok.rows[0].end, "13:00");
  assert.equal(ok.rows[0].semester, "2nd");
  assert.match(L.mapSheet([{ line: 1, cells: ["name", "grade"] }]).error, /header row/);
});

// A real ICCT load out: merged "SCHEDULE" header (days | unnamed time column), NN for noon, ZOOM rooms, Units column.
const ICCT_LOAD = [
  ["SUBJECT CODE", "SCHEDULE", "", "SUBJECT NAME", "UNITS", "ROOM", "SECTION"],
  ["OLCOEPRO12", "MTH", "10:30 AM - 12:00 NN", "Introduction to HDL", "3", "ZOOM", "LFCA322N159/N160"],
  ["OLHCI1", "MTH", "12:00 NN - 1:30 PM", "Human Computer Interaction 1 (3/1)", "4", "B2.54", "LFCA222M023/M024"],
  ["OLCC01", "MTH", "3:00 PM - 4:30 PM", "Introduction to Computing", "3", "ZOOM", "OLAU122A001/A002"],
  ["OLPROFTV014", "MTH", "4:30 PM - 6:00 PM", "Teaching the Common Competencies in Home Economics", "3", "ZOOM", "LFCA322E083/E084"],
  ["OLCOEPRO12", "MTH", "6:00 PM - 7:30 PM", "Introduction to HDL", "3", "ZOOM", "LFCA322E185/E186"],
  ["OLPROFTV014", "MTH", "7:30 PM - 9:00 PM", "Teaching the Common Competencies in Home Economics", "3", "ZOOM", "LFCA322E083/E084"],
  ["OLIT01", "MTH", "9:00 PM - 10:30 PM", "Living in the IT Era-Social Media App (3/1)", "4", "B2.56", "LFCA122E109/E110"],
  ["OLIT01", "TF", "7:30 AM - 9:00 AM", "Living in the IT Era-Social Media App (3/1)", "4", "B4.42", "LFCA122M145/M146"],
  ["OLHCI1", "TF", "7:30 AM - 9:00 AM", "Human Computer Interaction 1 (3/1)", "4", "ZOOM", "OLAU222M001/M002 SC"],
  ["OLIT01", "TF", "9:00 AM - 10:30 AM", "Living in the IT Era-Social Media App (3/1)", "4", "B4.41", "LFCA122N155/N156"],
  ["OLCOEPRO12", "TF", "10:30 AM - 12:00 NN", "Introduction to HDL", "3", "ZOOM", "LFCA322N159/N160"],
  ["OLIT01", "TF", "10:30 AM - 12:00 NN", "Living in the IT Era-Social Media App (3/1)", "4", "B4.42", "LFCA122M145/M146"],
  ["OLHCI1", "TF", "12:00 NN - 1:30 PM", "Human Computer Interaction 1 (3/1)", "4", "ZOOM", "OLAU222M001/M002 SC"],
  ["OLCC04", "TF", "1:30 PM - 3:00 PM", "Data Structure and Algorithms (3/1)", "4", "ZOOM", "OLSA222A003/A004 SC"],
  ["OLCC04", "TF", "3:00 PM - 4:30 PM", "Data Structure and Algorithms (3/1)", "4", "ZOOM", "OLCO222A005/A006 SC"],
  ["OLHCI1", "TF", "7:30 PM - 9:00 PM", "Human Computer Interaction 1 (3/1)", "4", "ZOOM", "OLCA222E017/E018"],
  ["OLHCI1", "TF", "9:00 PM - 10:30 PM", "Human Computer Interaction 1 (3/1)", "4", "B2.31", "LFCA222E013/E014"],
  ["OLIT01", "WS", "7:30 AM - 9:00 AM", "Living in the IT Era-Social Media App (3/1)", "4", "B2.47", "LFCA122M077/M078"],
  ["OLIT01", "WS", "9:00 AM - 10:30 AM", "Living in the IT Era-Social Media App (3/1)", "4", "B2.32", "LFCA122M017/M018"],
  ["OLIT01", "WS", "10:30 AM - 12:00 NN", "Living in the IT Era-Social Media App (3/1)", "4", "ZOOM", "OLCA122N019/N020"],
  ["OLIT01", "WS", "1:30 PM - 3:00 PM", "Living in the IT Era-Social Media App (3/1)", "4", "B2.41", "LFCA122N071/N072"],
  ["OLIT01", "WS", "3:00 PM - 4:30 PM", "Living in the IT Era-Social Media App (3/1)", "4", "ZOOM", "OLCA122N079/N080"],
  ["OLIT01", "WS", "4:30 PM - 6:00 PM", "Living in the IT Era-Social Media App (3/1)", "4", "B2.47", "LFCA122A149/A150"],
  ["OLIPT1", "WS", "6:00 PM - 7:30 PM", "Integrative Programming and Technologies 1 (3/1)", "4", "B2.41", "LFCA322A029/030"],
].map((cells, i) => ({ line: i + 1, cells }));

test("the teacher's own ICCT load out is read as is (no template)", () => {
  const L = load();
  const m = L.mapSheet(ICCT_LOAD, { academicYear: "2026-2027", semester: "1st", program: "BS Information Technology" });
  assert.equal(m.error, undefined);
  assert.equal(m.rows.length, 24);
  assert.deepEqual(plain(m.hints), {});
  assert.equal(m.missingProgram, 0);
  assert.deepEqual(plain(m.rows[0]), { line: 2, subjectCode: "OLCOEPRO12", subjectName: "Introduction to HDL", program: "BS Information Technology",
    yearLevel: "3", section: "LFCA322N159/N160", academicYear: "2026-2027", semester: "1st",
    days: [1, 4], start: "10:30", end: "12:00", mode: "online", location: "ZOOM" });
  assert.deepEqual(plain(m.rows[1]), Object.assign({}, plain(m.rows[1]), { days: [1, 4], start: "12:00", end: "13:30", mode: "room", location: "B2.54", yearLevel: "2" }));
  assert.deepEqual(plain(m.rows[7].days), [2, 5]);                 // TF
  assert.deepEqual(plain(m.rows[17].days), [3, 6]);                // WS
  assert.equal(m.rows[6].start, "21:00"); assert.equal(m.rows[6].end, "22:30");
  assert.equal(m.rows[8].yearLevel, "2");                          // OLAU222M001/M002 SC
  assert.equal(m.rows[7].yearLevel, "1");                          // LFCA122M145/M146 (not the trailing 6)
  assert.equal(m.rows[3].yearLevel, "3");                          // LFCA322E083/E084 (not the trailing 4)
  assert.equal(m.rows[23].yearLevel, "3");                         // LFCA322A029/030
  assert.ok(m.rows.every((r) => /^[1-6]$/.test(r.yearLevel) && r.days.length === 2 && r.start < r.end));
  // No program column and none typed: the panel must ask for it before checking.
  assert.equal(L.mapSheet(ICCT_LOAD, { academicYear: "2026-2027", semester: "1st" }).missingProgram, 24);
});

test("the load out panel offers no template download", () => {
  const src = fs.readFileSync(path.join(ROOT, "teacher access/js/components/load-out-ui.js"), "utf8");
  assert.doesNotMatch(src, /Download template|downloadTemplate|load-out-template\.csv/);
});

test("current academic year rolls over in June", () => {
  const L = load();
  assert.equal(L.currentAcademicYear(new Date(2026, 11, 15)), "2026-2027");
  assert.equal(L.currentAcademicYear(new Date(2027, 2, 1)), "2026-2027");
  assert.equal(L.currentAcademicYear(new Date(2027, 5, 1)), "2027-2028");
});

test("load out migration and no-approval migration: additive and teacher-scoped", () => {
  const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261218000000_teacher_load_schedules.sql"), "utf8");
  assert.doesNotMatch(sql, /drop table|drop column|delete from/i);
  for (const fn of ["teacher_import_load", "teacher_update_academic_class", "teacher_remove_academic_class",
                    "teacher_save_class_schedule", "teacher_cancel_class_schedule", "teacher_get_academic_class"]) {
    const body = sql.slice(sql.indexOf("function public." + fn + "("));
    assert.match(body.slice(0, 600), /v_teacher text := public\.academic__teacher_id\(\);/, fn + " resolves the signed-in teacher");
  }
  assert.match(sql, /status, source, created_by, updated_by/);
  assert.match(sql, /'active', 'teacher-load', v_actor, v_actor/);
  const na = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261219000000_no_exam_approval.sql"), "utf8");
  assert.match(na, /new\.requires_approval := false;/);
  assert.match(na, /before insert or update of requires_approval on public\.academic_exams/);
  assert.doesNotMatch(na, /delete from|drop table/i);
});

test("online-overlap migration: only same-class or two in-room meetings clash for one teacher", () => {
  const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261221000000_load_out_online_overlap.sql"), "utf8");
  assert.doesNotMatch(sql, /drop table|drop column|delete from|alter table/i);
  assert.match(sql, /s\.class_id is not distinct from p_class_id or \(p_mode = 'room' and s\.mode = 'room'\)/);
  assert.match(sql, /v_p->>'key' = v_key or \(v_p->>'mode' = 'room' and v_sched->>'mode' = 'room'\)/);
  assert.match(sql, /v_teacher text := public\.academic__teacher_id\(\);/);
  assert.match(sql, /revoke all on function public\.teacher_import_load\(jsonb, boolean, text, text\) from public, anon, authenticated;/);
});

test("teacher config: no examination type needs approval", () => {
  const window = { ExamApp: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "teacher access/js/teacher-config.js"), "utf8"), { window });
  assert.equal(window.ExamApp.teacherConfig.exams.approvalTypes.length, 0);
});
