/* ==========================================================================
   TEACHER ACCESS — Upload Center → "Load out / schedule".

   The teacher uploads their OWN load out (teaching load) as CSV or XLSX —
   no template. Each row is one class and, optionally, one meeting:
     subject code, subject name, program, year level, section, academic
     year, semester, days, start / end time (or one "time" column such as
     "7:30-9:00 AM", or a "schedule" column such as "MWF 7:30-9:00 AM"), room.
   The browser only READS the file and turns days / times into a standard
   form. The DATABASE checks every row, finds schedule conflicts and creates
   the classes (teacher_import_load): preview first, then apply.

   ExamApp.teacherLoadOut.panel(ctx) -> Element
   Pure helpers (tested): parseDays, parseTime, parseTimeRange, mapSheet
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
  var DAY_NAMES = {
    sunday: 0, sun: 0, su: 0,
    monday: 1, mon: 1, mo: 1,
    tuesday: 2, tues: 2, tue: 2, tu: 2,
    wednesday: 3, wed: 3, we: 3,
    thursday: 4, thurs: 4, thur: 4, thu: 4, th: 4,
    friday: 5, fri: 5, fr: 5,
    saturday: 6, sat: 6, sa: 6,
  };

  /* "MWF", "TTh", "M/W", "Mon, Wed", "Tuesday & Thursday", "SAT" -> [1,3,5] ...  null when unreadable. */
  function parseDays(text) {
    var s = String(text == null ? "" : text).trim().toLowerCase();
    if (!s) return [];
    var out = [];
    var parts = s.split(/\s*(?:,|\/|&|;|\+|\band\b|-|\.|\s)\s*/).filter(Boolean);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (Object.prototype.hasOwnProperty.call(DAY_NAMES, p)) { out.push(DAY_NAMES[p]); continue; }
      // Compact letters: M T W TH/H/R F S SU SA
      var j = 0;
      while (j < p.length) {
        var two = p.substr(j, 2);
        if (two === "th") { out.push(4); j += 2; }
        else if (two === "su") { out.push(0); j += 2; }
        else if (two === "sa") { out.push(6); j += 2; }
        else {
          var c = p[j];
          if (c === "m") out.push(1);
          else if (c === "t") out.push(2);
          else if (c === "w") out.push(3);
          else if (c === "h" || c === "r") out.push(4);
          else if (c === "f") out.push(5);
          else if (c === "s") out.push(6);
          else return null;
          j += 1;
        }
      }
    }
    var seen = {};
    return DAY_ORDER.filter(function (d) { if (out.indexOf(d) !== -1 && !seen[d]) { seen[d] = true; return true; } return false; });
  }

  /* "7:30 AM", "7:30am", "1:00 PM", "13:00", "0730", "12 NN" -> { h, m, mer } or null */
  function readTime(text) {
    var s = String(text == null ? "" : text).trim().toUpperCase().replace(/\s+/g, " ");
    var m = /^(\d{1,2})(?:[:.]?(\d{2}))?\s*(AM|PM|A\.M\.|P\.M\.|A|P|NN|NOON)?$/.exec(s);
    if (!m) return null;
    var h = +m[1], min = m[2] ? +m[2] : 0;
    var mer = m[3] ? m[3].charAt(0) : null;            // A, P or N (noon)
    if (min > 59 || h > 23) return null;
    if (mer && (h < 1 || h > 12)) return null;
    return { h: h, m: min, mer: mer };
  }

  function to24(t, merFallback) {
    var h = t.h, mer = t.mer || merFallback;
    if (mer === "N") h = 12;
    else if (mer === "P") { if (h < 12) h += 12; }
    else if (mer === "A") { if (h === 12) h = 0; }
    else if (h >= 1 && h <= 6) h += 12;             // no AM/PM: 1–6 o'clock classes are in the afternoon
    return h;
  }

  function fmt(h, m) { return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m; }

  /* One time -> "HH:MM" or null */
  function parseTime(text, merFallback) {
    var t = readTime(text);
    if (!t) return null;
    return fmt(to24(t, merFallback || null), t.m);
  }

  /* "7:30-9:00 AM", "7:30 AM - 9:00 AM", "11:00-1:00 PM", "1-2:30" -> { start, end } or null */
  function parseTimeRange(text) {
    var s = String(text == null ? "" : text).trim();
    if (!s) return null;
    var parts = s.split(/\s*(?:-|–|—|\bto\b)\s*/i).filter(function (x) { return x !== ""; });
    if (parts.length !== 2) return null;
    var a = readTime(parts[0]), b = readTime(parts[1]);
    if (!a || !b) return null;
    var startH, endH = to24(b, null);
    if (!a.mer && b.mer) {
      startH = to24(a, b.mer);
      if (startH * 60 + a.m >= endH * 60 + b.m && b.mer === "P") startH = to24(a, "A");   // 11:00-1:00 PM
    } else {
      startH = to24(a, null);
    }
    return { start: fmt(startH, a.m), end: fmt(endH, b.m) };
  }

  /* ---- sheet -> rows ------------------------------------------------------ */
  var ALIASES = {
    subjectCode: ["subjectcode", "subjcode", "coursecode", "code", "courseno", "subjectno", "subjectnumber"],
    subjectName: ["subjectname", "subjecttitle", "coursetitle", "coursename", "descriptivetitle", "description", "title", "subject", "course"],
    program: ["program", "degree", "degreeprogram", "programcode"],
    yearLevel: ["yearlevel", "year", "yr", "level", "yrlevel"],
    section: ["section", "block", "sectioncode", "sectionname", "class"],
    academicYear: ["academicyear", "ay", "schoolyear", "sy"],
    semester: ["semester", "sem", "term"],
    days: ["days", "day", "meetingdays", "scheduledays"],
    time: ["time", "timeslot", "meetingtime", "classtime", "hours"],
    schedule: ["schedule", "sched", "dayandtime", "daytime", "daysandtime"],
    start: ["start", "starttime", "timestart", "from", "timein"],
    end: ["end", "endtime", "timeend", "to", "timeout"],
    room: ["room", "location", "venue", "classroom", "roomno", "rm", "roomnumber"],
    mode: ["mode", "modality", "delivery", "learningmode"],
    units: ["units", "unit", "creditunits", "credits", "noofunits", "totalunits"],
  };

  /* "3", "3.0", "1.5", "3 units" -> "3" / "1.5"; anything else -> "" (0.5 to 10, half steps). */
  function unitsValue(text) {
    var m = /^\s*(\d{1,2}(?:\.\d+)?)\s*(units?)?\s*$/i.exec(String(text == null ? "" : text));
    if (!m) return "";
    var n = Number(m[1]);
    if (!(n >= 0.5 && n <= 10) || Math.round(n * 2) !== n * 2) return "";
    return String(n);
  }

  function norm(x) { return String(x == null ? "" : x).toLowerCase().replace(/[^a-z]/g, ""); }

  function headerMap(cells) {
    var head = cells.map(norm), map = {}, used = {};
    Object.keys(ALIASES).forEach(function (k) {
      for (var a = 0; a < ALIASES[k].length; a++) {
        var i = head.indexOf(ALIASES[k][a]);
        if (i !== -1 && !used[i]) { map[k] = i; used[i] = true; return; }
      }
    });
    return map;
  }

  /* "BSCE - 3A" -> 3; school section codes such as "LFCA322N159/N160" or
     "OLAU222M001/M002 SC" -> the first digit after the letters (3, 2). */
  function yearFromSection(section) {
    var s = String(section || "").trim();
    var m = /(?:^|[^0-9])([1-6])\s*[A-Za-z]?\s*$/.exec(s) || /^[A-Za-z]{2,8}\s*-?\s*([1-6])/.exec(s);
    return m ? m[1] : "";
  }

  /* rows: [{ line, cells }] (from the file reader); defaults: { academicYear, semester, program }
     -> { rows: [payload], hints: { line: [text] }, error } */
  function mapSheet(sheetRows, defaults) {
    defaults = defaults || {};
    var headerAt = -1, map = null;
    for (var i = 0; i < Math.min(sheetRows.length, 15); i++) {
      var m = headerMap(sheetRows[i].cells);
      if ((m.subjectCode != null || m.subjectName != null) && m.section != null) { headerAt = i; map = m; break; }
    }
    if (!map) return { error: "Could not find the header row. The file needs at least a subject code (or subject name) column and a section column." };
    // A merged "SCHEDULE" header over two columns: days under it, the time in the
    // unnamed column right after it (e.g. "MTH" | "10:30 AM - 12:00 NN").
    if (map.schedule != null && map.time == null && map.start == null) {
      var next = map.schedule + 1, headCells = sheetRows[headerAt].cells;
      var taken = Object.keys(map).some(function (k) { return map[k] === next; });
      if (!taken && norm(headCells[next]) === "") map.time = next;
    }
    var rows = [], hints = {}, units = {};
    sheetRows.slice(headerAt + 1).forEach(function (r) {
      function cell(k) { return map[k] == null ? "" : String(r.cells[map[k]] == null ? "" : r.cells[map[k]]).trim(); }
      var o = {
        line: r.line,
        subjectCode: cell("subjectCode") || "",
        subjectName: cell("subjectName"),
        program: cell("program") || defaults.program || "",
        yearLevel: cell("yearLevel"),
        section: cell("section"),
        academicYear: cell("academicYear") || defaults.academicYear || "",
        semester: cell("semester") || defaults.semester || "",
      };
      if (!o.subjectCode && !o.subjectName && !o.section) return;            // blank / total rows
      if (!o.yearLevel) o.yearLevel = yearFromSection(o.section);
      // Units are kept per subject code, outside the class rows sent to teacher_import_load.
      var u = unitsValue(cell("units")), code = o.subjectCode.toUpperCase().trim();
      if (u && code) units[code] = u;
      var notes = [];
      var daysText = cell("days"), timeText = cell("time"), startText = cell("start"), endText = cell("end");
      var sched = cell("schedule");
      if (sched && !daysText) {
        if (!/\d/.test(sched)) daysText = sched;                             // days only: "MTH", "TF", "WS"
        else {                                                               // "MWF 7:30-9:00 AM"
          var sm = /^([A-Za-z][A-Za-z ,\/&.]*?)\s+(\d.*)$/.exec(sched);
          if (sm) { daysText = sm[1]; timeText = timeText || sm[2]; }
          else notes.push("Could not read the schedule “" + sched + "”.");
        }
      }
      if (daysText || timeText || startText || endText) {
        var days = parseDays(daysText);
        if (days === null || !days.length) { notes.push("Could not read the days “" + daysText + "”."); o.days = ["?"]; }
        else o.days = days;
        if (timeText) {
          var tr = parseTimeRange(timeText);
          if (tr) { o.start = tr.start; o.end = tr.end; }
          else { notes.push("Could not read the time “" + timeText + "”."); o.start = "?"; o.end = "?"; }
        } else {
          var st = parseTime(startText), en = parseTime(endText);
          if (st && en && st >= en && !readTime(startText).mer && readTime(endText).mer === "P") st = parseTime(startText, "A");
          o.start = st || "?"; o.end = en || "?";
          if (!st) notes.push("Could not read the start time “" + startText + "”.");
          if (!en) notes.push("Could not read the end time “" + endText + "”.");
        }
        var room = cell("room");
        var mode = norm(cell("mode"));
        o.mode = /online|virtual|remote|synchronous|async/.test(mode) || /^(online|zoom|google ?meet|ms ?teams|virtual)$/i.test(room) ? "online" : "room";
        o.location = room;
      }
      if (notes.length) hints[r.line] = notes;
      rows.push(o);
    });
    if (!rows.length) return { error: "The file has a header but no class rows." };
    if (rows.length > 500) return { error: "Upload at most 500 rows at a time." };
    return { rows: rows, hints: hints, units: units,
      missingProgram: rows.filter(function (o) { return !o.program; }).length };
  }

  function currentAcademicYear(now) {
    var d = now || new Date(), y = d.getFullYear();
    return d.getMonth() >= 5 ? y + "-" + (y + 1) : (y - 1) + "-" + y;    // a new academic year starts around June
  }

  /* ---- panel ---------------------------------------------------------------- */
  function panel(ctx) {
    var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
    var api = ExamApp.portalAcademicApi.teacher;
    var R = ExamApp.teacherConfig.routes;
    var reader = ExamApp.adminImportFile;
    var CLASS = { create: "New class", restore: "Restored class", existing: "Existing class", "added-earlier": "Same class as above" };
    var MEET = { add: "Meeting added", same: "Meeting already saved", none: "No meeting in this row" };

    var root = h("div", { class: "stack" });
    var file = h("input", { type: "file", accept: ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", id: "lo-file", class: "t-file-input" });
    var fileErr = h("p", { class: "field__error", hidden: true });
    var ay = T.field({ label: "Academic year", value: currentAcademicYear(), maxlength: 20, placeholder: "2026-2027",
      hint: "Used for rows whose academic year is blank." });
    var sem = T.field({ label: "Semester", type: "select", options: [["1st", "1st semester"], ["2nd", "2nd semester"], ["Summer", "Summer"], ["", "Only from the file"]],
      hint: "Used for rows whose semester is blank." });
    var prog = T.field({ label: "Program", maxlength: 80, placeholder: "e.g. BS Information Technology",
      hint: "Needed when your load out has no Program column. Students join only classes of their own program; you can change it per class in Classes." });
    var sheetField = T.field({ label: "Sheet", type: "select", options: [] });
    sheetField.wrap.hidden = true;
    var formErr = h("div", { class: "alert cut-frame", role: "alert", tabindex: "-1", hidden: true });
    var result = h("div");
    var checkBtn = T.btn("Check file", { small: false, onClick: function () { run(false); } });
    var applyBtn = T.btn("Upload and create classes", { primary: true, small: false, onClick: function () { run(true); } });
    var historyBox = h("div");
    var book = null, mapped = null, requestKey = null;

    root.appendChild(T.section("Upload load out / schedule", h("div", { class: "stack" }, [
      h("p", { class: "text-muted" }, "Upload your own load out as it is — the Excel (.xlsx) or CSV file you already have, no template needed. Each row becomes a class with its meeting; the same subject and section on several rows becomes one class with several meetings. Your classes and schedules are created in Classes and Schedules, and you can edit them there."),
      h("p", { class: "text-muted t-post-codehint" }, "The columns are found by their names, in any order: Subject Code, Subject Name (or Descriptive Title), Section, Schedule (days such as MTH, TF, WS, MWF, TTh — with the time in the same cell or the column next to it, e.g. 10:30 AM - 12:00 NN) and Room (ZOOM or Online means an online class). A Units column, if present, fills in the units shown in My Subjects; other columns are ignored. Press “Check file” first — nothing is created until you press “Upload and create classes”."),
      formErr,
      h("div", { class: "field" }, [h("label", { class: "field__label", for: "lo-file" }, "Load out file"), file,
        h("p", { class: "field__hint" }, "CSV or .xlsx · up to 5 MB · up to 500 rows."), fileErr]),
      sheetField.wrap,
      h("div", { class: "t-form-grid" }, [ay.wrap, sem.wrap, prog.wrap]),
      h("div", { class: "t-row-actions" }, [checkBtn, applyBtn]),
      result,
    ])));
    root.appendChild(T.section("Upload history", historyBox));
    loadHistory();

    function reset() { mapped = null; requestKey = null; result.innerHTML = ""; formErr.hidden = true; prog.input.removeAttribute("aria-invalid"); }
    file.addEventListener("change", function () { book = null; sheetField.wrap.hidden = true; fileErr.hidden = true; reset(); });
    [ay.input, sem.input, prog.input, sheetField.input].forEach(function (i) { i.addEventListener("change", reset); i.addEventListener("input", reset); });

    function localError(msg) { return new ExamApp.ApiError("LOCAL", msg); }

    function readBook() {
      if (book) return Promise.resolve(book);
      var f = file.files[0];
      if (!f) return Promise.reject(localError("Choose your load out file (.csv or .xlsx)."));
      if (!reader) return Promise.reject(localError("The file reader did not load. Reload the page."));
      return reader.read(f).then(function (b) {
        var visible = b.sheets.filter(function (s) { return !s.hidden && s.rows.length; });
        if (!visible.length) throw localError("The file has no rows.");
        book = { fileName: b.fileName, sheets: visible };
        sheetField.input.innerHTML = "";
        visible.forEach(function (s, i) { sheetField.input.appendChild(h("option", { value: String(i) }, s.name)); });
        sheetField.wrap.hidden = visible.length < 2;
        return book;
      }, function (err) { throw localError(ui.errorMessage(err)); });
    }

    function run(apply) {
      formErr.hidden = true; fileErr.hidden = true;
      var btn = apply ? applyBtn : checkBtn;
      ui.setBusy(btn, true, apply ? "Creating…" : "Checking…");
      readBook().then(function (b) {
        if (!mapped) {
          var sheet = b.sheets[+sheetField.input.value || 0];
          var m = mapSheet(sheet.rows, { academicYear: ay.input.value.trim(), semester: sem.input.value, program: prog.input.value.trim() });
          if (m.error) throw localError(m.error);
          if (m.missingProgram) {
            var pe = new ExamApp.ApiError("LOCAL_PROGRAM", "Your load out has no Program column" + (m.missingProgram < m.rows.length ? " for some rows" : "")
              + ". Type the program of these classes in “Program” (for example BS Information Technology), then press the button again.");
            throw pe;
          }
          mapped = m;
        }
        if (apply) requestKey = requestKey || ExamApp.teacherApi.idempotencyKey("load");
        return api.importLoad(mapped.rows, apply, requestKey, b.fileName);
      }).then(function (res) {
        ui.setBusy(btn, false);
        show(res);
        if (res.applied) {
          var c = res.counts;
          T.announce(c.classesNew + " class" + (c.classesNew === 1 ? "" : "es") + " created, " + c.schedulesNew + " meeting" + (c.schedulesNew === 1 ? "" : "s") + " added.");
          var unitItems = Object.keys(mapped.units || {}).map(function (code) { return { subjectId: code, units: mapped.units[code] }; });
          requestKey = null; mapped = null;
          loadHistory();
          if (unitItems.length) saveUnits(unitItems);
        }
      }, function (err) {
        ui.setBusy(btn, false);
        if (err && err.code === "LOCAL") { fileErr.textContent = err.message; fileErr.hidden = false; file.focus(); return; }
        if (err && err.code === "LOCAL_PROGRAM") {
          prog.input.setAttribute("aria-invalid", "true");
          formErr.textContent = err.message; formErr.hidden = false; prog.input.focus();
          return;
        }
        if (T.handleAuth(err)) return;
        if (!ExamApp.teacherApi.isRetryable(err)) requestKey = null;
        T.showError(formErr, err, { title: apply ? "Nothing was created" : "Could not check the file" });
        formErr.hidden = false; formErr.focus();
      });
    }

    // The load out's UNITS column fills in the units shown in My Subjects.
    function saveUnits(items) {
      var note = h("p", { class: "text-muted", role: "status" }, "Saving subject units…");
      result.appendChild(note);
      ExamApp.teacherApi.setSubjectUnits(ctx.token, items).then(function (out) {
        note.textContent = out.saved ? "Units saved for " + out.saved + " subject" + (out.saved === 1 ? "" : "s") + " (see My Subjects)." : "No subject units were saved.";
      }, function (err) {
        note.textContent = "The classes were created, but the subject units were not saved: " + ui.errorMessage(err) + " You can set them in My Subjects.";
      });
    }

    function show(res) {
      var c = res.counts;
      result.innerHTML = "";
      result.appendChild(T.kv(res.applied
        ? [["Classes created", String(c.classesNew)], ["Classes restored", String(c.classesRestored)], ["Meetings added", String(c.schedulesNew)], ["Rows rejected", String(c.rejected)]]
        : [["New classes", String(c.classesNew)], ["Classes to restore", String(c.classesRestored)], ["New meetings", String(c.schedulesNew)], ["Rows rejected", String(c.rejected)]]));
      result.appendChild(T.table([
        { label: "Line", num: true, render: function (r) { return String(r.line); } },
        { label: "Class", render: function (r) {
          return h("div", null, [(r.subjectCode || "?") + " · " + (r.section || "?"), h("p", { class: "t-cell-note" }, r.subjectName || "")]);
        } },
        { label: "Meeting", render: function (r) { return r.scheduleText || "—"; } },
        { label: "Result", render: function (r) {
          if (r.status === "rejected") return T.statusChip("rejected");
          return h("div", null, [CLASS[r.classAction] || r.classAction, h("p", { class: "t-cell-note" }, MEET[r.scheduleAction] || "")]);
        } },
        { label: "Details", render: function (r) {
          var items = (mapped && mapped.hints && mapped.hints[r.line] || []).concat(r.problems || []);
          return items.length ? h("ul", { class: "t-cm-problems" }, items.map(function (x) { return h("li", null, x); })) : "—";
        } },
      ], res.rows, { label: "Load out rows", compact: true }));
      result.appendChild(res.applied
        ? h("p", { class: "t-row-actions" }, [
            h("a", { class: "btn btn--primary btn--sm", href: R.classes }, "Open Classes"),
            h("a", { class: "btn btn--ghost btn--sm", href: R.schedules + "?view=week" }, "Open Schedules"),
            c.rejected ? h("span", { class: "text-muted" }, "Rejected rows were skipped — fix them and upload again.") : null])
        : h("p", { class: "text-muted t-post-codehint" }, "Preview only — nothing has been created. Rows that are rejected will be skipped; press “Upload and create classes” to create the rest."));
    }

    function loadHistory() {
      T.loadRegion(historyBox, "Loading upload history", function () {
        return api.listLoadUploads().then(function (list) {
          historyBox.innerHTML = "";
          if (!list.length) return T.empty(historyBox, "No uploads yet", "Load outs you upload are listed here.");
          historyBox.appendChild(T.table([
            { label: "Uploaded", render: function (u) { return ui.formatDate(u.uploadedAt); } },
            { label: "File", render: function (u) { return u.fileName || "—"; } },
            { label: "Rows", num: true, render: function (u) { return String(u.rows); } },
            { label: "Classes created", num: true, render: function (u) { return String(u.classesNew + (u.classesRestored ? " (+" + u.classesRestored + " restored)" : "")); } },
            { label: "Meetings added", num: true, render: function (u) { return String(u.schedulesNew); } },
            { label: "Rejected", num: true, render: function (u) { return String(u.rejected); } },
          ], list, { label: "Upload history", compact: true }));
        });
      });
    }

    return root;
  }

  ExamApp.teacherLoadOut = Object.freeze({
    panel: panel,
    parseDays: parseDays,
    parseTime: parseTime,
    parseTimeRange: parseTimeRange,
    mapSheet: mapSheet,
    currentAcademicYear: currentAcademicYear,
  });
})(window.ExamApp);
