/* ==========================================================================
   CENTRAL MANAGEMENT — Teacher Masterlist.
   Who may use the Teacher Portal: search / filter; add or edit a teacher;
   import a CSV (check first, then apply — never deletes anyone); export.
   Only teachers with status Active can sign in. Subject assignments and
   portal permissions are not managed here.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui, S = ExamApp.adminShell;
  var acfg = ExamApp.adminConfig, CSV = ExamApp.adminCsv;
  var STATUSES = CSV.TEACHER_STATUSES;
  var DEPARTMENTS = [];
  var HONORIFICS = ["", "Engr.", "Dr.", "Prof.", "Mr.", "Ms.", "Mrs.", "Arch."];

  function statusChip(st) {
    return h("span", { class: "t-status t-status--" + (st === "active" ? "active" : st === "on-leave" ? "pending" : "inactive") }, STATUSES[st] || st);
  }
  function portalChip(p, status) {
    if (status !== "active") return h("span", { class: "t-status t-status--inactive" }, "Cannot sign in");
    if (!p.signedIn) return h("span", { class: "t-status t-status--draft" }, "Not signed in yet");
    return h("span", { class: "t-status t-status--active", title: "Last sign-in " + ui.formatDate(p.lastSignInAt) }, "Signed in");
  }

  S.page("teachers", function (ctx) {
    var state = { q: T.param("q"), status: T.param("status"), department: T.param("department"), page: 1 };
    var departments = DEPARTMENTS.slice();

    ctx.root.appendChild(T.pageHead("Teacher Masterlist",
      "Every teacher who may use the Teacher Portal. A teacher with status Active signs in with their Employee ID and a code sent to the Gmail below — no separate account set-up. Setting a teacher to any other status blocks sign-in immediately; their classes and examinations are kept.",
      [T.btn("Add teacher", { primary: true, onClick: function () { editDialog(null); } }),
       T.btn("Import CSV", { onClick: importDialog }),
       T.btn("Export CSV", { onClick: exportCsv })]));

    var search = h("input", { class: "input", type: "search", placeholder: "Employee ID, name, title, department or Gmail", value: state.q, "aria-label": "Search the teacher masterlist" });
    function select(label, opts, value, key) {
      var s = h("select", { class: "input input--select", "aria-label": label });
      opts.forEach(function (o) { s.appendChild(h("option", { value: o[0] }, o[1])); });
      s.value = value || "";
      s.addEventListener("change", function () { state[key] = s.value; state.page = 1; T.setParam(key, s.value); load(); });
      return s;
    }
    var statusSel = select("Status", [["", "All statuses"]].concat(Object.keys(STATUSES).map(function (k) { return [k, STATUSES[k]]; })), state.status, "status");
    var deptSel = select("Department", [["", "All departments"]].concat(departments.map(function (d) { return [d, d]; })), state.department, "department");
    var timer;
    search.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(function () { state.q = search.value.trim(); state.page = 1; T.setParam("q", state.q); load(); }, 300);
    });
    ctx.root.appendChild(h("div", { class: "a-toolbar" }, [
      h("div", { class: "input-frame cut-frame cut-frame--sm a-toolbar__search" }, search),
      h("div", { class: "input-frame cut-frame cut-frame--sm" }, statusSel),
      h("div", { class: "input-frame cut-frame cut-frame--sm a-toolbar__wide" }, deptSel),
    ]));

    var box = h("div");
    ctx.root.appendChild(box);

    function load() {
      return S.loadRegion(box, "Loading teacher masterlist", function () {
        return ctx.call("listTeachers", { q: state.q, status: state.status, department: state.department, page: state.page }).then(function (res) {
          box.innerHTML = "";
          res.departments.forEach(function (d) {
            if (departments.indexOf(d) === -1) { departments.push(d); deptSel.appendChild(h("option", { value: d }, d)); }
          });
          if (!res.items.length) {
            T.empty(box, "No teachers found", state.q || state.status || state.department ? "No teacher matches these filters." : "The teacher masterlist is empty. Add teachers or import a CSV.");
            return;
          }
          box.appendChild(T.table([
            { label: "Employee ID", cls: "a-nowrap", render: function (t) { return h("button", { type: "button", class: "link-btn", onclick: function () { openTeacher(t.employeeId); } }, t.employeeId); } },
            { label: "Name", render: function (t) { return t.fullName; } },
            { label: "Title", render: function (t) { return t.title; } },
            { label: "Department", render: function (t) { return t.department; } },
            { label: "Status", render: function (t) { return statusChip(t.status); } },
            { label: "Gmail", render: function (t) { return h("span", { class: "a-mono" }, t.email); } },
            { label: "Teacher Portal", render: function (t) { return portalChip(t.portal, t.status); } },
            { label: "", render: function (t) { return T.btn("Edit", { aria: "Edit " + t.fullName, onClick: function () { editById(t.employeeId); } }); } },
          ], res.items, { label: "Teacher masterlist", caption: "Teacher masterlist", compact: true }));
          box.appendChild(T.pager(res, function (p) { state.page = p; load(); }));
        });
      });
    }

    function openTeacher(id) {
      T.setParam("id", id);
      var body = h("div");
      T.dialog({ title: "Teacher record", eyebrow: id, wide: true, body: body, onClose: function () { T.setParam("id", ""); },
        actions: [{ label: "Close" }, { label: "Edit", primary: true, onClick: function () { setTimeout(function () { editById(id); }, 0); } }] });
      S.loadRegion(body, "Loading record", function () {
        return ctx.call("getTeacher", id).then(function (t) {
          body.innerHTML = "";
          body.appendChild(T.kv([
            ["Employee ID", t.employeeId], ["Name", t.fullName], ["Title / position", t.title], ["Department", t.department],
            ["Status", statusChip(t.status)], ["Institutional Gmail", t.email],
            ["Teacher Portal", t.portal.signedIn ? "First sign-in " + ui.formatDate(t.portal.firstSignInAt) + " · last " + ui.formatDate(t.portal.lastSignInAt) : "Has not signed in yet"],
            ["Class masterlists uploaded", t.classMasterlists.length ? t.classMasterlists.join("; ") : "None"],
            ["Last changed", ui.formatDate(t.updatedAt) + " by " + t.updatedBy + " (version " + t.version + ")"],
          ]));
          body.appendChild(h("p", { class: "text-muted" }, "Subject assignments and portal permissions are managed separately (department / registrar) and are not shown here."));
        });
      });
    }

    function editById(id) { ctx.call("getTeacher", id).then(editDialog, function (err) { T.showError(ctx.alert, err); }); }

    function editDialog(t) {
      var create = !t;
      t = t || { employeeId: "", honorific: "Engr.", lastName: "", firstName: "", title: "Instructor I", department: departments[0] || "", status: "active", email: "" };
      var f = {
        employeeId: T.field({ label: "Employee ID", value: t.employeeId, required: true, placeholder: "T-2026-0006", maxlength: 20, hint: create ? "Cannot be changed later." : "Employee IDs cannot be changed." }),
        honorific: T.field({ label: "Honorific", type: "select", value: t.honorific || "", options: HONORIFICS.map(function (x) { return [x, x || "(none)"]; }) }),
        lastName: T.field({ label: "Last name", value: t.lastName, required: true, maxlength: 60 }),
        firstName: T.field({ label: "First name (and middle name)", value: t.firstName, required: true, maxlength: 60 }),
        title: T.field({ label: "Title / position", value: t.title, required: true, maxlength: 60, placeholder: "Instructor I" }),
        department: T.field({ label: "Department", value: t.department, required: true, maxlength: 100, placeholder: "Department of Civil Engineering" }),
        status: T.field({ label: "Employment status", type: "select", value: t.status, options: Object.keys(STATUSES).map(function (k) { return [k, STATUSES[k]]; }),
          hint: "Only Active teachers can sign in to the Teacher Portal." }),
        email: T.field({ label: "Institutional Gmail", type: "email", value: t.email, required: true, maxlength: 120,
          hint: "Sign-in codes are sent here. Must not be used by any other teacher or student." }),
      };
      if (!create) f.employeeId.input.readOnly = true;
      T.dialog({ title: create ? "Add teacher" : "Edit " + t.fullName, eyebrow: "Teacher masterlist", wide: true,
        body: h("div", { class: "t-form-grid" }, Object.keys(f).map(function (k) { return f[k].wrap; })),
        lead: create ? "The teacher can sign in to the Teacher Portal as soon as they are saved with status Active. They start with no subject assignments." : null,
        actions: [{ label: "Cancel" }, { label: create ? "Add teacher" : "Save changes", primary: true, busyLabel: "Saving…", onClick: function () {
          var input = { create: create, baseVersion: create ? null : t.version };
          Object.keys(f).forEach(function (k) { input[k] = f[k].input.value; });
          return ctx.call("saveTeacher", input).then(function (res) {
            T.announce((create ? "Added " : "Saved ") + res.teacher.fullName + ".");
            if (res.warnings.length) ui.showAlert(ctx.alert, { tone: "warning", title: "Saved — please note", message: res.warnings.join(" "), focus: true });
            load();
          });
        } }] });
    }

    function importDialog() {
      var file = h("input", { type: "file", accept: ".csv,text/csv", class: "input", id: "timp-file", "aria-describedby": "timp-hint" });
      var result = h("div", { class: "a-import-result", "aria-live": "polite" });
      var parsed = null, fileName = "", key = null;
      var dlg = T.dialog({ title: "Import teacher masterlist CSV", eyebrow: "Teacher masterlist", xwide: true,
        body: h("div", null, [
          h("p", null, "Columns: " + acfg.teacherCsvColumns.join(", ") + ". Existing teachers (same Employee ID) are updated; new ones are added. Import never deletes anyone — set a status instead."),
          h("div", { class: "field" }, [h("label", { class: "field__label", for: "timp-file" }, "CSV file"),
            h("div", { class: "input-frame cut-frame cut-frame--sm" }, file),
            h("p", { class: "field__hint", id: "timp-hint" }, "Up to " + T.bytes(acfg.importMaxBytes) + ". Check the file first — nothing is saved until you apply it.")]),
          h("p", null, T.btn("Download template", { onClick: template })),
          result,
        ]),
        actions: [{ label: "Close" },
          { label: "Check file", onClick: function () { return readFile().then(function () { return ctx.call("importTeachers", { fileName: fileName, rows: parsed.rows, apply: false }); }).then(function (r) { render(r); return true; }); } },
          { label: "Apply import", primary: true, busyLabel: "Importing…", onClick: function () {
            return readFile().then(function () {
              key = key || ExamApp.adminApi.idempotencyKey("timport");
              return ctx.call("importTeachers", { fileName: fileName, rows: parsed.rows, apply: true, idempotencyKey: key });
            }).then(function (r) { render(r); T.announce("Imported: " + r.added.length + " added, " + r.updated.length + " updated."); load(); return true; });
          } }] });
      file.addEventListener("change", function () { parsed = null; key = null; result.innerHTML = ""; dlg.clearError(); });

      function readFile() {
        if (parsed) return Promise.resolve(parsed);
        var f0 = file.files && file.files[0];
        if (!f0) return Promise.reject(new ExamApp.ApiError("VALIDATION", "Choose a CSV file first."));
        if (f0.size > acfg.importMaxBytes) return Promise.reject(new ExamApp.ApiError("VALIDATION", "The file is larger than " + T.bytes(acfg.importMaxBytes) + "."));
        if (!/\.csv$/i.test(f0.name)) return Promise.reject(new ExamApp.ApiError("VALIDATION", "Choose a .csv file (save the spreadsheet as CSV first)."));
        return f0.text().then(function (text) {
          var p = CSV.parseCsv(text, ["employeeId", "lastName", "firstName", "title", "department", "email"], "teacher");
          if (p.error) throw new ExamApp.ApiError("VALIDATION", p.error + " Download the template to see the expected columns.");
          if (!p.rows.length) throw new ExamApp.ApiError("VALIDATION", "The file has no teacher rows.");
          fileName = f0.name; parsed = p;
          return p;
        });
      }
      function render(res) {
        result.innerHTML = "";
        result.appendChild(h("p", { class: "a-import-summary" }, [
          h("strong", null, res.applied ? "Imported. " : "Check result (nothing saved yet). "),
          res.added.length + " new · " + res.updated.length + " updated · " + res.unchanged + " unchanged · " + res.errors.length + " with problems",
        ]));
        if (res.warnings.length) result.appendChild(h("ul", { class: "notice a-warn-list" }, res.warnings.map(function (w) { return h("li", null, w); })));
        var line = { label: "Line", num: true, render: function (e) { return String(e.line); } };
        var id = { label: "Employee ID", render: function (e) { return e.studentId; } };
        var name = { label: "Name", render: function (e) { return e.fullName; } };
        if (res.errors.length) result.appendChild(T.section("Rows with problems (" + res.errors.length + ") — skipped", T.table([line, id,
          { label: "Problems", render: function (e) { return h("ul", { class: "t-cm-problems" }, e.problems.map(function (p) { return h("li", null, p); })); } },
        ], res.errors, { label: "Rows with problems", compact: true, rowHeader: false })));
        if (res.added.length) result.appendChild(T.section("New teachers (" + res.added.length + ")", T.table([line, id, name], res.added, { label: "New teachers", compact: true, rowHeader: false })));
        if (res.updated.length) result.appendChild(T.section("Updated teachers (" + res.updated.length + ")", T.table([line, id, name,
          { label: "Changes", render: function (e) { return e.fields.join(", "); } }], res.updated, { label: "Updated teachers", compact: true, rowHeader: false })));
      }
    }

    function template() {
      S.download("teacher-masterlist-template.csv", CSV.toCsv(acfg.teacherCsvColumns.slice(),
        [["T-2026-0099", "Engr.", "Dela Rosa", "Carmen", "Instructor I", DEPARTMENTS[0] || "Department of Civil Engineering", "active", "carmen.delarosa@gmail.com"]]));
    }
    function exportCsv() {
      ctx.call("exportTeachers").then(function (res) {
        S.download(res.fileName, res.csv);
        T.announce("Export downloaded. It contains personal data — store it securely.");
      }, function (err) { T.showError(ctx.alert, err); });
    }

    load();
    if (T.param("id")) openTeacher(T.param("id"));
    /* Header quick actions link here with ?action=add|import. */
    var action = T.param("action");
    if (action) { T.setParam("action", ""); if (action === "add") editDialog(null); else if (action === "import") importDialog(); }
  });
})(window.ExamApp);
