/* ==========================================================================
   ⚠ MOCK ONLY — central masterlist + class masterlists (shared records).

   Stands in for two server tables that several services would read through
   their own authorized APIs:
     • the registrar's CENTRAL MASTERLIST (managed in the Super Admin portal,
       "Central management/"). Student sign-in uses it, so a student on the
       list can sign in without registering first.
     • CLASS MASTERLISTS uploaded by teachers. Each uploaded row must match
       the central masterlist; once a class has one, only students on it can
       join the class or use the class's exam codes.

   In mock mode every portal runs in the same browser, so both live in
   localStorage under one key. Nothing here is a real backend or secure.
   Callers: js/services/mock-api.js, js/classroom/classroom-mock.js,
   js/classroom/posted-exam-mock.js, the teacher mock and the admin mock.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var KEY = "icct-exam.shared.central-masterlist.v1";
  var STATUSES = Object.freeze({ enrolled: "Enrolled", inactive: "Inactive", "on-leave": "On leave", graduated: "Graduated" });
  /* Teacher employment status. Only "active" teachers can sign in to the Teacher Portal. */
  var TEACHER_STATUSES = Object.freeze({ active: "Active", inactive: "Inactive", "on-leave": "On leave", separated: "Separated" });
  var memory = null;

  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  function iso(t) { return new Date(t).toISOString(); }

  function seed() {
    var s = { rev: 0, students: {}, rosters: {}, seededAt: iso(Date.now()) };
    (ExamApp.mockCentralMasterlistSeed || ExamApp.mockMasterlist || []).forEach(function (r) {
      s.students[r.studentId] = { studentId: r.studentId, lastName: r.lastName, firstName: r.firstName, program: r.program,
        yearLevel: r.yearLevel, section: r.section, status: r.status, gclassEmail: r.gclassEmail,
        version: 1, updatedAt: s.seededAt, updatedBy: "seed (mock)" };
    });
    seedTeachers(s);
    return s;
  }

  function seedTeachers(s) {
    s.teachers = {};
    s.teacherAccounts = s.teacherAccounts || {};
    (ExamApp.mockCentralTeacherSeed || []).forEach(function (t) {
      s.teachers[t.employeeId] = { employeeId: t.employeeId, honorific: t.honorific, lastName: t.lastName, firstName: t.firstName,
        title: t.title, department: t.department, status: t.status, email: t.email,
        version: 1, updatedAt: s.seededAt || iso(Date.now()), updatedBy: "seed (mock)" };
    });
  }

  function load() {
    var s = null;
    try { var raw = localStorage.getItem(KEY); if (raw) s = JSON.parse(raw); } catch (e) { /* storage blocked */ }
    if (!s || !s.students) s = memory ? clone(memory) : seed();
    if (!s.rosters) s.rosters = {};
    if (!s.teachers) seedTeachers(s);              // stores saved before the teacher list existed
    if (!s.teacherAccounts) s.teacherAccounts = {};
    return s;
  }

  function write(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); }
    catch (e) { throw new ExamApp.ApiError("STORAGE_FULL", "The mock store in this browser is full. Nothing was saved."); }
    memory = s;
    try { window.dispatchEvent(new CustomEvent("mock:changed")); } catch (e2) { /* old browsers */ }
  }

  /* Read-modify-write with a revision check (another tab's save is re-read). */
  function mutate(fn) {
    for (var i = 0; i < 5; i++) {
      var s = load(), base = s.rev || 0;
      var result = fn(s);
      if ((load().rev || 0) !== base) continue;
      s.rev = base + 1;
      write(s);
      return result;
    }
    throw new ExamApp.ApiError("SERVER_BUSY", "The masterlist changed several times while saving. Nothing was saved — try again.");
  }

  function normId(v) { return String(v == null ? "" : v).trim().toUpperCase().replace(/\s+/g, ""); }

  /* Names compare without case, accents, punctuation or extra spaces:
     "DELA CRUZ" = "Dela  Cruz" = "Dela-Cruz"; "Peña" = "Pena". */
  function normName(v) {
    var s = String(v == null ? "" : v);
    try { s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); } catch (e) { /* old engines */ }
    return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }
  function normSection(v) { return String(v == null ? "" : v).toUpperCase().replace(/[^A-Z0-9]/g, ""); }
  function normEmail(v) { return String(v == null ? "" : v).trim().toLowerCase(); }

  /* First names may include a middle name on one side only:
     "Juan" matches "Juan Miguel", but "Juana" does not match "Juan". */
  function firstNameMatches(a, b) {
    a = normName(a); b = normName(b);
    if (!a || !b) return false;
    return a === b || a.indexOf(b + " ") === 0 || b.indexOf(a + " ") === 0;
  }

  function find(id) {
    var r = load().students[normId(id)];
    return r ? clone(r) : null;
  }

  /* Compare one uploaded row with the registrar's record. The answer names
     the fields that differ but NEVER returns the registrar's values, so an
     upload cannot be used to read the masterlist. */
  function matchRow(row) {
    var problems = [];
    var id = normId(row.studentId);
    if (!id) return { studentId: "", problems: ["Student ID is missing."] };
    var rec = load().students[id];
    if (!rec) return { studentId: id, problems: ["Not on the registrar's masterlist."] };
    if (!row.lastName || normName(row.lastName) !== normName(rec.lastName)) problems.push("Last name does not match the registrar's record.");
    if (!row.firstName || !firstNameMatches(row.firstName, rec.firstName)) problems.push("First name does not match the registrar's record.");
    if (row.section && normSection(row.section) !== normSection(rec.section)) problems.push("Section does not match the registrar's record.");
    if (row.email && normEmail(row.email) !== normEmail(rec.gclassEmail)) problems.push("Gmail does not match the registrar's record.");
    if (rec.status !== "enrolled") problems.push("Not currently enrolled (" + (STATUSES[rec.status] || rec.status) + ").");
    return { studentId: id, problems: problems, record: problems.length ? null : clone(rec) };
  }

  function findTeacher(id) {
    var r = load().teachers[normId(id)];
    return r ? clone(r) : null;
  }
  function teacherFullName(t) { return [t.honorific, t.firstName, t.lastName].filter(Boolean).join(" "); }

  /* Teacher Portal sign-ins (mock): first + last sign-in time only, so the
     Super Admin can see who has started using the portal. */
  function recordTeacherSignIn(id) {
    id = normId(id);
    mutate(function (s) {
      var a = s.teacherAccounts[id] || { firstSignInAt: iso(Date.now()) };
      a.lastSignInAt = iso(Date.now());
      s.teacherAccounts[id] = a;
    });
  }

  function rosterFor(classId) {
    var r = load().rosters[classId];
    return r ? clone(r) : null;
  }

  /* May this student be in this class?  No class masterlist → no restriction.
     With one → the student must be on it AND still enrolled centrally. */
  function classAllows(classId, studentId) {
    var s = load(), r = s.rosters[classId], id = normId(studentId);
    if (!r) return { restricted: false, allowed: true };
    var rec = s.students[id];
    return { restricted: true, allowed: r.studentIds.indexOf(id) !== -1 && !!rec && rec.status === "enrolled" };
  }

  /* ---- CSV ---------------------------------------------------------------------
     RFC 4180-style: quoted fields, "" escapes, commas/newlines inside quotes.
     Header names are matched loosely (case, spaces, punctuation ignored). */
  var ALIASES = {
    studentId: ["studentid", "studentno", "studentnumber", "idno", "idnumber", "id", "studid"],
    lastName: ["lastname", "surname", "familyname", "last"],
    firstName: ["firstname", "givenname", "first"],
    middleName: ["middlename", "middle", "mi", "middleinitial"],
    fullName: ["name", "fullname", "studentname"],
    section: ["section", "block"],
    email: ["email", "gmail", "gclassemail", "emailaddress", "googleclassroomgmail", "classroomgmail"],
    program: ["program", "course", "degree"],
    yearLevel: ["yearlevel", "year", "yr", "level"],
    status: ["status", "enrollmentstatus"],
  };

  function splitCsv(text) {
    var rows = [], row = [], field = "", q = false, i = 0, c;
    text = String(text || "").replace(/^\uFEFF/, "");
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

  var TEACHER_ALIASES = {
    employeeId: ["employeeid", "employeeno", "employeenumber", "empid", "empno", "id", "facultyid"],
    lastName: ALIASES.lastName, firstName: ALIASES.firstName, fullName: ALIASES.fullName,
    honorific: ["honorific", "prefix", "salutation"],
    title: ["title", "position", "rank", "designation"],
    department: ["department", "dept", "college"],
    status: ["status", "employmentstatus"],
    email: ALIASES.email.concat(["institutionalgmail", "institutionalemail"]),
  };

  /* -> { rows: [{ line, studentId, lastName, firstName, ... }], columns, missing, error }
     kind "teacher" reads the teacher masterlist columns instead. */
  function parseCsv(text, required, kind) {
    var aliases = kind === "teacher" ? TEACHER_ALIASES : ALIASES;
    var raw = splitCsv(text);
    if (!raw.length) return { rows: [], columns: [], missing: [], error: "The file is empty." };
    var head = raw[0].map(function (h) { return String(h).toLowerCase().replace(/[^a-z]/g, ""); });
    var map = {}, columns = [];
    Object.keys(aliases).forEach(function (k) {
      for (var i = 0; i < head.length; i++) if (aliases[k].indexOf(head[i]) !== -1) { map[k] = i; columns.push(k); return; }
    });
    var rows = raw.slice(1).map(function (r, n) {
      var o = { line: n + 2 };
      Object.keys(map).forEach(function (k) { o[k] = String(r[map[k]] == null ? "" : r[map[k]]).trim(); });
      if (!o.lastName && !o.firstName && o.fullName) {                     // "Last, First" in one column
        var p = o.fullName.split(",");
        if (p.length >= 2) { o.lastName = p[0].trim(); o.firstName = p.slice(1).join(",").trim(); }
      }
      return o;
    });
    var have = function (k) { return map[k] != null || ((k === "lastName" || k === "firstName") && map.fullName != null && (k === "lastName" || k === "firstName")); };
    var missing = (required || []).filter(function (k) { return !have(k); });
    return { rows: rows, columns: columns, missing: missing, error: missing.length ? "Missing column(s): " + missing.join(", ") + "." : null };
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

  function reset() {
    memory = null;
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  }

  ExamApp.centralMasterlist = Object.freeze({
    isMock: true,
    KEY: KEY,
    STATUSES: STATUSES,
    TEACHER_STATUSES: TEACHER_STATUSES,
    findTeacher: findTeacher,
    teacherFullName: teacherFullName,
    recordTeacherSignIn: recordTeacherSignIn,
    load: load,
    mutate: mutate,
    find: find,
    normId: normId,
    normName: normName,
    normSection: normSection,
    normEmail: normEmail,
    matchRow: matchRow,
    rosterFor: rosterFor,
    classAllows: classAllows,
    parseCsv: parseCsv,
    toCsv: toCsv,
    reset: reset,
  });
})(window.ExamApp);
