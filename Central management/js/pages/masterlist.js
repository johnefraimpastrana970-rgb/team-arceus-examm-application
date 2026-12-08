/* ==========================================================================
   CENTRAL MANAGEMENT — Student Masterlist (the central student masterlist).
   Search / filter / page the registrar's list; add or edit a student;
   import a CSV (check first, then apply — never deletes anyone); export.
   Every change is validated and audited by Supabase database functions.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui, S = ExamApp.adminShell;
  var acfg = ExamApp.adminConfig, CSV = ExamApp.adminCsv;
  var STATUSES = CSV.STATUSES;
  var PROGRAMS = [];

  function statusChip(st) {
    var tone = st === "enrolled" ? "active" : st === "graduated" ? "final" : "inactive";
    return h("span", { class: "t-status t-status--" + tone }, STATUSES[st] || st);
  }
  function accountChip(a) {
    if (!a.activated) return h("span", { class: "t-status t-status--draft" }, "Not signed in yet");
    return h("span", { class: "t-status t-status--active", title: "Activated " + ui.formatDate(a.activatedAt) }, a.via === "central-masterlist" ? "Active (first sign-in)" : "Active (registered)");
  }

  S.page("masterlist", function (ctx) {
    var state = { q: T.param("q"), status: T.param("status"), program: T.param("program"), account: T.param("account"), page: 1 };
    var programs = PROGRAMS.slice();

    ctx.root.appendChild(T.pageHead("Student Masterlist",
      "The registrar's full copy of the student masterlist (central masterlist). A student on this list with status Enrolled can sign in to the Student Portal with their Student ID and a code sent to the Gmail below — no registration. Teachers' class masterlists are checked against it.",
      [T.btn("Add student", { primary: true, onClick: function () { editDialog(null); } }),
       T.btn("Import CSV", { onClick: importDialog }),
       T.btn("Export CSV", { onClick: exportCsv })]));

    /* toolbar */
    var search = h("input", { class: "input", type: "search", placeholder: "Student ID, name, section or Gmail", value: state.q, "aria-label": "Search the masterlist" });
    function select(label, opts, value, key) {
      var s = h("select", { class: "input input--select", "aria-label": label });
      opts.forEach(function (o) { s.appendChild(h("option", { value: o[0] }, o[1])); });
      s.value = value || "";
      s.addEventListener("change", function () { state[key] = s.value; state.page = 1; T.setParam(key, s.value); load(); });
      return s;
    }
    var statusSel = select("Status", [["", "All statuses"]].concat(Object.keys(STATUSES).map(function (k) { return [k, STATUSES[k]]; })), state.status, "status");
    var programSel = select("Program", [["", "All programs"]].concat(programs.map(function (p) { return [p, p]; })), state.program, "program");
    var accountSel = select("Account", [["", "All accounts"], ["activated", "Signed in at least once"], ["not-activated", "Not signed in yet"]], state.account, "account");
    var timer;
    search.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(function () { state.q = search.value.trim(); state.page = 1; T.setParam("q", state.q); load(); }, 300);
    });
    ctx.root.appendChild(h("div", { class: "a-toolbar" }, [
      h("div", { class: "input-frame cut-frame cut-frame--sm a-toolbar__search" }, search),
      h("div", { class: "input-frame cut-frame cut-frame--sm" }, statusSel),
      h("div", { class: "input-frame cut-frame cut-frame--sm" }, programSel),
      h("div", { class: "input-frame cut-frame cut-frame--sm" }, accountSel),
    ]));

    var box = h("div");
    ctx.root.appendChild(box);

    function load() {
      return S.loadRegion(box, "Loading masterlist", function () {
        return ctx.call("listMasterlist", { q: state.q, status: state.status, program: state.program, account: state.account, page: state.page }).then(function (res) {
          box.innerHTML = "";
          // Keep the program filter in step with the programs actually on the list.
          res.programs.forEach(function (p) {
            if (programs.indexOf(p) === -1) { programs.push(p); programSel.appendChild(h("option", { value: p }, p)); }
          });
          if (!res.items.length) {
            T.empty(box, "No students found", state.q || state.status || state.program || state.account ? "No student matches these filters." : "The masterlist is empty. Add students or import a CSV.");
            return;
          }
          box.appendChild(T.table([
            { label: "Student ID", render: function (r) { return h("button", { type: "button", class: "link-btn", onclick: function () { openStudent(r.studentId); } }, r.studentId); } },
            { label: "Name", render: function (r) { return r.fullName; } },
            { label: "Program", render: function (r) { return r.program; } },
            { label: "Year", num: true, render: function (r) { return String(r.yearLevel); } },
            { label: "Section", cls: "a-nowrap", render: function (r) { return r.section; } },
            { label: "Status", render: function (r) { return statusChip(r.status); } },
            { label: "Gmail", render: function (r) { return h("span", { class: "a-mono" }, r.gclassEmail); } },
            { label: "Account", render: function (r) { return accountChip(r.account); } },
            { label: "", render: function (r) { return T.btn("Edit", { aria: "Edit " + r.fullName, onClick: function () { editById(r.studentId); } }); } },
          ], res.items, { label: "Student masterlist", caption: "Student masterlist", compact: true }));
          box.appendChild(T.pager(res, function (p) { state.page = p; load(); }));
        });
      });
    }

    /* ---- student details ------------------------------------------------------ */
    function openStudent(id) {
      T.setParam("id", id);
      var body = h("div");
      var dlg = T.dialog({ title: "Student record", eyebrow: id, wide: true, body: body, onClose: function () { T.setParam("id", ""); },
        actions: [{ label: "Close" }, { label: "Edit", primary: true, onClick: function () { setTimeout(function () { editById(id); }, 0); } }] });
      S.loadRegion(body, "Loading record", function () {
        return ctx.call("getStudent", id).then(function (s) {
          body.innerHTML = "";
          body.appendChild(T.kv([
            ["Student ID", s.studentId], ["Name", s.fullName], ["Program", s.program], ["Year level", String(s.yearLevel)],
            ["Section", s.section], ["Status", statusChip(s.status)], ["Masterlist Gmail", s.gclassEmail],
            ["Student account", accountChip(s.account)],
            ["Class masterlists", s.classMasterlists.length ? s.classMasterlists.join("; ") : "Not on any class masterlist"],
            ["Last changed", ui.formatDate(s.updatedAt) + " by " + s.updatedBy + " (version " + s.version + ")"],
          ]));
          if (s.account.emailDiffers) body.appendChild(h("p", { class: "notice" }, "This student activated their account with a Gmail that differs from the masterlist Gmail. Sign-in uses the account's Gmail; an e-mail change goes through the student's appeal."));
        });
      });
      return dlg;
    }

    function editById(id) {
      ctx.call("getStudent", id).then(editDialog, function (err) { T.showError(ctx.alert, err); });
    }

    /* ---- add / edit ---------------------------------------------------------------- */
    function editDialog(s) {
      var create = !s;
      s = s || { studentId: "", lastName: "", firstName: "", program: programs[0] || "", yearLevel: 1, section: "", status: "enrolled", gclassEmail: "" };
      var f = {
        studentId: T.field({ label: "Student ID", value: s.studentId, required: true, placeholder: "24-10001", maxlength: 20, hint: create ? "Cannot be changed later." : "Student IDs cannot be changed." }),
        lastName: T.field({ label: "Last name", value: s.lastName, required: true, maxlength: 60 }),
        firstName: T.field({ label: "First name (and middle name)", value: s.firstName, required: true, maxlength: 60 }),
        program: T.field({ label: "Program", value: s.program, required: true, maxlength: 80, placeholder: "BS Civil Engineering" }),
        yearLevel: T.field({ label: "Year level", type: "select", value: String(s.yearLevel), options: [1, 2, 3, 4, 5, 6].map(function (n) { return [String(n), String(n)]; }) }),
        section: T.field({ label: "Section", value: s.section, required: true, placeholder: "BSCE - 3A", maxlength: 20 }),
        status: T.field({ label: "Enrollment status", type: "select", value: s.status, options: Object.keys(STATUSES).map(function (k) { return [k, STATUSES[k]]; }),
          hint: "Only Enrolled students can sign in for the first time, join classes or take exams." }),
        gclassEmail: T.field({ label: "Google Classroom Gmail", type: "email", value: s.gclassEmail, required: true, maxlength: 120,
          hint: "The first-time sign-in code is sent here. Must be unique." }),
      };
      if (!create) f.studentId.input.readOnly = true;
      var grid = h("div", { class: "t-form-grid" }, Object.keys(f).map(function (k) { return f[k].wrap; }));
      T.dialog({ title: create ? "Add student" : "Edit " + s.fullName, eyebrow: "Central masterlist", wide: true, body: grid,
        lead: create ? "The student can sign in as soon as they are saved with status Enrolled." : null,
        actions: [{ label: "Cancel" }, { label: create ? "Add student" : "Save changes", primary: true, busyLabel: "Saving…", onClick: function () {
          var input = { create: create, baseVersion: create ? null : s.version };
          Object.keys(f).forEach(function (k) { input[k] = f[k].input.value; });
          return ctx.call("saveStudent", input).then(function (res) {
            T.announce((create ? "Added " : "Saved ") + res.student.fullName + ".");
            if (res.warnings.length) ui.showAlert(ctx.alert, { tone: "warning", title: "Saved — please note", message: res.warnings.join(" "), focus: true });
            load();
          });
        } }] });
    }

    /* ---- import ------------------------------------------------------------------------ */
    function importDialog() {
      var file = h("input", { type: "file", accept: ".csv,text/csv", class: "input", "aria-describedby": "imp-hint" });
      var result = h("div", { class: "a-import-result", "aria-live": "polite" });
      var parsed = null, fileName = "", key = null;
      var body = h("div", null, [
        h("p", null, "Columns: " + acfg.csvColumns.join(", ") + ". Existing students (same Student ID) are updated; new ones are added. Import never deletes anyone — set a status instead."),
        h("div", { class: "field" }, [h("label", { class: "field__label", for: "imp-file" }, "CSV file"),
          h("div", { class: "input-frame cut-frame cut-frame--sm" }, file),
          h("p", { class: "field__hint", id: "imp-hint" }, "Up to " + T.bytes(acfg.importMaxBytes) + " and " + acfg.importMaxRows + " students. Check the file first — nothing is saved until you apply it.")]),
        h("p", null, T.btn("Download template", { onClick: template })),
        result,
      ]);
      file.id = "imp-file";
      var dlg = T.dialog({ title: "Import masterlist CSV", eyebrow: "Central masterlist", xwide: true, body: body,
        actions: [{ label: "Close" },
          { label: "Check file", onClick: function (d) { return readFile(d).then(function () { return preview(d); }).then(function () { return true; }); } },
          { label: "Apply import", primary: true, busyLabel: "Importing…", onClick: function (d) {
            return readFile(d).then(function () {
              key = key || ExamApp.adminApi.idempotencyKey("import");
              return ctx.call("importMasterlist", { fileName: fileName, rows: parsed.rows, apply: true, idempotencyKey: key });
            }).then(function (res) {
              renderResult(res);
              T.announce("Imported: " + res.added.length + " added, " + res.updated.length + " updated.");
              load();
              return true;
            });
          } }] });
      file.addEventListener("change", function () { parsed = null; key = null; result.innerHTML = ""; dlg.clearError(); });

      function readFile() {
        if (parsed) return Promise.resolve(parsed);
        var f0 = file.files && file.files[0];
        if (!f0) return Promise.reject(new ExamApp.ApiError("VALIDATION", "Choose a CSV file first."));
        if (f0.size > acfg.importMaxBytes) return Promise.reject(new ExamApp.ApiError("VALIDATION", "The file is larger than " + T.bytes(acfg.importMaxBytes) + "."));
        if (!/\.csv$/i.test(f0.name)) return Promise.reject(new ExamApp.ApiError("VALIDATION", "Choose a .csv file (save the spreadsheet as CSV first)."));
        return f0.text().then(function (text) {
          var p = CSV.parseCsv(text, ["studentId", "lastName", "firstName", "program", "yearLevel", "section", "email"]);
          if (p.error) throw new ExamApp.ApiError("VALIDATION", p.error + " Download the template to see the expected columns.");
          if (!p.rows.length) throw new ExamApp.ApiError("VALIDATION", "The file has no student rows.");
          fileName = f0.name; parsed = p;
          return p;
        });
      }
      function preview() {
        return ctx.call("importMasterlist", { fileName: fileName, rows: parsed.rows, apply: false }).then(renderResult);
      }
      function renderResult(res) {
        result.innerHTML = "";
        result.appendChild(h("p", { class: "a-import-summary" }, [
          h("strong", null, res.applied ? "Imported. " : "Check result (nothing saved yet). "),
          res.added.length + " new · " + res.updated.length + " updated · " + res.unchanged + " unchanged · " + res.errors.length + " with problems",
        ]));
        if (res.warnings.length) result.appendChild(h("ul", { class: "notice a-warn-list" }, res.warnings.map(function (w) { return h("li", null, w); })));
        if (res.errors.length) result.appendChild(T.section("Rows with problems (" + res.errors.length + ") — skipped", T.table([
          { label: "Line", num: true, render: function (e) { return String(e.line); } },
          { label: "Student ID", render: function (e) { return e.studentId; } },
          { label: "Problems", render: function (e) { return h("ul", { class: "t-cm-problems" }, e.problems.map(function (p) { return h("li", null, p); })); } },
        ], res.errors, { label: "Rows with problems", compact: true, rowHeader: false })));
        if (res.added.length) result.appendChild(T.section("New students (" + res.added.length + ")", T.table([
          { label: "Line", num: true, render: function (e) { return String(e.line); } },
          { label: "Student ID", render: function (e) { return e.studentId; } },
          { label: "Name", render: function (e) { return e.fullName; } },
        ], res.added.slice(0, 200), { label: "New students", compact: true, rowHeader: false })));
        if (res.updated.length) result.appendChild(T.section("Updated students (" + res.updated.length + ")", T.table([
          { label: "Line", num: true, render: function (e) { return String(e.line); } },
          { label: "Student ID", render: function (e) { return e.studentId; } },
          { label: "Name", render: function (e) { return e.fullName; } },
          { label: "Changes", render: function (e) { return e.fields.join(", "); } },
        ], res.updated.slice(0, 200), { label: "Updated students", compact: true, rowHeader: false })));
      }
    }

    function template() {
      S.download("central-masterlist-template.csv", CSV.toCsv(acfg.csvColumns.slice(), [["24-99999", "Dela Cruz", "Juan Miguel", "BS Civil Engineering", 3, "BSCE - 3A", "enrolled", "juan.delacruz@gmail.com"]]));
    }

    function exportCsv() {
      ctx.call("exportMasterlist").then(function (res) {
        S.download(res.fileName, res.csv);
        T.announce("Export downloaded. It contains personal data — store it securely.");
      }, function (err) { T.showError(ctx.alert, err); });
    }

    load();
    if (T.param("id")) openStudent(T.param("id"));
    /* Header quick actions link here with ?action=add|import. */
    var action = T.param("action");
    if (action) { T.setParam("action", ""); if (action === "add") editDialog(null); else if (action === "import") importDialog(); }
  });
})(window.ExamApp);
