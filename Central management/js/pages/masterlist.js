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
       h("a", { class: "btn btn--ghost btn--sm", href: acfg.routes.imports + "?kind=student" }, "Import CSV / Excel"),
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
            ["Student ID", s.studentId], ["Name", s.fullName], ["Middle name", s.middleName], ["Program", s.program], ["Department", s.department],
            ["Year level", String(s.yearLevel)], ["Section", s.section],
            ["Academic year / semester", [s.academicYear, s.semesterLabel].filter(Boolean).join(" · ")],
            ["Status", statusChip(s.status)], ["Masterlist email", s.gclassEmail],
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
      s = s || { studentId: "", lastName: "", firstName: "", middleName: "", program: programs[0] || "", department: "", yearLevel: 1, section: "",
                 academicYear: "", semester: "", status: "enrolled", gclassEmail: "" };
      var f = {
        studentId: T.field({ label: "Student ID", value: s.studentId, required: true, placeholder: "24-10001", maxlength: 20, hint: create ? "Cannot be changed later." : "Student IDs cannot be changed." }),
        lastName: T.field({ label: "Last name", value: s.lastName, required: true, maxlength: 60 }),
        firstName: T.field({ label: "First name", value: s.firstName, required: true, maxlength: 60 }),
        middleName: T.field({ label: "Middle name", value: s.middleName || "", maxlength: 60, hint: "Optional." }),
        program: T.field({ label: "Program", value: s.program, required: true, maxlength: 80, placeholder: "BS Civil Engineering" }),
        department: T.field({ label: "Department", value: s.department || "", maxlength: 100, placeholder: "Department of Civil Engineering", hint: "Optional." }),
        yearLevel: T.field({ label: "Year level", type: "select", value: String(s.yearLevel), options: [1, 2, 3, 4, 5, 6].map(function (n) { return [String(n), String(n)]; }) }),
        section: T.field({ label: "Section", value: s.section, required: true, placeholder: "e.g. BSCE - 3A", maxlength: 40, hint: "Any text, saved exactly as typed (up to 40 characters)." }),
        academicYear: T.field({ label: "Academic year", value: s.academicYear || "", maxlength: 12, placeholder: "2026-2027", hint: "Optional." }),
        semester: T.field({ label: "Semester", type: "select", value: s.semester || "", options: [["", "(not set)"], ["first", "1st semester"], ["second", "2nd semester"], ["summer", "Summer"]] }),
        status: T.field({ label: "Enrollment status", type: "select", value: s.status, options: Object.keys(STATUSES).map(function (k) { return [k, STATUSES[k]]; }),
          hint: "Only Enrolled students can sign in for the first time, join classes or take exams." }),
        gclassEmail: T.field({ label: "Email", type: "email", value: s.gclassEmail, required: true, maxlength: 120,
          hint: "An @gmail.com or @icct.edu.ph address. The first-time sign-in code is sent here. Must be unique." }),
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
    if (action) { T.setParam("action", ""); if (action === "add") editDialog(null); else if (action === "import") window.location.replace(acfg.routes.imports + "?kind=student"); }
  });
})(window.ExamApp);
