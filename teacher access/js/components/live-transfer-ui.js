/* ==========================================================================
   TEACHER ACCESS — import / export for the live (Supabase) portal.

   ExamApp.teacherTransfer
     .exportExam(ctx, examId)          download one examination as a .json file
     .importExam(ctx, opts)            read a .json export, choose a class, save
                                       it as a NEW draft (opts.onDone(exam))
     .classStudents(ctx, cls)          dialog: students of one class, export CSV,
                                       import CSV (check first, then apply)
     .postExam(ctx, exam)              post an examination to its class:
                                       draft -> ready -> published (any type;
                                       no department approval)
   The DATABASE validates and decides everything; this file only reads files,
   shows previews and sends requests.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var EXAM_FORMAT = "icct-exam";
  var EXAM_FIELDS = ["title", "type", "examType", "instructions", "availableAt", "deadline", "durationMinutes",
    "attemptsAllowed", "settings", "sections", "info", "math", "codeRequired"];
  var MAX_EXAM_BYTES = 4 * 1024 * 1024;
  var MAX_CSV_BYTES = 1024 * 1024;
  var CSV_HEADER = ["student_id", "last_name", "first_name", "middle_name", "gmail", "program", "year_level", "section",
    "academic_year", "semester", "status", "in_class", "joined_at"];

  function live() { return ExamApp.portalAcademicApi && ExamApp.portalAcademicApi.teacher; }
  function key(prefix) {
    return ExamApp.teacherApi && ExamApp.teacherApi.idempotencyKey ? ExamApp.teacherApi.idempotencyKey(prefix)
      : prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }
  function localError(msg) { return new ExamApp.ApiError("LOCAL", msg); }

  function download(name, text, type) {
    var url = URL.createObjectURL(new Blob([text], { type: type }));
    var a = h("a", { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function slug(s) {
    return String(s || "file").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "file";
  }

  /* ---- CSV (RFC 4180: quotes, "" escapes, commas / newlines in quotes) ---- */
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

  /* Header names are matched loosely (case, spaces, punctuation ignored). */
  var ALIASES = {
    studentId: ["studentid", "studentno", "studentnumber", "idno", "idnumber", "id", "studid"],
    lastName: ["lastname", "surname", "familyname", "last"],
    firstName: ["firstname", "givenname", "first"],
    middleName: ["middlename", "middle", "mi", "middleinitial"],
    fullName: ["name", "fullname", "studentname"],
    email: ["email", "gmail", "gclassemail", "emailaddress", "googleclassroomgmail", "classroomgmail"],
    program: ["program", "course", "degree"],
    yearLevel: ["yearlevel", "year", "yr", "level"],
    section: ["section", "block"],
    academicYear: ["academicyear", "ay", "schoolyear", "sy"],
    semester: ["semester", "sem", "term"],
  };

  function parseStudents(text) {
    var raw = splitCsv(text);
    if (!raw.length) return { error: "The file is empty." };
    var head = raw[0].map(function (x) { return String(x).toLowerCase().replace(/[^a-z]/g, ""); });
    var map = {};
    Object.keys(ALIASES).forEach(function (k) {
      for (var i = 0; i < head.length; i++) if (ALIASES[k].indexOf(head[i]) !== -1) { map[k] = i; return; }
    });
    if (map.studentId == null) return { error: "Missing column: student_id." };
    if ((map.lastName == null || map.firstName == null) && map.fullName == null) return { error: "Missing columns: last_name and first_name." };
    var rows = raw.slice(1).map(function (r, n) {
      var o = { line: n + 2 };
      Object.keys(map).forEach(function (k) { o[k] = String(r[map[k]] == null ? "" : r[map[k]]).trim(); });
      if (!o.lastName && !o.firstName && o.fullName) {                  // "Last, First" in one column
        var p = o.fullName.split(",");
        if (p.length >= 2) { o.lastName = p[0].trim(); o.firstName = p.slice(1).join(",").trim(); }
      }
      delete o.fullName;
      return o;
    });
    if (!rows.length) return { error: "The file has a header but no student rows." };
    if (rows.length > 1000) return { error: "Import at most 1,000 students at a time." };
    return { rows: rows };
  }

  /* Spreadsheet formula guard for exports (=, +, -, @ at the start). */
  function csvCell(v) {
    var s = String(v == null ? "" : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(header, rows) {
    return [header].concat(rows).map(function (r) { return r.map(csvCell).join(","); }).join("\r\n");
  }

  function semLabel(s) { return s === "first" ? "1st" : s === "second" ? "2nd" : s === "summer" ? "Summer" : s || ""; }

  /* ---- examinations ------------------------------------------------------ */

  function exportExam(ctx, examId) {
    var api = live();
    if (!api) return Promise.reject(localError("Exam export needs a database sign-in."));
    return api.getExam(examId).then(function (exam) {
      var doc = {};
      EXAM_FIELDS.forEach(function (k) { if (exam[k] !== undefined) doc[k] = exam[k]; });
      var file = { format: EXAM_FORMAT, formatVersion: 1, exportedAt: new Date().toISOString(),
        source: { subjectCode: exam.subjectCode || "", section: exam.section || "" }, exam: doc };
      download(slug(exam.title) + ".exam.json", JSON.stringify(file, null, 2), "application/json");
      T.announce("Exported " + (exam.title || "the examination") + ".");
    });
  }

  /* Read + check an examination file (exported .json, or a .csv / .xlsx
     question sheet). Resolves { doc, problems, notes, kind } — see
     exam-import.js; nothing is sent anywhere here. */
  function readExamFile(f) {
    var X = ExamApp.examImport;
    if (!X) return Promise.reject(localError("The import checker could not be loaded. Reload the page."));
    if (!f) return Promise.reject(localError("Choose an examination file (.json, .csv or .xlsx)."));
    var ext = (/\.([a-z0-9]+)$/i.exec(f.name) || ["", ""])[1].toLowerCase();
    if (ext === "json") {
      if (!f.size) return Promise.reject(localError("The file is empty."));
      if (f.size > MAX_EXAM_BYTES) return Promise.reject(localError("The file is larger than 4 MB."));
      return f.text().then(function (text) { var r = X.fromJson(text); r.kind = "json"; return r; });
    }
    if (ext === "csv" || ext === "xlsx" || ext === "xls" || ext === "xlsm") {
      if (!ExamApp.adminImportFile) return Promise.reject(localError("Spreadsheet reading could not be loaded. Reload the page."));
      return ExamApp.adminImportFile.read(f).then(function (book) {
        var sheets = book.sheets.filter(function (s) { return !s.hidden && s.rows.length; });
        if (!sheets.length) throw localError("The file has no questions.");
        var r = X.fromSheet(sheets[0].rows);
        if (sheets.length > 1) r.notes.unshift("Only the first sheet (“" + sheets[0].name + "”) was read.");
        r.kind = "sheet";
        return r;
      });
    }
    return Promise.reject(localError("Use a .json file exported from the Examination Center, or a .csv / .xlsx question sheet."));
  }

  function activeClasses() {
    return ExamApp.teacherApi.listClasses(null, { archived: false }).then(function (cls) {
      return cls.filter(function (c) { return c.classId && c.classStatus === "active" && c.assignmentStatus === "active"; });
    });
  }

  function importExam(ctx, opts) {
    opts = opts || {};
    var api = live();
    if (!api) { T.showError(ctx.alert, localError("Exam import needs a database sign-in.")); return; }
    activeClasses().then(function (cls) {
      if (!cls.length) return T.showError(ctx.alert, { message: "You need an active class before importing an examination." }, { title: "No classes" });
      var X = ExamApp.examImport;
      var TYPES = (ExamApp.teacherConfig.exams && ExamApp.teacherConfig.exams.types) || (X ? X.TYPES : ["Quiz"]);
      var QT = (ExamApp.teacherConfig.exams && ExamApp.teacherConfig.exams.questionTypes) || {};
      var file = h("input", { type: "file", id: "tx-exam-file", class: "t-file-input",
        accept: ".json,.csv,.xlsx,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      var fileErr = h("p", { class: "field__error", hidden: true });
      var preview = h("div", { class: "stack", "aria-live": "polite" });
      var title = T.field({ label: "Title", maxlength: 160, required: true });
      var type = T.field({ label: "Type", type: "select", options: TYPES.map(function (t) { return [t, t]; }) });
      var duration = T.field({ label: "Duration (minutes)", type: "number", min: 5, max: 300, value: 60 });
      var attempts = T.field({ label: "Attempts", type: "number", min: 1, max: 5, value: 1 });
      var classField = T.field({ label: "Save it to class", type: "select",
        options: cls.map(function (c) { return [c.classId, c.subjectCode + " · " + c.section + " — " + c.subjectTitle]; }),
        value: opts.classId || undefined });
      var opens = T.field({ label: "Opens (optional)", type: "datetime-local", cls: "t-field--half" });
      var closes = T.field({ label: "Closes (optional)", type: "datetime-local", cls: "t-field--half",
        hint: "Set both, or leave both empty and set them in the editor. Dates are never copied from a file." });
      var settings = h("div", { class: "stack", hidden: true }, [title.wrap, h("div", { class: "t-form-grid" }, [type.wrap, duration.wrap, attempts.wrap]),
        classField.wrap, h("div", { class: "t-form-grid" }, [opens.wrap, closes.wrap])]);
      var result = null, requestKey = null, reading = null;

      [title, type, duration, attempts, classField, opens, closes].forEach(function (f) {
        f.input.addEventListener("input", function () { requestKey = null; ui.setFieldError(f.input, ""); });
        f.input.addEventListener("change", function () { requestKey = null; });
      });

      function templateBtn() {
        return T.btn("Download question-sheet template", { onClick: function () {
          download("examination-question-sheet.csv", X.template(), "text/csv;charset=utf-8");
        } });
      }

      function showPreview(r) {
        preview.innerHTML = "";
        var s = X.summary(r.doc);
        if (r.doc && s.questions) {
          var types = Object.keys(s.byType).map(function (t) { return s.byType[t] + " " + (QT[t] || t); }).join(" · ");
          preview.appendChild(T.kv([["Questions", s.questions + " in " + s.sections + (s.sections === 1 ? " part" : " parts")],
            ["Kinds", types], ["Total points", String(s.points)]]));
        }
        if (r.problems.length) {
          var shown = r.problems.slice(0, 25);
          preview.appendChild(h("div", { class: "notice cut-frame t-import-problems", role: "alert" }, [
            h("p", null, h("strong", null, r.problems.length + (r.problems.length === 1 ? " problem" : " problems") + " — fix the file, then choose it again. Nothing was saved.")),
            h("ul", null, shown.map(function (p) { return h("li", null, p.message); })),
            r.problems.length > shown.length ? h("p", { class: "text-muted" }, "…and " + (r.problems.length - shown.length) + " more.") : null,
          ]));
        }
        if (r.notes.length) {
          preview.appendChild(h("div", { class: "notice cut-frame" }, [h("p", null, h("strong", null, "Changed on import")),
            h("ul", null, r.notes.slice(0, 15).map(function (n) { return h("li", null, n); }))]));
        }
        settings.hidden = !(r.doc && s.questions && !r.problems.length);
        if (!settings.hidden) {
          var base = file.files[0] ? file.files[0].name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").replace(/\.exam$/i, "").trim() : "";
          title.input.value = (r.doc.title || base).slice(0, 160);
          type.input.value = TYPES.indexOf(r.doc.type) !== -1 ? r.doc.type : TYPES[0];
          duration.input.value = r.doc.durationMinutes;
          attempts.input.value = r.doc.attemptsAllowed;
        }
      }

      file.addEventListener("change", function () {
        result = null; requestKey = null; fileErr.hidden = true; preview.innerHTML = ""; settings.hidden = true;
        if (!file.files[0]) return;
        reading = readExamFile(file.files[0]).then(function (r) { result = r; showPreview(r); return r; }, function (err) {
          fileErr.textContent = ui.errorMessage(err); fileErr.hidden = false;
          return null;
        });
      });

      T.dialog({
        title: "Import an examination", eyebrow: "Examination Center", wide: true,
        lead: "Use a .json file made with “Export”, or a CSV / Excel question sheet. The file is checked first; it is saved as a new draft in the class you pick, and nothing is posted to students.",
        body: h("div", { class: "stack" }, [
          h("div", { class: "field" }, [h("label", { class: "field__label", for: "tx-exam-file" }, "Examination file (.json, .csv or .xlsx)"), file,
            h("p", { class: "field__hint" }, "Up to 4 MB (.json) or 5 MB (spreadsheet), at most 200 questions. Answer keys travel with the file — keep it private."), fileErr]),
          h("div", { class: "t-row-actions" }, [templateBtn()]),
          preview, settings,
        ]),
        actions: [{ label: "Cancel" }, { label: "Import as draft", primary: true, busyLabel: "Importing…", onClick: function (dlg) {
          return Promise.resolve(reading).then(function () {
            if (!result) throw localError(file.files[0] ? "This file could not be read." : "Choose an examination file first.");
            if (result.problems.length || !result.doc) throw localError("Fix the problems listed in the file first.");
            var input = Object.assign({}, result.doc);
            input.title = title.input.value.trim().normalize("NFC");
            input.type = type.input.value;
            input.durationMinutes = parseInt(duration.input.value, 10);
            input.attemptsAllowed = parseInt(attempts.input.value, 10);
            input.availableAt = T.fromLocalInput(opens.input.value);
            input.deadline = T.fromLocalInput(closes.input.value);
            var bad = false;
            function err(f, msg) { ui.setFieldError(f.input, msg); if (msg) bad = true; }
            err(title, input.title.length < 3 ? "Enter a title of at least 3 characters." : "");
            err(type, TYPES.indexOf(input.type) === -1 ? "Choose a type." : "");
            err(duration, !(input.durationMinutes >= 5 && input.durationMinutes <= 300) ? "5 to 300 minutes." : "");
            err(attempts, !(input.attemptsAllowed >= 1 && input.attemptsAllowed <= 5) ? "1 to 5 attempts." : "");
            err(opens, !!input.availableAt !== !!input.deadline && !input.availableAt ? "Set both times, or neither." : "");
            err(closes, !!input.availableAt !== !!input.deadline && !input.deadline ? "Set both times, or neither."
              : input.deadline && Date.parse(input.deadline) <= Date.parse(input.availableAt) ? "Must be after the opening time."
              : input.deadline && Date.parse(input.deadline) - Date.parse(input.availableAt) < input.durationMinutes * 60000 ? "The window is shorter than the duration."
              : input.deadline && Date.parse(input.deadline) <= Date.now() ? "Must be in the future." : "");
            if (bad) throw localError("Check the highlighted fields.");
            requestKey = requestKey || key("imp");
            input.classId = classField.input.value;
            input.idempotencyKey = requestKey;
            return api.saveExam(input);
          }).then(function (res) {
            var exam = res.exam || res;
            var issues = Array.isArray(res.issues) ? res.issues.length : 0;
            T.announce("Imported as a draft" + (issues ? " — " + issues + " item" + (issues === 1 ? "" : "s") + " to finish in the editor before posting." : "."));
            if (opts.onDone) opts.onDone(exam);
          }, function (e) {
            if (e && e.code !== "LOCAL" && e.code !== "TIMEOUT" && e.code !== "NETWORK") requestKey = null;
            throw e;
          });
        } }],
      });
    }, function (err) { T.showError(ctx.alert, err); });
  }

  /* One-step "post": what the database allows next for this examination.
     No examination type needs department approval. */
  function postStep(e) {
    if (e.status === "approved") return { label: "Post to class", verb: "publish" };
    if ((e.status === "draft" || e.status === "returned") && !e.classArchived) return { label: "Post to class", verb: "post" };
    return null;
  }

  /* Plain-words check before posting (the database checks again). */
  function postProblem(e) {
    var o = Date.parse(e.availableAt), c = Date.parse(e.deadline);
    if (!e.availableAt || !e.deadline || isNaN(o) || isNaN(c)) return "Set when it opens and when it closes first (Edit), then post it.";
    if (c <= Date.now()) return "Its closing time has already passed. Edit it and choose new times, then post it.";
    if (e.questionCount === 0) return "It has no questions yet. Add questions first (Edit).";
    return "";
  }

  function postExam(ctx, e) {
    var api = live();
    var step = postStep(e);
    if (!api || !step) return Promise.reject(localError("This examination cannot be posted in its current state."));
    var problem = postProblem(e);
    if (problem) return Promise.reject(localError(problem));
    var where = e.subjectCode + " · " + e.section;
    var opensLater = Date.parse(e.availableAt) > Date.now();
    var message = "Students in " + where + " will see it in their Classwork right away. " +
      (opensLater ? "They can start it from " + T.dayTime(e.availableAt) : "It is open now; students can start it") +
      " until " + T.dayTime(e.deadline) + ", with " + e.durationMinutes + " minutes each." +
      (e.questionCount != null ? " " + e.questionCount + (e.questionCount === 1 ? " question" : " questions") + " · " + e.totalPoints + " points." : "") +
      (e.codeRequired ? " Students also need the examination code you share (Exam codes)." : "") +
      " The examination opens in secure full-screen mode for them.";
    return T.confirm({ title: step.label + ": " + e.title + "?", confirmLabel: step.label, message: message }).then(function (yes) {
      if (!yes) return null;
      if (step.verb === "publish") return api.publishExam(e.id, e.version);
      return api.submitExam(e.id, e.version).then(function (after) {
        if (step.verb !== "post" || after.status !== "approved") return after;
        return api.publishExam(after.id, after.version);
      });
    }).then(function (res) {
      if (!res) return null;
      T.announce(res.status === "published" ? "Posted. Students in " + where + " can see it."
        : "Saved.");
      return res;
    });
  }

  /* ---- class students ------------------------------------------------------ */

  function classStudents(ctx, cls) {
    var api = live();
    var body = h("div", { class: "stack" });
    var label = cls.subjectCode + " · " + cls.section;
    var canImport = cls.classStatus === "active" && cls.assignmentStatus === "active";
    var data = null;
    var dlg = T.dialog({ title: "Students", eyebrow: label, xwide: true, body: body,
      lead: "Students on the masterlist for " + cls.program + " · Year " + cls.yearLevel + " · " + cls.section + " (" + cls.academicYear + ", " + semLabel(cls.semester) + " semester), students you gave access with a masterlist upload (Upload Center), and everyone enrolled in this class.",
      actions: [{ label: "Close" }] });
    load();
    return dlg;

    function load() {
      ui.renderState(body, { tone: "busy", title: "Loading students", text: "One moment…" });
      api.listClassStudents(cls.classId).then(render, function (err) {
        if (T.handleAuth(err)) return;
        ui.renderState(body, { tone: "error", title: "Unable to load", text: ui.errorMessage(err) });
      });
    }

    function render(d) {
      data = d;
      body.innerHTML = "";
      var list = d.students;
      var joined = list.filter(function (s) { return s.joined; }).length;
      body.appendChild(h("div", { class: "t-row-actions" }, [
        canImport ? T.btn("Add student in this class", { primary: true, onClick: addDialog }) : null,
        canImport ? T.btn("Import students (CSV)", { onClick: importDialog }) : null,
        T.btn("Export CSV", { onClick: exportCsv, disabled: !list.length }),
        T.btn("Download CSV template", { onClick: function () {
          download("class-students-template.csv", "﻿" + toCsv(["student_id", "last_name", "first_name", "middle_name", "gmail"], []), "text/csv;charset=utf-8");
        } }),
      ]));
      body.appendChild(T.kv([["On the masterlist for this class", String(list.length)], ["Enrolled in the class", String(joined)]]));
      if (!list.length) {
        T.empty(body.appendChild(h("div")), "No students yet", canImport ? "Add students one by one, or import a CSV of your class list." : "No students are listed for this class.");
        return;
      }
      body.appendChild(T.table([
        { label: "Student ID", render: function (s) { return s.studentId; } },
        { label: "Name", render: function (s) { return s.lastName + ", " + s.firstName + (s.middleName ? " " + s.middleName : ""); } },
        { label: "Gmail", render: function (s) { return s.email; } },
        { label: "Masterlist", render: function (s) { return T.statusChip(s.status === "enrolled" ? "active" : s.status); } },
        { label: "Can join", render: function (s) {
          return s.access ? "Yes · from your masterlist upload" : s.eligible ? "Yes · official masterlist" : "No";
        } },
        { label: "In class", render: function (s) { return s.joined ? "Enrolled" + (s.joinedAt ? " · " + T.relative(s.joinedAt) : "") : "Not yet"; } },
        { label: "Actions", render: function (s) {
          return s.access ? T.btn("Remove access", { danger: true, onClick: function () { removeAccess(s); },
            aria: "Remove class access for " + s.lastName + ", " + s.firstName }) : "—";
        } },
      ], list, { label: "Class students", compact: true }));
    }

    function removeAccess(s) {
      T.confirm({ title: "Remove access for " + s.lastName + ", " + s.firstName + "?",
        message: s.joined ? "They are already in the class and stay in it. They just could not join again after leaving."
                          : "They will no longer be able to join " + label + " with the class code.",
        confirmLabel: "Remove access" }).then(function (yes) {
        if (!yes) return;
        api.revokeClassAccess(cls.classId, s.studentId).then(function () { T.announce("Access removed."); load(); },
          function (err) { if (!T.handleAuth(err)) ui.renderState(body, { tone: "error", title: "Could not remove access", text: ui.errorMessage(err) }); });
      });
    }

    function exportCsv() {
      if (!data) return;
      var rows = data.students.map(function (s) {
        return [s.studentId, s.lastName, s.firstName, s.middleName, s.email, s.program, s.yearLevel, s.section,
          s.academicYear, semLabel(s.semester), s.status, s.joined ? "yes" : "no", s.joinedAt ? String(s.joinedAt).slice(0, 10) : ""];
      });
      var name = slug(cls.subjectCode + "-" + cls.section) + "-students-" + new Date().toISOString().slice(0, 10) + ".csv";
      download(name, "﻿" + toCsv(CSV_HEADER, rows), "text/csv;charset=utf-8");
      T.announce("Exported " + rows.length + " student" + (rows.length === 1 ? "" : "s") + ".");
    }

    /* Mirrors admin__check_student: a letter first, then letters, spaces, . ' -
       ("Ñ", "é" are letters). A "?" or "�" is usually a letter like Ñ that a
       copy-paste or file lost, so say that instead of a bare format rule. */
    function nameProblem(v, required, what) {
      if (!v) return required ? "Enter the " + what + "." : "";
      if (/[?�]/.test(v)) return "The " + what + " has a “?” — a letter such as Ñ was lost. Retype it.";
      if (!/^\p{L}[\p{L}\p{M} .'-]*$/u.test(v)) return "Use letters, spaces, . ' - only in the " + what + ".";
      return "";
    }

    /* One student typed in by the teacher. Same server check as a one-row CSV
       import (teacher_import_class_students): a student already on the
       masterlist is enrolled; a new one is added to the masterlist with this
       class's program, year, section and term, then enrolled. */
    function addDialog() {
      var sid = T.field({ label: "Student ID", maxlength: 20, placeholder: "e.g. 24-10001", required: true });
      var last = T.field({ label: "Last name", maxlength: 60, required: true });
      var first = T.field({ label: "First name", maxlength: 60, required: true });
      var middle = T.field({ label: "Middle name (optional)", maxlength: 60 });
      var gmail = T.field({ label: "Gmail", type: "email", maxlength: 120, placeholder: "name@gmail.com",
        hint: "Needed for a student who is not on the masterlist yet. It is the account they sign in with." });
      var requestKey = null;
      [sid, last, first, middle, gmail].forEach(function (f) { f.input.addEventListener("input", function () { requestKey = null; }); });
      T.dialog({
        title: "Add student in this class", eyebrow: label,
        lead: "Program, year level, section and term come from this class (" + cls.program + " · Year " + cls.yearLevel + " · " + cls.section + ").",
        body: h("div", { class: "stack" }, [sid.wrap, h("div", { class: "t-form-grid" }, [last.wrap, first.wrap, middle.wrap]), gmail.wrap]),
        actions: [{ label: "Cancel" }, { label: "Add student", primary: true, busyLabel: "Adding…", onClick: function () {
          var nfc = function (f) { return f.input.value.trim().normalize("NFC"); };
          var row = { line: 1, studentId: sid.input.value.trim(), lastName: nfc(last), firstName: nfc(first),
            middleName: nfc(middle), email: gmail.input.value.trim().toLowerCase() };
          var checks = [
            [sid, !row.studentId ? "Enter the student ID." : ""],
            [last, nameProblem(row.lastName, true, "last name")],
            [first, nameProblem(row.firstName, true, "first name")],
            [middle, nameProblem(row.middleName, false, "middle name")],
            [gmail, row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) ? "Enter a valid e-mail address." : ""],
          ];
          var bad = false;
          checks.forEach(function (c) { ui.setFieldError(c[0].input, c[1]); if (c[1]) bad = true; });
          if (bad) return Promise.reject(new ExamApp.ApiError("VALIDATION", "Check the highlighted fields."));
          var name = row.lastName + ", " + row.firstName;
          // Check first (nothing changes), so the server's exact reason for a
          // refused row is shown here instead of a generic "nothing imported".
          return api.importClassStudents(cls.classId, [row], false, null).then(function (pre) {
            var r = (pre.rows || [])[0] || {};
            if (r.action === "rejected" || !r.action) {
              throw new ExamApp.ApiError("VALIDATION", r.problems && r.problems.length ? r.problems.join(" ") : "The student could not be added.");
            }
            if (r.action === "already") {
              T.announce(name + " is already in " + label + ".");
              return;
            }
            requestKey = requestKey || key("stu1");
            return api.importClassStudents(cls.classId, [row], true, requestKey).then(function (res) {
              var a = (res.rows || [])[0] || {};
              if (!res.applied || a.action === "rejected") {
                requestKey = null;
                throw new ExamApp.ApiError("VALIDATION", a.problems && a.problems.length ? a.problems.join(" ") : "The student could not be added.");
              }
              T.announce(a.action === "create" ? name + " was added to the masterlist and enrolled in " + label + "."
                : name + " was enrolled in " + label + ".");
              load();
            });
          }).then(null, function (err) {
            if (!err || (err.code !== "TIMEOUT" && err.code !== "NETWORK")) requestKey = null;
            throw err;
          });
        } }],
      });
    }

    function importDialog() {
      var file = h("input", { type: "file", accept: ".csv,text/csv", id: "tx-cs-file", class: "t-file-input" });
      var fileErr = h("p", { class: "field__error", hidden: true });
      var result = h("div");
      var parsed = null, requestKey = null;
      var idlg = T.dialog({
        title: "Import students", eyebrow: label, xwide: true,
        lead: "CSV with columns student_id, last_name, first_name, gmail (middle_name optional). Program, year, section and term come from this class. Press “Check file” first — nothing changes until you press “Import”.",
        body: h("div", { class: "stack" }, [
          h("div", { class: "field" }, [h("label", { class: "field__label", for: "tx-cs-file" }, "CSV file"), file,
            h("p", { class: "field__hint" }, "Up to 1,000 students · 1 MB. Excel: File → Save As → CSV UTF-8."), fileErr]),
          result,
        ]),
        actions: [
          { label: "Cancel" },
          { label: "Check file", busyLabel: "Checking…", onClick: function () { return run(false); } },
          { label: "Import", primary: true, busyLabel: "Importing…", onClick: function () { return run(true); } },
        ],
      });
      file.addEventListener("change", function () { parsed = null; requestKey = null; result.innerHTML = ""; fileErr.hidden = true; });

      function read() {
        if (parsed) return Promise.resolve(parsed);
        var f = file.files[0];
        if (!f) return Promise.reject(localError("Choose a CSV file."));
        if (!/\.csv$/i.test(f.name)) return Promise.reject(localError("Use a .csv file (in Excel: File → Save As → CSV UTF-8)."));
        if (f.size > MAX_CSV_BYTES) return Promise.reject(localError("The file is larger than 1 MB."));
        return f.text().then(function (text) {
          var p = parseStudents(text);
          if (p.error) throw localError(p.error);
          parsed = p.rows;
          return parsed;
        });
      }

      function run(apply) {
        idlg.clearError();
        fileErr.hidden = true;
        return read().then(function (rows) {
          if (apply) requestKey = requestKey || key("stu");
          return api.importClassStudents(cls.classId, rows, apply, requestKey);
        }).then(function (res) {
          show(res);
          if (res.applied) {
            var c = res.counts;
            T.announce(c.created + " added to the masterlist, " + c.enrolled + " enrolled in " + label + (c.rejected ? ", " + c.rejected + " rejected." : "."));
            load();
            return !!c.rejected;                    // keep the dialog open to show rejected rows
          }
          return true;                              // preview: keep open
        }, function (err) {
          if (err && err.code === "LOCAL") { fileErr.textContent = err.message; fileErr.hidden = false; file.focus(); return true; }
          if (T.handleAuth(err)) return true;
          // A timed-out or dropped request may have been applied: retry with the same key.
          if (!err || (err.code !== "TIMEOUT" && err.code !== "NETWORK")) requestKey = null;
          throw err;
        });
      }

      function show(res) {
        var c = res.counts;
        result.innerHTML = "";
        result.appendChild(T.kv(res.applied
          ? [["Added to the masterlist", String(c.created)], ["Enrolled in the class", String(c.enrolled)], ["Rejected (not imported)", String(c.rejected)]]
          : [["New students (added to the masterlist and enrolled)", String(c.create)], ["Already on the masterlist (will be enrolled)", String(c.enroll)],
            ["Already in the class", String(c.already)], ["Rejected", String(c.rejected)]]));
        var ACT = { create: "New", enroll: "Enroll", already: "Already in class", rejected: "Rejected" };
        result.appendChild(T.table([
          { label: "Line", num: true, render: function (r) { return String(r.line); } },
          { label: "Student", render: function (r) { return r.fullName + " (" + (r.studentId || "no ID") + ")"; } },
          { label: "Result", render: function (r) { return ACT[r.action] || r.action; } },
          { label: "Details", render: function (r) {
            var items = (r.problems || []).concat(r.notes || []);
            return items.length ? h("ul", { class: "t-cm-problems" }, items.map(function (x) { return h("li", null, x); })) : "—";
          } },
        ], res.rows, { label: "Import rows", compact: true }));
        result.appendChild(h("p", { class: "text-muted t-post-codehint" }, res.applied
          ? "Imported. Rejected rows were skipped — fix them and import again, or ask the Super Admin."
          : "Preview only — nothing has changed yet. Press “Import” to add the valid rows."));
      }
    }
  }

  ExamApp.teacherTransfer = Object.freeze({
    exportExam: exportExam,
    importExam: importExam,
    classStudents: classStudents,
    postExam: postExam,
    postStep: postStep,
    postProblem: postProblem,
    parseStudents: parseStudents,
    toCsv: toCsv,
  });
})(window.ExamApp);
