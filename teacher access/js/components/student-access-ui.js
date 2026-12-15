/* ==========================================================================
   TEACHER ACCESS — Upload Center → "Student masterlist".

   The teacher uploads their own student list (CSV or Excel .xlsx). Each row
   is a student and the class (Subject Code + Section) they belong to — or
   one class is chosen for the whole file. The DATABASE
   (teacher_import_class_access) matches every row to one of the teacher's
   active classes and gives that student ACCESS: they can then join the
   class with its class code. Students not yet on the masterlist are added
   so they can sign in; existing masterlist records are never changed.
   Preview first ("Check file"), then apply.

   ExamApp.teacherStudentAccess.panel(ctx) -> Element
   Pure helpers (tested): mapStudentSheet, splitName
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ALIASES = {
    studentId: ["studentid", "studentno", "studentnumber", "studentidno", "studentidnumber", "idnumber", "idno", "studno", "id", "usn"],
    lastName: ["lastname", "surname", "familyname"],
    firstName: ["firstname", "givenname"],
    middleName: ["middlename", "middleinitial", "mi", "mname"],
    fullName: ["name", "fullname", "studentname", "completename", "nameofstudent", "studentsname"],
    email: ["gmail", "email", "emailaddress", "gmailaddress", "gmailaccount", "icctemail", "gclassemail"],
    subjectCode: ["subjectcode", "subjcode", "coursecode", "code", "subject"],
    section: ["section", "block", "sectioncode", "class"],
  };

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

  /* "DELA CRUZ, JUAN P." -> { last: "DELA CRUZ", first: "JUAN", middle: "P." }
     "Juan Dela Cruz" (no comma) -> last word is the last name, with a hint. */
  function splitName(full) {
    var s = String(full || "").replace(/\s+/g, " ").trim();
    if (!s) return { last: "", first: "", middle: "", guessed: false };
    var comma = s.indexOf(",");
    if (comma !== -1) {
      var last = s.slice(0, comma).trim(), rest = s.slice(comma + 1).trim().split(" ").filter(Boolean);
      var middle = "";
      if (rest.length > 1 && /^[A-Za-z]{1,2}\.?$/.test(rest[rest.length - 1])) middle = rest.pop();
      return { last: last, first: rest.join(" "), middle: middle, guessed: false };
    }
    var parts = s.split(" ");
    if (parts.length < 2) return { last: s, first: "", middle: "", guessed: true };
    return { last: parts.pop(), first: parts.join(" "), middle: "", guessed: true };
  }

  /* rows: [{ line, cells }] -> { rows: [payload], hints: { line: [text] }, hasClassColumns, error } */
  function mapStudentSheet(sheetRows) {
    var headerAt = -1, map = null;
    for (var i = 0; i < Math.min(sheetRows.length, 15); i++) {
      var m = headerMap(sheetRows[i].cells);
      if (m.studentId != null) { headerAt = i; map = m; break; }
    }
    if (!map) return { error: "Could not find the header row. The file needs a Student ID (or Student No.) column." };
    var rows = [], hints = {};
    sheetRows.slice(headerAt + 1).forEach(function (r) {
      function cell(k) { return map[k] == null ? "" : String(r.cells[map[k]] == null ? "" : r.cells[map[k]]).trim(); }
      var o = { line: r.line, studentId: cell("studentId"), lastName: cell("lastName"), firstName: cell("firstName"),
        middleName: cell("middleName"), email: cell("email").toLowerCase() };
      var full = cell("fullName");
      if (!o.studentId && !o.lastName && !o.firstName && !full && !o.email) return;     // blank row
      if ((!o.lastName || !o.firstName) && full) {
        var n = splitName(full);
        o.lastName = o.lastName || n.last; o.firstName = o.firstName || n.first; o.middleName = o.middleName || n.middle;
        if (n.guessed) (hints[r.line] = hints[r.line] || []).push("The name has no comma, so “" + n.last + "” was read as the last name. Write names as “Last, First” to be sure.");
      }
      if (map.subjectCode != null) o.subjectCode = cell("subjectCode");
      if (map.section != null) o.section = cell("section");
      Object.keys(o).forEach(function (k) { if (o[k] === "" && k !== "studentId") delete o[k]; });
      rows.push(o);
    });
    if (!rows.length) return { error: "The file has a header but no student rows." };
    if (rows.length > 2000) return { error: "Upload at most 2,000 students at a time." };
    return { rows: rows, hints: hints, hasClassColumns: map.subjectCode != null && map.section != null };
  }

  /* ---- panel ---------------------------------------------------------------- */
  function panel(ctx) {
    var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
    var api = ExamApp.portalAcademicApi.teacher;
    var R = ExamApp.teacherConfig.routes;
    var reader = ExamApp.adminImportFile;
    var ACT = { add: "Added to the masterlist · can join", grant: "Can join now", already: "Already had access", rejected: "Rejected" };

    var root = h("div", { class: "stack" });
    var file = h("input", { type: "file", accept: ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", id: "sa-file", class: "t-file-input" });
    var fileErr = h("p", { class: "field__error", hidden: true });
    var classSel = T.field({ label: "Class", type: "select", options: [["", "Loading your classes…"]],
      hint: "“Match by Subject Code and Section” uses those columns of your file, so one file can cover all your classes." });
    var sheetField = T.field({ label: "Sheet", type: "select", options: [] });
    sheetField.wrap.hidden = true;
    var formErr = h("div", { class: "alert cut-frame", role: "alert", tabindex: "-1", hidden: true });
    var result = h("div");
    var checkBtn = T.btn("Check file", { small: false, onClick: function () { run(false); } });
    var applyBtn = T.btn("Upload and give access", { primary: true, small: false, onClick: function () { run(true); } });
    var historyBox = h("div");
    var book = null, mapped = null, requestKey = null;

    root.appendChild(T.section("Upload student masterlist", h("div", { class: "stack" }, [
      h("p", { class: "text-muted" }, "Upload your class list as it is (Excel .xlsx or CSV). Every student on it is given access to their class, so they can join it with the class code. A student who is not on any of your lists sees “Sorry, you don't have access to this class” and can email you to ask for access."),
      h("p", { class: "text-muted t-post-codehint" }, "Columns are found by their names: Student ID (or Student No.), Name (“Last, First”) or Last Name + First Name, Gmail, and — to cover several classes in one file — Subject Code and Section, matching your load out. Students who are not on the school masterlist yet need a Gmail so they can sign in. Press “Check file” first — nothing changes until you press “Upload and give access”."),
      formErr,
      h("div", { class: "field" }, [h("label", { class: "field__label", for: "sa-file" }, "Student masterlist file"), file,
        h("p", { class: "field__hint" }, "CSV or .xlsx · up to 5 MB · up to 2,000 students."), fileErr]),
      sheetField.wrap,
      classSel.wrap,
      h("div", { class: "t-row-actions" }, [checkBtn, applyBtn]),
      result,
    ])));
    root.appendChild(T.section("Upload history", historyBox));
    loadClasses();
    loadHistory();

    function reset() { mapped = null; requestKey = null; result.innerHTML = ""; formErr.hidden = true; }
    file.addEventListener("change", function () { book = null; sheetField.wrap.hidden = true; fileErr.hidden = true; reset(); });
    [classSel.input, sheetField.input].forEach(function (i) { i.addEventListener("change", reset); });

    function loadClasses() {
      api.listClasses().then(function (list) {
        classSel.input.innerHTML = "";
        classSel.input.appendChild(h("option", { value: "" }, "Match by Subject Code and Section (columns in the file)"));
        list.filter(function (c) { return c.classId && c.classStatus === "active" && c.assignmentStatus === "active"; })
          .forEach(function (c) {
            classSel.input.appendChild(h("option", { value: c.classId }, "All rows: " + c.subjectCode + " · " + c.section));
          });
      }, function (err) {
        if (T.handleAuth(err)) return;
        classSel.input.innerHTML = "";
        classSel.input.appendChild(h("option", { value: "" }, "Match by Subject Code and Section (columns in the file)"));
      });
    }

    function localError(msg) { return new ExamApp.ApiError("LOCAL", msg); }

    function readBook() {
      if (book) return Promise.resolve(book);
      var f = file.files[0];
      if (!f) return Promise.reject(localError("Choose your student masterlist file (.csv or .xlsx)."));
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
      var classId = classSel.input.value || null;
      ui.setBusy(btn, true, apply ? "Giving access…" : "Checking…");
      readBook().then(function (b) {
        if (!mapped) {
          var m = mapStudentSheet(b.sheets[+sheetField.input.value || 0].rows);
          if (m.error) throw localError(m.error);
          if (!classId && !m.hasClassColumns) {
            throw localError("Your file has no Subject Code and Section columns. Choose the class these students belong to under “Class”.");
          }
          mapped = m;
        }
        if (apply) requestKey = requestKey || ExamApp.teacherApi.idempotencyKey("access");
        return api.importClassAccess(mapped.rows, classId, apply, requestKey, b.fileName);
      }).then(function (res) {
        ui.setBusy(btn, false);
        show(res);
        if (res.applied) {
          T.announce(res.counts.granted + " student" + (res.counts.granted === 1 ? "" : "s") + " can now join their class.");
          requestKey = null; mapped = null;
          loadHistory();
        }
      }, function (err) {
        ui.setBusy(btn, false);
        if (err && err.code === "LOCAL") { fileErr.textContent = err.message; fileErr.hidden = false; file.focus(); return; }
        if (T.handleAuth(err)) return;
        if (!ExamApp.teacherApi.isRetryable(err)) requestKey = null;
        T.showError(formErr, err, { title: apply ? "Nothing was changed" : "Could not check the file" });
        formErr.hidden = false; formErr.focus();
      });
    }

    function show(res) {
      var c = res.counts;
      result.innerHTML = "";
      result.appendChild(T.kv(res.applied
        ? [["Added to the masterlist", String(c.added)], ["Given access", String(c.granted)], ["Already had access", String(c.already)], ["Rows rejected", String(c.rejected)]]
        : [["New to the masterlist", String(c.add)], ["Will get access", String(c.add + c.grant)], ["Already have access", String(c.already)], ["Rows rejected", String(c.rejected)]]));
      result.appendChild(T.table([
        { label: "Line", num: true, render: function (r) { return String(r.line); } },
        { label: "Student", render: function (r) { return h("div", null, [r.fullName && r.fullName !== ", " ? r.fullName : "—", h("p", { class: "t-cell-note" }, r.studentId || "no Student ID")]); } },
        { label: "Class", render: function (r) { return r.classLabel || "—"; } },
        { label: "Result", render: function (r) { return r.action === "rejected" ? T.statusChip("rejected") : ACT[r.action] || r.action; } },
        { label: "Details", render: function (r) {
          var items = (mapped && mapped.hints && mapped.hints[r.line] || []).concat(r.problems || [], r.notes || []);
          return items.length ? h("ul", { class: "t-cm-problems" }, items.map(function (x) { return h("li", null, x); })) : "—";
        } },
      ], res.rows, { label: "Student rows", compact: true }));
      result.appendChild(res.applied
        ? h("p", { class: "t-row-actions" }, [
            h("a", { class: "btn btn--primary btn--sm", href: R.classes }, "Open Classes"),
            h("span", { class: "text-muted" }, "Share each class's code with its students. " + (c.rejected ? "Rejected rows were skipped — fix them and upload again." : ""))])
        : h("p", { class: "text-muted t-post-codehint" }, "Preview only — nothing has changed. Rejected rows will be skipped; press “Upload and give access” for the rest."));
    }

    function loadHistory() {
      T.loadRegion(historyBox, "Loading upload history", function () {
        return api.listAccessUploads().then(function (list) {
          historyBox.innerHTML = "";
          if (!list.length) return T.empty(historyBox, "No uploads yet", "Student masterlists you upload are listed here.");
          historyBox.appendChild(T.table([
            { label: "Uploaded", render: function (u) { return ui.formatDate(u.uploadedAt); } },
            { label: "File", render: function (u) { return u.fileName || "—"; } },
            { label: "Rows", num: true, render: function (u) { return String(u.rows); } },
            { label: "Added to masterlist", num: true, render: function (u) { return String(u.studentsAdded); } },
            { label: "Given access", num: true, render: function (u) { return String(u.accessGiven); } },
            { label: "Rejected", num: true, render: function (u) { return String(u.rejected); } },
          ], list, { label: "Student masterlist uploads", compact: true }));
        });
      });
    }

    return root;
  }

  ExamApp.teacherStudentAccess = Object.freeze({
    panel: panel,
    mapStudentSheet: mapStudentSheet,
    splitName: splitName,
  });
})(window.ExamApp);
