"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function importMap() {
  const context = { window: { ExamApp: {} } };
  const source = fs.readFileSync(path.join(__dirname, "../../Central management/js/admin-import-map.js"), "utf8");
  vm.runInNewContext(source, context);
  return context.window.ExamApp.adminImportMap;
}

test("academic assignment imports require academic fields without a person-name mapping", () => {
  const map = importMap();
  const headers = ["Employee ID", "Subject Code", "Subject Name", "Program", "Year Level", "Section", "Academic Year", "Semester"];
  const detected = map.detect(headers, "academicAssignment");

  assert.deepEqual(Array.from(map.mappingProblems(detected.mapping, "academicAssignment")), []);
  assert.deepEqual(JSON.parse(JSON.stringify(
    map.buildRows([{ line: 2, cells: ["T-2026-0001", "ENG101", "Engineering Math", "BSCE", "1st Year", "A", "2026-2027", "1st"] }],
      detected.mapping, "academicAssignment"))),
    [{ line: 2, teacherId: "T-2026-0001", subjectCode: "ENG101", subjectName: "Engineering Math",
      program: "BSCE", yearLevel: "1st Year", section: "A", academicYear: "2026-2027", semester: "1st" }]
  );
});

test("academic assignment import rejects missing required mappings and reused columns", () => {
  const map = importMap();
  assert.match(map.mappingProblems({ teacherId: 0 }, "academicAssignment").join(" "), /Subject code is not matched/);
  assert.match(map.mappingProblems({ teacherId: 0, subjectCode: 0 }, "academicAssignment").join(" "), /One column is matched to two fields/);
});
