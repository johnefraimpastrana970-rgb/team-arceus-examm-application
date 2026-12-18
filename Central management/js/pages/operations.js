/* ==========================================================================
   CENTRAL MANAGEMENT — operations modules (live data, 20261227).
   One file, ten pages; each page sets <body data-module="…">:

     admins      Administrative Roles     list, add, turn on / off (guarded, logged)
     classes     Class Management         every teacher's classes (read-only)
     exams       Examination Control      every examination (read-only, no answer keys)
     monitoring  Live Monitoring          open examinations and attempts in progress
     security    Security Center          sign-ins, rate limits, exam warnings, accounts
     incidents   Error & Incident Center  failures across the system
     health      System Health            checks, counts, storage
     backups     Backup & Recovery        how backups work + data exports
     settings    System Configuration     the rules in force (read-only)
     reports     Reports & Analytics      institution-wide figures

   Every number comes from the database (admin_* functions, Super Admin
   only). Nothing here invents data.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, S = ExamApp.adminShell, ui = ExamApp.ui;
  var CSV = ExamApp.adminCsv;
  var R = ExamApp.adminConfig.routes;
  var SEM = { first: "1st sem", second: "2nd sem", summer: "Summer" };
  var EXAM_STATUS = { draft: "Draft", returned: "Draft", pending: "Draft", approved: "Ready to post", published: "Posted", archived: "Archived" };
  var KIND = { "fullscreen-exit": "Left full screen", "tab-hidden": "Switched tab", "window-blur": "Switched window/app",
    "pointer-left": "Mouse left the screen", "split-screen": "Split/resized window", "second-display": "Second display",
    screenshot: "Screenshot key", print: "Printing", "page-left": "Closed/reloaded page",
    copy: "Copy attempt", cut: "Cut attempt", paste: "Paste attempt", drop: "Drag-and-drop attempt", "right-click": "Right-click attempt",
    shortcut: "Restricted shortcut", repeated: "Repeated violations", "session-interrupted": "Session interrupted", "access-denied": "Unauthorized access attempt" };

  function chip(cls, text) { return h("span", { class: "t-status t-status--" + cls }, text); }
  function when(iso) { return iso ? T.dayTime(iso) : "—"; }
  function stat(label, value, note) {
    return h("li", { class: "cr-stat cut-frame" }, [h("span", { class: "cr-stat__value" }, String(value)), h("span", { class: "cr-stat__label" }, label),
      note ? h("span", { class: "cr-stat__note t-cell-note" }, note) : null]);
  }
  function stats(items, label) { return h("ul", { class: "cr-stats", "aria-label": label || "Summary" }, items); }
  function today() { return new Date().toISOString().slice(0, 10); }
  function searchForm(id, placeholder, onSearch) {
    var input = h("input", { class: "input", type: "search", id: id, maxlength: 100, autocomplete: "off", placeholder: placeholder });
    return h("form", { class: "t-row-actions", role: "search", onsubmit: function (e) { e.preventDefault(); onSearch(input.value.trim()); } }, [
      h("label", { class: "visually-hidden", for: id }, placeholder),
      h("div", { class: "input-frame cut-frame cut-frame--sm" }, input),
      T.btn("Search", { submit: true }),
    ]);
  }
  /* Every page of a paged list, for CSV exports. */
  function allPages(ctx, method, opts) {
    var out = [];
    function go(p) {
      return ctx.call(method, Object.assign({}, opts, { page: p, pageSize: 100 })).then(function (res) {
        out = out.concat(res.items);
        return p < res.pages && p < 50 ? go(p + 1) : out;
      });
    }
    return go(1);
  }

  /* ---- Administrative Roles ------------------------------------------------------ */
  function admins(ctx) {
    ctx.root.appendChild(T.pageHead("Administrative Roles", "Super Admins have full access to Central Management. Add a colleague, or turn an account off without deleting it.", [
      T.btn("Add Super Admin", { primary: true, onClick: add }),
    ]));
    var box = h("div");
    ctx.root.appendChild(box);
    ctx.root.appendChild(T.section("How it works", h("ul", { class: "t-ops-notes" }, [
      h("li", null, "A new Super Admin signs in at the Central Management sign-in page with that Gmail and creates their own password. Nobody else ever sees it."),
      h("li", null, "Turning an account off ends its access at once; its activity history is kept. You can turn it on again later."),
      h("li", null, "You cannot turn off your own account, and at least one Super Admin always stays active."),
      h("li", null, "Every change here is recorded in the Audit & Activity Log."),
    ])));

    function load() {
      return S.loadRegion(box, "Loading Super Admins", function () {
        return ctx.call("listAdmins").then(function (list) {
          box.innerHTML = "";
          box.appendChild(T.table([
            { label: "Gmail", render: function (a) { return h("div", null, [a.email, a.isMe ? h("p", { class: "t-cell-note" }, "You") : null]); } },
            { label: "Status", render: function (a) { return a.active ? chip("active", "Active") : chip("archived", "Off"); } },
            { label: "Password", render: function (a) { return a.passwordSet ? "Created" : "Not created yet"; } },
            { label: "Added", render: function (a) { return when(a.createdAt); } },
            { label: "Last sign-in", render: function (a) { return a.lastSignInAt ? T.relative(a.lastSignInAt) : "Never"; } },
            { label: "Actions", render: function (a) {
              if (a.isMe) return "—";
              return T.btn(a.active ? "Turn off" : "Turn on", { danger: a.active, aria: (a.active ? "Turn off " : "Turn on ") + a.email, onClick: function () { toggle(a); } });
            } },
          ], list, { label: "Super Admins", compact: true }));
        });
      });
    }

    function toggle(a) {
      T.confirm({ title: (a.active ? "Turn off " : "Turn on ") + a.email + "?", confirmLabel: a.active ? "Turn off" : "Turn on",
        message: a.active ? "They lose access to Central Management immediately. Their history stays in the activity log." : "They can sign in to Central Management again." })
        .then(function (yes) {
          if (!yes) return;
          ctx.call("setAdminActive", a.email, !a.active).then(function () { T.announce(a.email + (a.active ? " was turned off." : " was turned on.")); load(); },
            function (err) { T.showError(ctx.alert, err, { title: "Not changed" }); });
        });
    }

    function add() {
      var email = T.field({ label: "Gmail address", type: "email", maxlength: 120, placeholder: "name@gmail.com", required: true,
        hint: "@gmail.com or @icct.edu.ph. They create their own password at their first sign-in." });
      T.dialog({ title: "Add a Super Admin", eyebrow: "Administrative Roles", body: email.wrap,
        lead: "This person gets FULL access to every masterlist, class, examination and setting. Add only people your office has approved.",
        actions: [{ label: "Cancel" }, { label: "Add Super Admin", primary: true, busyLabel: "Adding…", onClick: function () {
          var v = email.input.value.trim().toLowerCase();
          ui.setFieldError(email.input, "");
          if (!/^[a-z0-9]([a-z0-9._+-]*[a-z0-9])?@(gmail\.com|icct\.edu\.ph)$/.test(v)) {
            ui.setFieldError(email.input, "Enter a valid @gmail.com or @icct.edu.ph address.");
            return Promise.reject(new ExamApp.ApiError("VALIDATION", "Check the address."));
          }
          return ctx.call("addAdmin", v).then(function () { T.announce(v + " was added. They can now create their password at sign-in."); load(); });
        } }] });
    }
    load();
  }

  /* ---- Class Management ------------------------------------------------------------ */
  function classes(ctx) {
    var status = T.param("status") === "closed" ? "closed" : T.param("status") === "all" ? "" : "active", q = T.param("q"), page = 1;
    ctx.root.appendChild(T.pageHead("Class Management", "Every class of every teacher. Classes come from teaching assignments; to create, approve or close one, use Academic Oversight.", [
      h("a", { class: "btn btn--ghost btn--sm", href: R.academic }, "Academic Oversight"),
      T.btn("Export CSV", { onClick: exportCsv }),
    ]));
    ctx.root.appendChild(T.chips([["active", "Active"], ["closed", "Closed"], ["", "All"]], status, function (v) { status = v; page = 1; T.setParam("status", v || "all"); load(); }, "Class status"));
    ctx.root.appendChild(searchForm("cls-q", "Subject, section, program or teacher", function (v) { q = v; page = 1; T.setParam("q", v); load(); }));
    var box = h("div");
    ctx.root.appendChild(box);

    function load() {
      return S.loadRegion(box, "Loading classes", function () {
        return ctx.call("listAllClasses", { q: q, status: status, page: page }).then(function (res) {
          box.innerHTML = "";
          box.appendChild(h("p", { class: "text-muted" }, res.total + (res.total === 1 ? " class" : " classes")));
          if (!res.items.length) return T.empty(box, "No classes", q ? "Try other words." : "Classes appear when teaching assignments are activated.");
          box.appendChild(T.table([
            { label: "Class", render: function (c) { return h("div", null, [h("strong", null, c.subjectCode + " · " + c.section), h("p", { class: "t-cell-note" }, c.subjectName)]); } },
            { label: "Teacher", render: function (c) { return h("div", null, [c.teacherName, h("p", { class: "t-cell-note" }, c.teacherId)]); } },
            { label: "Program", render: function (c) { return c.program + " · Year " + c.yearLevel; } },
            { label: "Term", render: function (c) { return c.academicYear + " · " + (SEM[c.semester] || c.semester); } },
            { label: "Students", num: true, render: function (c) { return String(c.students); } },
            { label: "Exams", num: true, render: function (c) { return String(c.exams); } },
            { label: "Join code", render: function (c) { return c.codeActive ? "Active" : "None"; } },
            { label: "Status", render: function (c) { return c.status === "active" ? chip("active", "Active") : chip("archived", "Closed"); } },
          ], res.items, { label: "Classes", compact: true }));
          box.appendChild(T.pager(res, function (p) { page = p; load(); }));
        });
      });
    }
    function exportCsv() {
      allPages(ctx, "listAllClasses", { q: q, status: status }).then(function (rows) {
        S.download("classes-" + today() + ".csv", CSV.toCsv(["subject_code", "subject_name", "section", "program", "year_level", "academic_year", "semester",
          "teacher_id", "teacher_name", "students", "exams", "status"], rows.map(function (c) {
          return [c.subjectCode, c.subjectName, c.section, c.program, c.yearLevel, c.academicYear, c.semester, c.teacherId, c.teacherName, c.students, c.exams, c.status];
        })));
        T.announce("Exported " + rows.length + " classes.");
      }, function (err) { T.showError(ctx.alert, err); });
    }
    load();
  }

  /* ---- Examination Control ------------------------------------------------------------ */
  function exams(ctx) {
    var status = T.param("status") || "", q = T.param("q"), page = 1;
    ctx.root.appendChild(T.pageHead("Examination Control", "Every quiz and examination in the institution, with its schedule, activity and security warnings. Answer keys are never shown here.", [
      h("a", { class: "btn btn--ghost btn--sm", href: R.monitoring }, "Live Monitoring"),
      T.btn("Export CSV", { onClick: exportCsv }),
    ]));
    ctx.root.appendChild(T.chips([["", "All"], ["open", "Open now"], ["published", "Posted"], ["approved", "Ready to post"], ["draft", "Drafts"], ["archived", "Archived"]],
      status, function (v) { status = v; page = 1; T.setParam("status", v); load(); }, "Examination status"));
    ctx.root.appendChild(searchForm("exam-q", "Title, type, subject, section or teacher", function (v) { q = v; page = 1; T.setParam("q", v); load(); }));
    var box = h("div");
    ctx.root.appendChild(box);

    function timing(e) {
      if (!e.availableAt || !e.deadline) return h("span", { class: "t-cell-note t-cell-note--warn" }, "Times not set");
      if (e.open) return h("span", null, [h("strong", null, "Open now"), " · closes " + T.relative(e.deadline)]);
      return Date.parse(e.availableAt) > Date.now() ? "Opens " + when(e.availableAt) : "Closed " + when(e.deadline);
    }
    function load() {
      return S.loadRegion(box, "Loading examinations", function () {
        return ctx.call("listAllExams", { q: q, status: status, page: page }).then(function (res) {
          box.innerHTML = "";
          box.appendChild(h("p", { class: "text-muted" }, res.total + (res.total === 1 ? " examination" : " examinations")));
          if (!res.items.length) return T.empty(box, "No examinations", q ? "Try other words." : "Teachers' quizzes and examinations appear here.");
          box.appendChild(T.table([
            { label: "Examination", render: function (e) { return h("div", null, [h("strong", null, e.title || "(untitled)"), h("p", { class: "t-cell-note" }, e.type + " · " + e.questionCount + " questions · " + (e.durationMinutes || "—") + " min")]); } },
            { label: "Class", render: function (e) { return h("div", null, [e.classLabel, h("p", { class: "t-cell-note" }, e.teacherName)]); } },
            { label: "When", render: timing },
            { label: "Taking / done", num: true, render: function (e) { return e.inProgress + " / " + e.submitted; } },
            { label: "Warnings", num: true, render: function (e) { return e.warnings ? h("span", { class: "t-cell-note--warn" }, String(e.warnings)) : "0"; } },
            { label: "Status", render: function (e) { return chip(e.status === "returned" || e.status === "pending" ? "draft" : e.status, EXAM_STATUS[e.status] || e.status); } },
          ], res.items, { label: "Examinations", compact: true }));
          box.appendChild(T.pager(res, function (p) { page = p; load(); }));
        });
      });
    }
    function exportCsv() {
      allPages(ctx, "listAllExams", { q: q, status: status }).then(function (rows) {
        S.download("examinations-" + today() + ".csv", CSV.toCsv(["title", "type", "class", "teacher", "status", "opens", "closes", "questions", "in_progress", "submitted", "warnings", "results_released"],
          rows.map(function (e) { return [e.title, e.type, e.classLabel, e.teacherName, EXAM_STATUS[e.status] || e.status, e.availableAt || "", e.deadline || "", e.questionCount, e.inProgress, e.submitted, e.warnings, e.resultsReleased ? "yes" : "no"]; })));
        T.announce("Exported " + rows.length + " examinations.");
      }, function (err) { T.showError(ctx.alert, err); });
    }
    load();
  }

  /* ---- Live Monitoring ------------------------------------------------------------------- */
  function monitoring(ctx) {
    var auto = true, timer = null, lastAt = h("span", { class: "text-muted", "aria-live": "polite" });
    var toggle = T.btn("Pause updates", { onClick: function () { auto = !auto; toggle.textContent = auto ? "Pause updates" : "Resume updates"; if (auto) load(); } });
    ctx.root.appendChild(T.pageHead("Live Monitoring", "Examinations open right now and every attempt in progress. Updates every 30 seconds.", [
      T.btn("Refresh now", { onClick: function () { load(); } }), toggle,
    ]));
    ctx.root.appendChild(h("p", null, lastAt));
    var box = h("div");
    ctx.root.appendChild(box);

    function left(ms) { if (ms <= 0) return "time up"; var m = Math.floor(ms / 60000); return m >= 60 ? Math.floor(m / 60) + "h " + (m % 60) + "m left" : m + "m left"; }
    function load() {
      clearTimeout(timer);
      var first = !box.childNodes.length;
      var p = ctx.call("getLiveMonitoring").then(function (d) {
        var skew = Date.parse(d.serverNow) - Date.now();
        box.innerHTML = "";
        var attempts = d.attempts || [];
        box.appendChild(stats([
          stat("Open examinations", d.exams.length),
          stat("Students taking an exam", attempts.length),
          stat("Warnings, last 15 min", d.exams.reduce(function (s, e) { return s + e.warnings15m; }, 0)),
          stat("Past their time", attempts.filter(function (a) { return a.overdue; }).length),
        ], "Right now"));
        box.appendChild(T.section("Open examinations", d.exams.length ? T.table([
          { label: "Examination", render: function (e) { return h("div", null, [h("strong", null, e.title), h("p", { class: "t-cell-note" }, e.type + " · " + e.classLabel + " · " + e.teacherName)]); } },
          { label: "Closes", render: function (e) { return e.deadline ? T.relative(e.deadline) : "—"; } },
          { label: "Taking", num: true, render: function (e) { return String(e.inProgress); } },
          { label: "Submitted", num: true, render: function (e) { return e.submitted + " of " + e.enrolled; } },
          { label: "Warnings", num: true, render: function (e) { return e.warnings15m ? h("strong", { class: "t-cell-note--warn" }, e.warnings15m + " new · " + e.warnings) : String(e.warnings); } },
        ], d.exams, { label: "Open examinations", compact: true }) : h("p", { class: "text-muted" }, "No examination is open right now.")));
        box.appendChild(T.section("Attempts in progress", attempts.length ? T.table([
          { label: "Student", render: function (a) { return h("div", null, [a.studentName, h("p", { class: "t-cell-note" }, a.studentId)]); } },
          { label: "Examination", render: function (a) { return h("div", null, [a.examTitle, h("p", { class: "t-cell-note" }, a.classLabel)]); } },
          { label: "Time", render: function (a) { var ms = Date.parse(a.endsAt) - (Date.now() + skew); return a.overdue ? h("span", { class: "t-cell-note--warn" }, "Past its end time") : left(ms); } },
          { label: "Answered", num: true, render: function (a) { return String(a.answered); } },
          { label: "Last saved", render: function (a) { return a.lastSavedAt ? T.relative(a.lastSavedAt) : "Not yet"; } },
          { label: "Warnings", num: true, render: function (a) { return a.warnings ? h("strong", { class: "t-cell-note--warn" }, String(a.warnings)) : "0"; } },
        ], attempts, { label: "Attempts in progress", compact: true }) : h("p", { class: "text-muted" }, "No student is taking an examination right now.")));
        lastAt.textContent = "Updated " + new Date().toLocaleTimeString();
      });
      (first ? S.loadRegion(box, "Loading", function () { return p; }) : p.catch(function (err) { lastAt.textContent = "Update failed: " + ui.errorMessage(err); }))
        .then(schedule, schedule);
    }
    function schedule() { clearTimeout(timer); if (auto) timer = setTimeout(function () { if (document.visibilityState === "visible") load(); else schedule(); }, 30000); }
    load();
  }

  /* ---- Security Center -------------------------------------------------------------------- */
  function security(ctx) {
    ctx.root.appendChild(T.pageHead("Security Center", "Sign-in activity, blocked sign-in attempts, secure-examination warnings and account status.", [
      h("a", { class: "btn btn--ghost btn--sm", href: R.activity }, "Audit & Activity Log"),
      T.btn("Refresh", { onClick: function () { show(view); } }),
    ]));
    /* Two views: the overview, and the examination violation reports
       (js/pages/violation-reports.js), opened with ?view=violations or
       ?violations=<examId> from an appeal. */
    var view = T.param("violations") || T.param("view") === "violations" ? "violations" : "overview", report = null;
    if (ExamApp.adminViolationReports) {
      ctx.root.appendChild(T.chips([["overview", "Overview"], ["violations", "Violation reports"]], view, function (v) { show(v); }, "Security Center views"));
    }
    var box = h("div");
    ctx.root.appendChild(box);
    function show(v) {
      view = v;
      if (report) { report.stop(); report = null; }
      T.setParam("view", v === "violations" ? "violations" : "");
      if (v === "violations" && ExamApp.adminViolationReports) { report = ExamApp.adminViolationReports.mount(ctx, box); return; }
      T.setParam("violations", ""); T.setParam("student", "");
      load();
    }
    function load() {
      return S.loadRegion(box, "Loading security overview", function () {
        return ctx.call("getSecurityOverview").then(function (d) {
          box.innerHTML = "";
          var si = d.signIns24h || {}, st = si.student || {}, te = si.teacher || {};
          box.appendChild(T.section("Sign-ins, last 24 hours", stats([
            stat("Student codes sent", st.started || 0, (st.completed || 0) + " completed"),
            stat("Teacher codes sent", te.started || 0, (te.completed || 0) + " completed"),
            stat("Wrong codes entered", (st.wrongCodes || 0) + (te.wrongCodes || 0)),
            stat("Unknown IDs tried", (st.unknownIds || 0) + (te.unknownIds || 0), "IDs not on a masterlist"),
            stat("Blocked right now", d.rateLimitedNow, "too many tries in 15 min"),
          ], "Sign-ins")));
          box.appendChild(T.section("Central Management, last 7 days", stats([
            stat("Super Admin sign-ins", d.adminSignIns7d),
            stat("Actions not completed", d.adminFailures7d),
            stat("Active Super Admins", d.accounts.superAdminsActive),
          ], "Central Management")));
          var kinds = Object.keys(d.warnings7d || {});
          box.appendChild(T.section("Secure-examination warnings, last 7 days", kinds.length ? h("ul", { class: "t-ops-kinds" }, kinds.sort(function (a, b) { return d.warnings7d[b] - d.warnings7d[a]; })
            .map(function (k) { return h("li", null, [h("strong", null, String(d.warnings7d[k])), " " + (KIND[k] || k)]); }))
            : h("p", { class: "text-muted" }, "No warnings in the last 7 days.")));
          box.appendChild(T.section("Most warnings, last 30 days", d.topWarnings.length ? T.table([
            { label: "Student", render: function (r) { return h("div", null, [r.studentName, h("p", { class: "t-cell-note" }, r.studentId)]); } },
            { label: "Examination", render: function (r) { return r.examTitle; } },
            { label: "Warnings", num: true, render: function (r) { return String(r.warnings); } },
            { label: "Last", render: function (r) { return when(r.lastAt); } },
          ], d.topWarnings, { label: "Most warnings", compact: true }) : h("p", { class: "text-muted" }, "No warnings.")));
          var a = d.accounts;
          box.appendChild(T.section("Accounts", T.kv([
            ["Teachers not active", String(a.teachersNotActive)],
            ["Students not enrolled", String(a.studentsNotEnrolled)],
            ["Sign-in records turned off", String(a.identitiesOff)],
            ["People who have never signed in", String(a.identitiesNeverSignedIn)],
          ])));
          box.appendChild(h("p", { class: "text-muted t-cell-note" }, "A warning means the examination was locked on that student's screen until they returned (left full screen, switched windows, screenshot key…). It is a reason to look, not proof of cheating."));
        });
      });
    }
    show(view);
  }

  /* ---- Error & Incident Center --------------------------------------------------------------- */
  function incidents(ctx) {
    var days = 30, data = null;
    ctx.root.appendChild(T.pageHead("Error & Incident Center", "Things that went wrong anywhere in the system: failed class creation, failed imports, rejected upload rows, actions that did not complete, examinations not closed on time.", [
      T.btn("Export CSV", { onClick: function () {
        if (!data) return;
        S.download("incidents-" + today() + ".csv", CSV.toCsv(["at", "source", "severity", "title", "detail"], data.items.map(function (i) { return [i.at, i.source, i.severity, i.title, i.detail]; })));
      } }),
    ]));
    ctx.root.appendChild(T.chips([["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"]], "30", function (v) { days = +v; load(); }, "Period"));
    var box = h("div");
    ctx.root.appendChild(box);
    var SEV = { high: ["archived", "High"], medium: ["draft", "Medium"], low: ["active", "Low"] };
    function load() {
      return S.loadRegion(box, "Loading incidents", function () {
        return ctx.call("listIncidents", days).then(function (d) {
          data = d;
          box.innerHTML = "";
          if (!d.items.length) return T.empty(box, "No incidents", "Nothing went wrong in the last " + d.days + " days.");
          box.appendChild(stats(["high", "medium", "low"].map(function (s) {
            return stat(SEV[s][1], d.items.filter(function (i) { return i.severity === s; }).length);
          }), "By severity"));
          box.appendChild(T.table([
            { label: "When", render: function (i) { return when(i.at); } },
            { label: "Severity", render: function (i) { var s = SEV[i.severity] || SEV.low; return chip(s[0], s[1]); } },
            { label: "Where", render: function (i) { return i.source; } },
            { label: "What happened", render: function (i) { return h("div", null, [h("strong", null, i.title), h("p", { class: "t-cell-note" }, i.detail || "")]); } },
          ], d.items, { label: "Incidents", compact: true }));
        });
      });
    }
    load();
  }

  /* ---- System Health ---------------------------------------------------------------------- */
  function health(ctx) {
    ctx.root.appendChild(T.pageHead("System Health", "Live checks of the database and storage.", [T.btn("Run checks again", { onClick: function () { load(); } })]));
    var box = h("div");
    ctx.root.appendChild(box);
    function load() {
      return S.loadRegion(box, "Running checks", function () {
        var t0 = Date.now();
        return ctx.call("getSystemHealth").then(function (d) {
          var ms = Date.now() - t0;
          box.innerHTML = "";
          var bad = d.checks.filter(function (c) { return c.problems > 0; });
          box.appendChild(h("div", { class: "notice cut-frame t-ops-health t-ops-health--" + (bad.length ? "warn" : "ok"), role: "status" },
            h("p", null, h("strong", null, bad.length ? bad.length + (bad.length === 1 ? " check needs attention." : " checks need attention.") : "All checks passed."))));
          box.appendChild(T.section("Checks", h("ul", { class: "t-ops-checks" }, d.checks.map(function (c) {
            return h("li", { class: c.problems ? "is-bad" : "is-ok" }, [h("span", { "aria-hidden": "true" }, c.problems ? "!" : "✓"), " " + c.name + (c.problems ? ": " + c.problems + " to look at" : ": OK")]);
          }))));
          box.appendChild(T.section("Database", T.kv([
            ["Response time", ms + " ms"],
            ["Server time", when(d.serverNow)],
            ["PostgreSQL", d.postgres],
            ["Latest database update", d.latestMigration || "—"],
          ])));
          var c = d.counts;
          box.appendChild(T.section("Records", stats([
            stat("Students", c.students), stat("Teachers", c.teachers), stat("Active classes", c.classes),
            stat("Enrollments", c.enrollments), stat("Examinations", c.exams), stat("Taking an exam now", c.attemptsInProgress),
            stat("Announcements", c.announcements),
          ], "Records")));
          box.appendChild(T.section("File storage", d.buckets.length ? T.table([
            { label: "Storage", render: function (b) { return b.name; } },
            { label: "Access", render: function (b) { return b.public ? chip("draft", "Public") : chip("active", "Private"); } },
            { label: "Files", num: true, render: function (b) { return String(b.files); } },
            { label: "Used", num: true, render: function (b) { return T.bytes(+b.bytes || 0); } },
            { label: "Max file size", num: true, render: function (b) { return b.limitBytes ? T.bytes(+b.limitBytes) : "—"; } },
          ], d.buckets, { label: "File storage", compact: true }) : h("p", { class: "text-muted" }, "No storage information.")));
        });
      });
    }
    load();
  }

  /* ---- Backup & Recovery --------------------------------------------------------------------- */
  function backups(ctx) {
    ctx.root.appendChild(T.pageHead("Backup & Recovery", "How the data is protected, and copies you can download now."));
    ctx.root.appendChild(T.section("Automatic backups", h("ul", { class: "t-ops-notes" }, [
      h("li", null, "The database is hosted on Supabase, which backs it up automatically every day. How many days are kept (and whether point-in-time recovery is available) depends on the Supabase plan."),
      h("li", null, "Backups and restores are managed by the project owner in the Supabase Dashboard → Database → Backups. A restore replaces the whole database with the chosen copy, so plan it with the team first."),
      h("li", null, "Uploaded files (exam files, announcement attachments, profile photos) are kept in Supabase Storage."),
      h("li", null, "Records are never deleted by the app: closed classes, archived examinations and turned-off accounts stay in the database."),
    ])));
    var box = h("div", { class: "t-ops-exports" });
    ctx.root.appendChild(T.section("Download a copy now", box));
    function dl(label, note, fn) {
      var b = T.btn(label, { onClick: function () {
        b.disabled = true;
        fn().then(function (n) { T.announce(label + " downloaded" + (n != null ? " (" + n + " rows)." : ".")); }, function (err) { T.showError(ctx.alert, err); })
          .then(function () { b.disabled = false; });
      } });
      box.appendChild(h("div", { class: "t-ops-export" }, [b, h("p", { class: "t-cell-note" }, note)]));
    }
    dl("Student masterlist (CSV)", "Every student record. Recorded in the activity log.", function () {
      return ctx.call("exportMasterlist").then(function (r) { S.download(r.fileName, r.csv); });
    });
    dl("Teacher masterlist (CSV)", "Every teacher record. Recorded in the activity log.", function () {
      return ctx.call("exportTeachers").then(function (r) { S.download(r.fileName, r.csv); });
    });
    dl("Classes (CSV)", "Every class with its teacher, term and counts.", function () {
      return allPages(ctx, "listAllClasses", {}).then(function (rows) {
        S.download("classes-" + today() + ".csv", CSV.toCsv(["subject_code", "subject_name", "section", "program", "year_level", "academic_year", "semester", "teacher_id", "teacher_name", "students", "exams", "status"],
          rows.map(function (c) { return [c.subjectCode, c.subjectName, c.section, c.program, c.yearLevel, c.academicYear, c.semester, c.teacherId, c.teacherName, c.students, c.exams, c.status]; })));
        return rows.length;
      });
    });
    dl("Examinations list (CSV)", "Titles, schedules and counts. Questions and answer keys are not included.", function () {
      return allPages(ctx, "listAllExams", {}).then(function (rows) {
        S.download("examinations-" + today() + ".csv", CSV.toCsv(["title", "type", "class", "teacher", "status", "opens", "closes", "questions", "submitted"],
          rows.map(function (e) { return [e.title, e.type, e.classLabel, e.teacherName, EXAM_STATUS[e.status] || e.status, e.availableAt || "", e.deadline || "", e.questionCount, e.submitted]; })));
        return rows.length;
      });
    });
    ctx.root.appendChild(h("p", { class: "text-muted t-cell-note" }, "Downloaded files contain personal data. Keep them on an approved, private device and delete them when no longer needed."));
  }

  /* ---- System Configuration ----------------------------------------------------------------- */
  function settings(ctx) {
    ctx.root.appendChild(T.pageHead("System Configuration", "The rules currently in force across the portals. They are enforced by the database; changing one is a database update made by the development team."));
    var box = h("div");
    ctx.root.appendChild(box);
    function sec(title, rows) { box.appendChild(T.section(title, T.kv(rows))); }
    sec("Sign-in", [
      ["Students and teachers", "ID + 8-digit code sent to their registered Gmail"],
      ["Code valid for", "5 minutes"],
      ["Code requests", "At most 5 per ID every 15 minutes"],
      ["Super Admins", "Gmail + their own password"],
      ["Allowed e-mail addresses", "@gmail.com and @icct.edu.ph"],
    ]);
    sec("Examinations", [
      ["Types", ExamApp.teacherConfig.exams.types.join(", ")],
      ["Duration", "5 to 300 minutes"],
      ["Attempts", "1 to 5"],
      ["Size", "Up to 200 questions in up to 20 parts"],
      ["Approval", "Not needed — teachers post to their own classes"],
      ["Math subjects", "Multiple choice and typed answer"],
      ["Answer keys", "Never sent to students"],
    ]);
    sec("Secure examination mode", [
      ["Full screen", "Required; leaving it locks the questions"],
      ["Copy, paste, printing", "Blocked"],
      ["Switching windows, screenshot keys, second display", "Lock the questions and count a warning"],
      ["Warnings", "Shown to the teacher (Grades) and here in the Security Center"],
    ]);
    var files = h("div", null, h("p", { class: "text-muted" }, "Loading file limits…"));
    box.appendChild(T.section("Files", files));
    ctx.call("getSystemHealth").then(function (d) {
      files.innerHTML = "";
      files.appendChild(T.kv(d.buckets.map(function (b) { return [b.name, (b.limitBytes ? "Up to " + T.bytes(+b.limitBytes) + " per file" : "No limit set") + " · " + (b.public ? "public" : "private")]; })));
    }, function (err) { files.innerHTML = ""; files.appendChild(h("p", { class: "text-muted" }, "File limits could not be loaded: " + ui.errorMessage(err))); });
  }

  /* ---- Reports & Analytics ----------------------------------------------------------------- */
  function reports(ctx) {
    var data = null;
    ctx.root.appendChild(T.pageHead("Reports & Analytics", "Institution-wide figures from the live records.", [
      T.btn("Export subjects (CSV)", { onClick: function () {
        if (!data) return;
        S.download("subject-report-" + today() + ".csv", CSV.toCsv(["subject_code", "subject_name", "classes", "exams", "submissions", "average_percent"],
          data.bySubject.map(function (s) { return [s.subjectCode, s.subjectName, s.classes, s.exams, s.submissions, s.averagePercent == null ? "" : s.averagePercent]; })));
      } }),
    ]));
    var box = h("div");
    ctx.root.appendChild(box);
    S.loadRegion(box, "Building reports", function () {
      return ctx.call("getReports").then(function (d) {
        data = d;
        box.innerHTML = "";
        var t = d.totals;
        box.appendChild(stats([stat("Students enrolled", t.studentsEnrolled), stat("Active teachers", t.teachersActive), stat("Active classes", t.classesActive),
          stat("Examinations posted", t.examsPosted), stat("Submissions", t.submissions), stat("Security warnings", t.warnings)], "Totals"));
        box.appendChild(T.section("By subject", d.bySubject.length ? T.table([
          { label: "Subject", render: function (s) { return h("div", null, [h("strong", null, s.subjectCode), h("p", { class: "t-cell-note" }, s.subjectName)]); } },
          { label: "Classes", num: true, render: function (s) { return String(s.classes); } },
          { label: "Exams", num: true, render: function (s) { return String(s.exams); } },
          { label: "Submissions", num: true, render: function (s) { return String(s.submissions); } },
          { label: "Average (final grades)", num: true, render: function (s) { return s.averagePercent == null ? "—" : s.averagePercent + "%"; } },
        ], d.bySubject, { label: "By subject", compact: true }) : h("p", { class: "text-muted" }, "No active classes yet.")));
        box.appendChild(h("div", { class: "t-grid-2" }, [
          T.section("Students by program", d.byProgram.length ? T.table([
            { label: "Program", render: function (p) { return p.program; } },
            { label: "Students", num: true, render: function (p) { return String(p.students); } },
          ], d.byProgram, { label: "Students by program", compact: true }) : h("p", { class: "text-muted" }, "No students yet.")),
          T.section("Examinations by status", T.kv(Object.keys(d.examStatus).map(function (k) { return [EXAM_STATUS[k] || k, String(d.examStatus[k])]; }))),
        ]));
        box.appendChild(T.section("Submissions by month (last 12 months)", d.submissionsByMonth.length ? T.table([
          { label: "Month", render: function (m) { return m.month; } },
          { label: "Submissions", num: true, render: function (m) { return String(m.submissions); } },
        ], d.submissionsByMonth, { label: "Submissions by month", compact: true }) : h("p", { class: "text-muted" }, "No submissions yet.")));
        box.appendChild(h("p", { class: "text-muted t-cell-note" }, "Averages use finalized grades only (out of each examination's total points)."));
      });
    });
  }

  var MODULES = { admins: admins, classes: classes, exams: exams, monitoring: monitoring, security: security,
    incidents: incidents, health: health, backups: backups, settings: settings, reports: reports };
  var key = document.body.getAttribute("data-module");
  if (MODULES[key]) S.page(key, MODULES[key]);
})(window.ExamApp);
