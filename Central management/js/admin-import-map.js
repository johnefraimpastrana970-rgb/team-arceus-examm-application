/* ==========================================================================
   CENTRAL MANAGEMENT — match spreadsheet columns to masterlist fields.

   • A header matches a field only by an exact (normalized) alias.
   • Two columns that both look like one field are AMBIGUOUS: neither is
     used until the administrator picks one. Nothing is guessed.
   • Only mapped fields are sent; a field that is not mapped keeps the value
     already on the masterlist (the database enforces this).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var NAME_ALIASES = {
    lastName: ["lastname", "surname", "familyname", "last", "lname"],
    firstName: ["firstname", "givenname", "first", "fname"],
    middleName: ["middlename", "middle", "mname", "middleinitial", "mi"],
  };
  var EMAIL_ALIASES = ["email", "gmail", "emailaddress", "gclassemail", "googleclassroomgmail", "classroomgmail",
                       "institutionalemail", "institutionalgmail", "schoolemail", "googleclassroomemail"];

  var FIELDS = {
    student: [
      { key: "studentId", label: "Student ID", required: true, aliases: ["studentid", "studentno", "studentnumber", "idno", "idnumber", "id", "studid", "studentidno"] },
      { key: "lastName", label: "Last name", required: "name", aliases: NAME_ALIASES.lastName },
      { key: "firstName", label: "First name", required: "name", aliases: NAME_ALIASES.firstName },
      { key: "middleName", label: "Middle name", aliases: NAME_ALIASES.middleName },
      { key: "fullName", label: "Full name (Last, First Middle)", aliases: ["name", "fullname", "studentname", "completename"] },
      { key: "program", label: "Program", required: true, aliases: ["program", "course", "degree", "programname", "degreeprogram"] },
      { key: "department", label: "Department", aliases: ["department", "dept", "college"] },
      { key: "yearLevel", label: "Year level", required: true, aliases: ["yearlevel", "year", "yr", "level", "yearlvl"] },
      { key: "section", label: "Section", required: true, aliases: ["section", "block", "sectionname"] },
      { key: "academicYear", label: "Academic year", aliases: ["academicyear", "ay", "schoolyear", "sy"] },
      { key: "semester", label: "Semester", aliases: ["semester", "sem", "term"] },
      { key: "status", label: "Enrollment status", aliases: ["status", "enrollmentstatus"] },
      { key: "email", label: "Email (@gmail.com or @icct.edu.ph)", required: true, aliases: EMAIL_ALIASES },
    ],
    teacher: [
      { key: "employeeId", label: "Employee ID", required: true, aliases: ["employeeid", "employeeno", "employeenumber", "empid", "empno", "id", "facultyid"] },
      { key: "honorific", label: "Honorific", aliases: ["honorific", "prefix", "salutation"] },
      { key: "lastName", label: "Last name", required: "name", aliases: NAME_ALIASES.lastName },
      { key: "firstName", label: "First name", required: "name", aliases: NAME_ALIASES.firstName },
      { key: "middleName", label: "Middle name", aliases: NAME_ALIASES.middleName },
      { key: "fullName", label: "Full name (Last, First Middle)", aliases: ["name", "fullname", "teachername", "facultyname", "completename"] },
      { key: "title", label: "Title / position", required: true, aliases: ["title", "position", "rank", "designation"] },
      { key: "department", label: "Department", required: true, aliases: ["department", "dept", "college"] },
      { key: "status", label: "Employment status", aliases: ["status", "employmentstatus"] },
      { key: "email", label: "Email (@gmail.com or @icct.edu.ph)", required: true, aliases: EMAIL_ALIASES },
    ],
    academicAssignment: [
      { key: "teacherId", label: "Teacher ID", required: true, aliases: ["teacherid", "employeeid", "employeeno", "facultyid"] },
      { key: "subjectCode", label: "Subject code", required: true, aliases: ["subjectcode", "coursecode", "code"] },
      { key: "subjectName", label: "Subject name", required: true, aliases: ["subjectname", "coursetitle", "title"] },
      { key: "program", label: "Academic program", required: true, aliases: ["program", "course", "degree", "programname"] },
      { key: "yearLevel", label: "Year level", required: true, aliases: ["yearlevel", "year", "yr", "level"] },
      { key: "section", label: "Section", required: true, aliases: ["section", "block", "sectionname"] },
      { key: "academicYear", label: "Academic year", required: true, aliases: ["academicyear", "ay", "schoolyear", "sy"] },
      { key: "semester", label: "Semester", required: true, aliases: ["semester", "sem", "term"] },
    ],
  };

  function norm(s) { return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]/g, ""); }
  function fieldsOf(kind) { return FIELDS[kind] || []; }

  /* Header row = among the first 10 rows, the one matching the most fields. */
  function guessHeaderRow(rows, kind) {
    var best = 0, bestScore = -1;
    rows.slice(0, 10).forEach(function (r, i) {
      var heads = r.cells.map(norm), score = 0;
      fieldsOf(kind).forEach(function (f) { if (heads.some(function (x) { return f.aliases.indexOf(x) !== -1; })) score++; });
      if (score > bestScore) { best = i; bestScore = score; }
    });
    return best;
  }

  /* -> { mapping: { field: col }, ambiguous: { field: [cols] }, unused: [cols] } */
  function detect(headers, kind) {
    var mapping = {}, ambiguous = {}, used = {};
    var heads = headers.map(norm);
    fieldsOf(kind).forEach(function (f) {
      var cols = [];
      heads.forEach(function (x, i) { if (x && f.aliases.indexOf(x) !== -1) cols.push(i); });
      if (cols.length === 1) { mapping[f.key] = cols[0]; used[cols[0]] = true; }
      else if (cols.length > 1) ambiguous[f.key] = cols;
    });
    var unused = [];
    headers.forEach(function (x, i) { if (String(x).trim() && !used[i]) unused.push(i); });
    return { mapping: mapping, ambiguous: ambiguous, unused: unused };
  }

  /* Apply a saved template { field: "Header text" } to these headers. */
  function fromTemplate(headers, kind, template) {
    var mapping = {}, missing = [];
    var heads = headers.map(function (x) { return String(x).trim().toLowerCase(); });
    fieldsOf(kind).forEach(function (f) {
      var want = template[f.key];
      if (!want) return;
      var i = heads.indexOf(String(want).trim().toLowerCase());
      if (i === -1) missing.push(f.label + " (“" + want + "”)");
      else mapping[f.key] = i;
    });
    return { mapping: mapping, missing: missing };
  }

  /* Problems that stop the file from being checked at all. */
  function mappingProblems(mapping, kind) {
    var out = [], hasName = mapping.lastName != null && mapping.firstName != null;
    fieldsOf(kind).forEach(function (f) {
      if (f.required === true && mapping[f.key] == null) out.push(f.label + " is not matched to a column.");
    });
    if ((kind === "student" || kind === "teacher") && !hasName && mapping.fullName == null) {
      out.push("Match Last name and First name, or a Full name column.");
    }
    var seen = {};
    Object.keys(mapping).forEach(function (k) {
      var c = mapping[k];
      if (c == null) return;
      if (seen[c] != null) out.push("One column is matched to two fields (" + label(kind, seen[c]) + " and " + label(kind, k) + ").");
      else seen[c] = k;
    });
    return out;
  }

  function label(kind, key) {
    var f = fieldsOf(kind).filter(function (x) { return x.key === key; })[0];
    return f ? f.label : key;
  }

  /* -> [{ line, <field>: text }]: only mapped fields; "Last, First Middle" split when needed. */
  function buildRows(dataRows, mapping, kind) {
    var keys = Object.keys(mapping).filter(function (k) { return mapping[k] != null; });
    var split = mapping.fullName != null && (mapping.lastName == null || mapping.firstName == null);
    return dataRows.map(function (r) {
      var o = { line: r.line };
      keys.forEach(function (k) { o[k] = String(r.cells[mapping[k]] == null ? "" : r.cells[mapping[k]]).trim(); });
      if (split) {
        var full = o.fullName || "", p = full.indexOf(",");
        if (p > 0) {
          o.lastName = full.slice(0, p).trim();
          o.firstName = full.slice(p + 1).trim();
        } else { o.lastName = o.lastName || ""; o.firstName = o.firstName || ""; }
      }
      delete o.fullName;
      return o;
    });
  }

  /* Mapping as { field: "Header text" } (for templates and the batch record). */
  function describe(mapping, headers) {
    var out = {};
    Object.keys(mapping).forEach(function (k) { if (mapping[k] != null) out[k] = String(headers[mapping[k]] || "Column " + (mapping[k] + 1)).trim().slice(0, 80); });
    return out;
  }

  ExamApp.adminImportMap = Object.freeze({
    FIELDS: FIELDS, fieldsOf: fieldsOf, label: label, guessHeaderRow: guessHeaderRow, detect: detect,
    fromTemplate: fromTemplate, mappingProblems: mappingProblems, buildRows: buildRows, describe: describe,
  });
})(window.ExamApp);
