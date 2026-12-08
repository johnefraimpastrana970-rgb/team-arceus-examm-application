/* ==========================================================================
   CENTRAL MANAGEMENT — CSV + status helpers for the masterlist pages.
   Reads a CSV in the browser into rows; the DATABASE validates every row
   (admin_import_students / admin_import_teachers) and decides what is
   saved. Exports are built from rows the database returns.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var STATUSES = Object.freeze({ enrolled: "Enrolled", inactive: "Inactive", "on-leave": "On leave", graduated: "Graduated" });
  var TEACHER_STATUSES = Object.freeze({ active: "Active", inactive: "Inactive", "on-leave": "On leave", separated: "Separated" });

  /* Header names are matched loosely (case, spaces, punctuation ignored). */
  var ALIASES = {
    studentId: ["studentid", "studentno", "studentnumber", "idno", "idnumber", "id", "studid"],
    lastName: ["lastname", "surname", "familyname", "last"],
    firstName: ["firstname", "givenname", "first"],
    fullName: ["name", "fullname", "studentname"],
    section: ["section", "block"],
    email: ["email", "gmail", "gclassemail", "emailaddress", "googleclassroomgmail", "classroomgmail"],
    program: ["program", "course", "degree"],
    yearLevel: ["yearlevel", "year", "yr", "level"],
    status: ["status", "enrollmentstatus"],
  };
  var TEACHER_ALIASES = {
    employeeId: ["employeeid", "employeeno", "employeenumber", "empid", "empno", "id", "facultyid"],
    lastName: ALIASES.lastName, firstName: ALIASES.firstName, fullName: ALIASES.fullName,
    honorific: ["honorific", "prefix", "salutation"],
    title: ["title", "position", "rank", "designation"],
    department: ["department", "dept", "college"],
    status: ["status", "employmentstatus"],
    email: ALIASES.email.concat(["institutionalgmail", "institutionalemail"]),
  };

  /* RFC 4180-style: quoted fields, "" escapes, commas/newlines inside quotes. */
  function splitCsv(text) {
    var rows = [], row = [], field = "", q = false, i = 0, c;
    text = String(text || "").replace(/^﻿/, "");
    while (i < text.length) {
      c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field); rows.push(row); row = []; field = "";
      } else field += c;
      i++;
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return String(x).trim() !== ""; }); });
  }

  /* -> { rows: [{ line, studentId|employeeId, lastName, ... }], missing, error } */
  function parseCsv(text, required, kind) {
    var aliases = kind === "teacher" ? TEACHER_ALIASES : ALIASES;
    var raw = splitCsv(text);
    if (!raw.length) return { rows: [], missing: [], error: "The file is empty." };
    var head = raw[0].map(function (x) { return String(x).toLowerCase().replace(/[^a-z]/g, ""); });
    var map = {};
    Object.keys(aliases).forEach(function (k) {
      for (var i = 0; i < head.length; i++) if (aliases[k].indexOf(head[i]) !== -1) { map[k] = i; return; }
    });
    var rows = raw.slice(1).map(function (r, n) {
      var o = { line: n + 2 };
      Object.keys(map).forEach(function (k) { o[k] = String(r[map[k]] == null ? "" : r[map[k]]).trim(); });
      if (!o.lastName && !o.firstName && o.fullName) {                     // "Last, First" in one column
        var p = o.fullName.split(",");
        if (p.length >= 2) { o.lastName = p[0].trim(); o.firstName = p.slice(1).join(",").trim(); }
      }
      delete o.fullName;
      return o;
    });
    var have = function (k) { return map[k] != null || ((k === "lastName" || k === "firstName") && map.fullName != null); };
    var missing = (required || []).filter(function (k) { return !have(k); });
    return { rows: rows, missing: missing, error: missing.length ? "Missing column(s): " + missing.join(", ") + "." : null };
  }

  /* Spreadsheet formula injection guard for exports (=, +, -, @ at the start). */
  function csvCell(v) {
    var s = String(v == null ? "" : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(header, rows) {
    return [header].concat(rows).map(function (r) { return r.map(csvCell).join(","); }).join("\r\n");
  }

  ExamApp.adminCsv = Object.freeze({
    STATUSES: STATUSES,
    TEACHER_STATUSES: TEACHER_STATUSES,
    parseCsv: parseCsv,
    toCsv: toCsv,
  });
})(window.ExamApp);
