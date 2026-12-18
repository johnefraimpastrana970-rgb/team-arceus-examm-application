/* ==========================================================================
   CENTRAL MANAGEMENT — Appeal Management (appeals.html).
     ?view=<list>        every student and teacher appeal, with figures and filters
     ?ref=<reference>    one appeal: conversation, investigation, records, history
     ?view=categories    the problem categories shown in both portals
     ?view=related, ?view=reports, ?incident=, ?related=    js/pages/appeals-monitor.js
   The server decides what is possible (appeal.can). Every response is stored
   as a message in the appeal. Approving an appeal changes no grade or
   enrollment: corrections are made in their own modules.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, S = ExamApp.adminShell, ui = ExamApp.ui, api = ExamApp.adminApi;
  var PAGE = ExamApp.adminConfig.routes.requests;
  var STATUS = Object.assign({}, T.STATUS, { escalated: "Escalated", "awaiting-teacher": "Waiting for teacher" });
  var STATUS_KEYS = ["submitted", "under-teacher-review", "escalated", "under-investigation", "awaiting-student", "awaiting-teacher", "awaiting-admin",
                     "approved", "rejected", "resolved", "reopened"];
  var KIND = { individual: "Individual", group: "Group", section: "Section", teacher: "Teacher" };
  var VERIFICATION = { verified: "Verified", "partially-verified": "Partially verified", unverified: "Unverified", duplicate: "Duplicate report",
                       "no-issue": "No issue found", "further-investigation": "Needs more investigation" };
  var AU = ExamApp.makeAppealUI({ api: api, checkFile: ExamApp.checkAdminAppealFile, status: STATUS,
    tags: { teacher_note: "Teacher's internal note", admin_note: "Super Admins only", student_admin: "Student and Super Admin", teacher_admin: "Teacher and Super Admin" } });

  var QUEUES = [["action", "Needs action"], ["waiting", "Waiting for a reply"], ["closed", "Closed"]];
  // [label, count key, filter]
  var FIGURES = [
    ["All appeals", "all", { view: "all" }], ["Open", "open", { view: "open" }], ["New", "submitted", { view: "all", status: "submitted" }],
    ["With teachers", "teachers", { view: "teachers" }], ["Escalated", "escalated", { view: "all", status: "escalated" }],
    ["Overdue", "overdue", { view: "overdue" }], ["Reopened", "reopened", { view: "all", status: "reopened" }],
    ["Resolved", "resolved", { view: "all", status: "resolved" }], ["Group", "group", { view: "all", kind: "group" }],
    ["Section", "section", { view: "all", kind: "section" }], ["From teachers", "teacher", { view: "all", kind: "teacher" }],
  ];
  var VIEWS = ["action", "waiting", "teachers", "overdue", "open", "closed", "all"];

  // when: the permission in appeal.can; to: the recipient can be chosen
  var RESPONSES = [
    { key: "take-over", when: "takeOver", label: "Take over from the teacher", field: "Why are you taking over?", button: "Take over", done: "You are now handling this appeal.", min: 20,
      hint: "The student and the teacher read this.", confirm: "From then on only a Super Admin can decide and close this appeal." },
    { key: "message", when: "respond", to: true, label: "Reply", field: "Your reply", button: "Send reply", done: "Reply sent." },
    { key: "info-request", when: "decide", to: true, label: "Ask for information", field: "What do you need?", button: "Send request", done: "Request sent.", hint: "The appeal waits for the answer." },
    { key: "acknowledgment", when: "respond", to: true, label: "Confirm that it was received", field: "Your message", button: "Send", done: "Confirmation sent." },
    { key: "under-investigation", when: "decide", to: true, label: "Say that it is being investigated", field: "Your message", button: "Send", done: "Update sent." },
    { key: "decision", when: "respond", label: "Send an administrative decision", field: "The decision", button: "Send decision", done: "Decision sent.", hint: "The appeal stays open until you approve, reject or resolve it." },
    { key: "approved", when: "decide", label: "Approve", field: "Why is it approved?", button: "Approve appeal", done: "Appeal approved.", min: 20,
      hint: "Everyone in the appeal reads this.", confirm: "This does not change any grade or record. Make the correction in its own module, then resolve the appeal." },
    { key: "rejected", when: "decide", label: "Reject", field: "Why is it rejected?", button: "Reject appeal", done: "Appeal rejected.", min: 20, closes: true,
      hint: "Everyone in the appeal reads this. It needs a finished investigation.", confirm: "The appeal closes. A Super Admin can reopen it." },
    { key: "resolved", when: "respond", label: "Resolve and close", field: "How was it resolved?", button: "Resolve appeal", done: "Appeal resolved.", closes: true,
      hint: "Everyone in the appeal reads this.", confirm: "The appeal closes. A Super Admin can reopen it." },
    { key: "reopened", when: "reopen", label: "Reopen", field: "Why is it reopened?", button: "Reopen appeal", done: "Appeal reopened.", min: 20,
      hint: "Everyone in the appeal reads this.", confirm: "From then on only a Super Admin can decide and close this appeal." },
    { key: "keep-closed", when: "keepClosed", label: "Keep it closed", field: "Why does it stay closed?", button: "Send answer", done: "Answer sent.", min: 20, closes: true, hint: "Everyone in the appeal reads this." },
    { key: "note", label: "Add an internal note", field: "Your note", button: "Save note", done: "Note saved.", hint: "Only Super Admins can read this." },
  ];
  var FINDINGS = [
    ["reported", "What was reported?"], ["informationVerified", "What information was verified?"], ["recordsChecked", "Which records were checked?"],
    ["relatedFound", "Were related appeals found?"], ["findings", "Findings"], ["decision", "What was decided?"], ["recommendedAction", "Recommended action"],
  ];

  function chip(status) { return h("span", { class: "t-status t-status--" + status }, STATUS[status] || status); }
  function refUrl(ref) { return PAGE + "?ref=" + encodeURIComponent(ref); }
  function classText(a) { return [a.subjectCode, a.section].filter(Boolean).join(" · ") || a.unverifiedClass || ""; }
  function termText(v) { return [v.academicYear, AU.TERM[v.semester] || v.semester].filter(Boolean).join(" · "); }
  function who(p) { return p ? p.name + " · " + p.no : ""; }
  function block(title, body) { return h("section", { class: "apl-block" }, [h("h2", null, title), body]); }

  S.page("requests", function (ctx) {
    var listView = h("div"), detailView = h("div", { hidden: true }), catView = h("div", { hidden: true }), monitorView = h("div", { hidden: true });
    T.append(ctx.root, [listView, detailView, catView, monitorView]);
    var turn = 0;                                        // an older answer never replaces a newer view

    function show(view) {
      turn++;
      [listView, detailView, catView, monitorView].forEach(function (v) { v.hidden = v !== view; });
      ui.hideAlert(ctx.alert);
      return turn;
    }
    function failed(err) { T.showError(ctx.alert, err); }
    function go(e, url) {                                // plain clicks stay on the page
      if (e.ctrlKey || e.metaKey || e.shiftKey) return false;
      e.preventDefault();
      history.pushState(null, "", url);
      return true;
    }

    /* ==================================================================== *
     * A. The list
     * ==================================================================== */
    var f = { view: "action", page: 1 }, filtersLoaded = false, timer;
    var figures = h("ul", { class: "cr-stats apl-figures", "aria-label": "Figures" }), queues = h("div"), results = h("div", { "aria-live": "polite" });
    var search = T.field({ label: "Search", type: "search", maxlength: 100, placeholder: "Reference, name, number, subject or words" });
    var SELECTS = [["status", "Status"], ["kind", "Kind"], ["category", "Category"], ["subject", "Subject"], ["section", "Section"], ["program", "Program"],
                   ["yearLevel", "Year level"], ["teacher", "Teacher"], ["term", "Term"], ["handledBy", "Handled by"]];
    var OPTIONS = {
      status: STATUS_KEYS.map(function (k) { return [k, STATUS[k]]; }),
      kind: Object.keys(KIND).map(function (k) { return [k, KIND[k]]; }),
      yearLevel: ["1", "2", "3", "4", "5"].map(function (y) { return [y, "Year " + y]; }),
      handledBy: [["me", "Me"], ["nobody", "Nobody yet"]],
    };
    var inputs = {}, more = h("div", { class: "t-filters" });
    SELECTS.forEach(function (s) {
      var x = T.field({ label: s[1], type: "select", options: [["", "Any"]].concat(OPTIONS[s[0]] || []) });
      inputs[s[0]] = x.input;
      x.input.addEventListener("change", function () {
        f[s[0]] = x.input.value;
        if (s[0] === "status" && x.input.value) f.view = "all";        // a status can be in any list
        f.page = 1; load();
      });
      more.appendChild(x.wrap);
    });
    [["from", "Sent from"], ["to", "Sent until"]].forEach(function (d) {
      var x = T.field({ label: d[1], type: "date" });
      inputs[d[0]] = x.input;
      x.input.addEventListener("change", function () { f[d[0]] = x.input.value; f.page = 1; load(); });
      more.appendChild(x.wrap);
    });
    more.appendChild(h("div", { class: "form-actions" }, T.btn("Clear filters", { onClick: function () { pick({ view: f.view }); } })));
    var details = h("details", { class: "apl-more" }, [h("summary", null, "More filters"), more]);
    details.addEventListener("toggle", function () { if (details.open) loadFilters(); });
    search.input.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(function () { f.q = search.input.value.trim(); f.page = 1; load(); }, 300); });
    T.append(listView, [
      T.pageHead("Appeal Management", "Appeals from students and teachers.", [
        T.btn("Related problems", { onClick: function () { history.pushState(null, "", PAGE + "?view=related"); monitor.related("suggestions"); } }),
        T.btn("Reports", { onClick: function () { history.pushState(null, "", PAGE + "?view=reports"); monitor.reports(); } }), T.btn("Categories", { onClick: function () { history.pushState(null, "", PAGE + "?view=categories"); categories(); } })]),
      queues, figures, search.wrap, details, results]);

    function pick(next) {
      f = Object.assign({ page: 1 }, next);
      search.input.value = f.q || "";
      Object.keys(inputs).forEach(function (k) { inputs[k].value = f[k] || ""; });
      if (Object.keys(inputs).some(function (k) { return f[k] && k !== "status" && k !== "kind"; })) details.open = true;   // the filters in use are visible
      load();
    }
    function same(x) { return f.view === x.view && (f.status || "") === (x.status || "") && (f.kind || "") === (x.kind || ""); }

    function loadFilters() {
      if (filtersLoaded) return;
      filtersLoaded = true;
      ctx.call("getAppealFilters").then(function (r) {
        function fill(key, list) {
          inputs[key].innerHTML = "";
          [["", "Any"]].concat(list).forEach(function (o) { inputs[key].appendChild(h("option", { value: o[0] }, o[1])); });
          inputs[key].value = f[key] || "";
        }
        fill("category", r.categories.map(function (c) { return [c.key, c.label + (c.audience === "teacher" ? " (teacher)" : "")]; }));
        fill("subject", r.subjects.map(function (s) { return [s.code, s.code + " · " + s.name]; }));
        fill("section", r.sections.map(function (s) { return [s, s]; }));
        fill("program", r.programs.map(function (s) { return [s, s]; }));
        fill("teacher", r.teachers.map(function (t) { return [t.no, t.name]; }));
        fill("term", r.terms.map(function (t) { return [t.academicYear + "|" + t.semester, termText(t)]; }));
      }, function (err) { filtersLoaded = false; details.open = false; failed(err); });
    }

    function renderCounts(c) {
      var had = document.activeElement && (figures.contains(document.activeElement) || queues.contains(document.activeElement)) ? document.activeElement.dataset.key : "";
      figures.innerHTML = ""; queues.innerHTML = "";
      FIGURES.forEach(function (x) {
        var late = x[1] === "overdue" && c && c.overdue;
        figures.appendChild(h("li", null, h("a", { class: "cr-stat cut-frame" + (late ? " apl-late" : ""), href: PAGE + "?" + new URLSearchParams(x[2]), "aria-current": same(x[2]) ? "true" : null, dataset: { key: x[1] },
          onclick: function (e) { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); pick(x[2]); } },
          [h("span", { class: "cr-stat__value" }, c ? String(c[x[1]]) : "–"), h("span", { class: "cr-stat__label" }, x[0])])));
      });
      var group = T.chips(QUEUES.map(function (q) { return [q[0], q[1] + (c ? " (" + c[q[0]] + ")" : "")]; }), f.status || f.kind ? "" : f.view, function (v) { pick({ view: v }); }, "Work lists");
      Array.prototype.forEach.call(group.children, function (b, i) { b.dataset.key = "q-" + QUEUES[i][0]; });
      queues.appendChild(group);
      if (had) { var again = listView.querySelector('[data-key="' + had + '"]'); if (again) again.focus(); }
    }

    var asked = 0;
    function load() {
      var mine = ++asked;
      return S.loadRegion(results, "Loading appeals", function () {
        return ctx.call("listAppeals", f).then(function (r) {
          if (mine !== asked) return;
          renderCounts(r.counts);
          results.innerHTML = "";
          if (!r.items.length) {
            var narrowed = Object.keys(f).some(function (k) { return k !== "view" && k !== "page" && f[k]; });
            if (narrowed) return T.empty(results, "No match", "Change the search or the filters.");
            return T.empty(results, f.view === "action" ? "Nothing needs your action" : "No appeals here", f.view === "action" ? "New and escalated appeals appear here." : "");
          }
          results.appendChild(table(r.items, "Appeals"));
          results.appendChild(T.pager(r, function (p) { f.page = p; load(); }));
        });
      });
    }
    function refLink(a) {
      return h("a", { class: "a-nowrap", href: refUrl(a.reference), onclick: function (e) { if (go(e, refUrl(a.reference))) open(a.reference); } }, a.reference);
    }
    // select(row): an optional checkbox before the reference
    function table(rows, label, select) {
      function cell(main, note, warn) { return h("div", null, [main, note ? h("p", { class: "t-cell-note" + (warn ? " t-cell-note--warn" : "") }, note) : null]); }
      return T.table([
        { label: "Reference", render: function (a) { return cell(select ? h("span", { class: "apl-pick" }, [select(a), refLink(a)]) : refLink(a), T.relative(a.submittedAt)); } },
        { label: "From", render: function (a) { return cell(a.from.name, a.from.no + (a.kind === "individual" ? "" : " · " + KIND[a.kind] + (a.confirmedCount ? ", " + a.confirmedCount + " confirmed" : ""))); } },
        { label: "Problem", cls: "apl-cell", render: function (a) { return cell(a.categoryLabel, a.summary || a.excerpt); } },
        { label: "Class", render: function (a) { return a.subjectCode ? cell(a.subjectCode, a.section) : classText(a) || "—"; } },
        { label: "Status", render: function (a) {
          return cell(chip(a.status), a.reopenRequestedAt ? "Asked to reopen" : a.overdue ? "Overdue" : a.dueAt && STATUS_OPEN[a.status] ? "Due " + T.relative(a.dueAt) : "", a.overdue || a.reopenRequestedAt);
        } },
        { label: "Handled by", render: function (a) { return a.withAdmin ? a.assignedAdmin || "Nobody yet" : a.teacher ? a.teacher.name : "—"; } },
      ], rows, { label: label, compact: true });
    }
    var STATUS_OPEN = { submitted: 1, "under-teacher-review": 1, escalated: 1, "under-investigation": 1, "awaiting-admin": 1, reopened: 1 };

    function showList() { show(listView); return load(); }
    function backBtn() { return T.btn("Back to appeals", { onClick: function () { history.pushState(null, "", PAGE); showList(); listView.querySelector("h1").focus(); } }); }

    /* ==================================================================== *
     * B. One appeal
     * ==================================================================== */
    var drafts = {};                                     // unsent text per appeal; survives a refresh of the page part
    var tab = "conversation";

    function open(ref) {
      var mine = show(detailView);
      tab = "conversation";
      window.scrollTo(0, 0);
      return S.loadRegion(detailView, "Loading the appeal", function () {
        return ctx.call("getAppeal", ref).then(function (a) {
          if (mine !== turn) return;
          render(a);
          detailView.querySelector("h1").focus();
        }, function (err) {
          if (mine !== turn) return;
          if (!err || err.code !== "NOT_FOUND") throw err;
          T.empty(detailView, "Appeal not found", "Check the reference.");
          detailView.appendChild(backBtn());
        });
      });
    }
    function refresh(ref) { return ctx.call("getAppeal", ref).then(function (a) { render(a); return a; }); }

    function render(a) {
      var d = drafts[a.reference] = drafts[a.reference] || {}, s = a.from, teacherOwn = a.kind === "teacher";
      var assign = a.can.respond ? T.btn("Assign", { onClick: function () { assignDialog(a); } }) : null;
      detailView.innerHTML = "";
      detailView.appendChild(T.pageHead(a.summary || a.categoryLabel, null, [assign, backBtn()].filter(Boolean)));
      detailView.querySelector(".t-page-head__text").appendChild(h("p", { class: "page-head__sub" }, [a.reference + "  ", chip(a.status)]));
      if (a.reopenRequestedAt) detailView.appendChild(h("p", { class: "notice cut-frame" }, (teacherOwn ? "The teacher" : "The student") + " asked to reopen this on " + ui.formatDate(a.reopenRequestedAt) + ". The reason is in the conversation."));

      var recordsBox = h("div"), recordsLoaded = false;
      var panels = {
        conversation: h("div", null, [AU.thread(ctx.token, a, { who: s.name, mine: false }, function (m) { return m.role === "admin" ? "Super Admin " + m.author : m.author || "System"; }), respondForm(a, d)]),
        investigation: investigation(a, d),
        records: recordsBox,
        history: historyPanel(a),
      };
      function select(v) {
        tab = v;
        Object.keys(panels).forEach(function (k) { panels[k].hidden = k !== v; });
        if (v === "records" && !recordsLoaded) { recordsLoaded = true; records(a, recordsBox); }
      }
      var tabs = T.chips([["conversation", "Conversation"], ["investigation", "Investigation" + (a.verification ? " (" + VERIFICATION[a.verification] + ")" : "")], ["records", "Records"], ["history", "History"]],
        tab, select, "Parts of this appeal");
      select(tab);

      var side = h("div", { class: "apl-detail__side" }, [
        AU.facts(teacherOwn ? "Teacher" : "Student", [["Name", s.name], ["Number", s.no], ["Program", a.program ? a.program + (a.yearLevel ? " · Year " + a.yearLevel : "") : ""],
          ["E-mail", a.contactEmail], ["Prefers", { email: "E-mail", "in-person": "Meeting in person", portal: "Messages here" }[a.contactMethod]]]),
        AU.facts("Appeal", [["Problem", a.categoryLabel], ["Affects", teacherOwn ? "" : KIND[a.kind] + (a.confirmedCount ? " · " + a.confirmedCount + " confirmed" : "")],
          ["Class", [a.subjectCode, a.subjectName, a.section].filter(Boolean).join(" · ")], ["Class, as typed", a.unverifiedClass ? a.unverifiedClass + " (not verified)" : ""],
          ["Examination", a.examTitle], ["Student number", a.aboutStudentNo], ["Term", AU.term(a)], ["Happened on", AU.dateOnly(a.incidentDate)], ["Asks for", a.requestedAction],
          ["Previous code", a.legacyReference]]),
        teacherOwn ? null : AU.events(function () { return api.getAppealViolations(ctx.token, a.reference); },
          function (v) { return ExamApp.adminConfig.routes.security ? ExamApp.adminConfig.routes.security + "?violations=" + encodeURIComponent(v.examId) + "&student=" + encodeURIComponent(v.studentId) : ""; }),
        AU.facts("Handling", [["Handled by", a.withAdmin ? a.assignedAdmin || "Nobody yet" : "The teacher"], ["Teacher", teacherOwn ? "" : who(a.teacher) || "None"],
          ["Answer by", a.dueAt ? ui.formatDate(a.dueAt) + (a.overdue ? " (overdue)" : "") : ""], ["Sent", ui.formatDate(a.submittedAt)], ["Closed", a.resolvedAt ? ui.formatDate(a.resolvedAt) : ""]]),
        monitor.side(a, function () { refresh(a.reference).catch(failed); }),
        a.participants ? h("div", null, [h("h2", null, "Students"), h("ul", { class: "apl-people" }, a.participants.map(function (p) {
          return h("li", null, [h("span", null, p.name + " · " + p.studentNo + (p.representative ? " (representative)" : "")),
            h("span", { class: "text-muted" }, { confirmed: "Confirmed", declined: "Not affected", invited: "Not answered" }[p.state])]);
        }))]) : null,
      ]);
      detailView.appendChild(tabs);
      detailView.appendChild(h("div", { class: "apl-detail" }, [h("div", null, Object.keys(panels).map(function (k) { return panels[k]; })), side]));
    }

    // After a conflict: show what changed, keep what was written.
    function conflict(a, err, text) {
      return refresh(a.reference).then(function () { failed({ code: err.code, message: text }); }, failed);
    }

    /* ---- respond ---- */
    function respondForm(a, d) {
      var list = RESPONSES.filter(function (x) { return !x.when || a.can[x.when]; }), byKey = {};
      list.forEach(function (x) { byKey[x.key] = x; });
      var group = a.kind === "group" || a.kind === "section", teacherOwn = a.kind === "teacher";
      var everyone = teacherOwn ? "The teacher" : (group ? "Every student who confirmed" : "The student") + (a.teacher ? " and " + a.teacher.name : "");
      var recipients = [["both", everyone]];
      if (!teacherOwn && (group || a.teacher)) recipients.push(["student", group ? "Only the representative" : "Only the student"]);
      if (!teacherOwn && a.teacher) recipients.push(["teacher", "Only the teacher"]);

      var saved = d.respond || {}, first = a.can.keepClosed ? "reopened" : a.can.respond ? "message" : "note";
      var what = T.field({ label: "What do you want to do?", type: "select", options: list.map(function (x) { return [x.key, x.label]; }), value: byKey[saved.type] ? saved.type : first });
      var to = T.field({ label: "Who can read it?", type: "select", options: recipients, value: recipients.some(function (r) { return r[0] === saved.to; }) ? saved.to : "both" });
      var text = T.field({ label: "Your reply", type: "textarea", rows: 5, maxlength: 4000, hint: " ", value: saved.message || "" });
      var files = AU.filePicker(), btn = h("button", { type: "submit", class: "btn btn--primary" }, "Send"), closed = a.can.reopen, sent = null;
      function cur() { return byKey[what.input.value]; }
      function noFiles(x) { return x.closes || (closed && x.key === "note"); }
      function sync() {
        var x = cur();
        text.wrap.querySelector("label").textContent = x.field;
        text.wrap.querySelector(".field__hint").textContent = x.hint || (recipients.length > 1 ? "" : everyone + " can read this.");
        to.wrap.hidden = !x.to || recipients.length < 2;
        files.wrap.hidden = !!noFiles(x);
        ui.setFieldError(text.input, "");
        btn.textContent = x.button;
      }
      function keep() { d.respond = { type: what.input.value, to: to.input.value, message: text.input.value }; }
      what.input.addEventListener("change", function () { sync(); keep(); });
      to.input.addEventListener("change", keep);
      text.input.addEventListener("input", function () { ui.setFieldError(text.input, ""); keep(); });
      sync();

      var form = h("form", { class: "apl-act", novalidate: true }, [h("h2", null, "Respond"),
        a.can.takeOver ? h("p", { class: "text-muted" }, a.teacher ? a.teacher.name + " is handling this appeal. Take it over to respond or decide." : "Take this appeal over to respond or decide.") : null,
        what.wrap, to.wrap, text.wrap, files.wrap, h("div", { class: "form-actions" }, btn)]);
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        if (btn.disabled) return;
        var x = cur(), msg = text.input.value.trim(), bad = "";
        if (msg.length < (x.min || 1)) bad = x.min ? "Explain the reason in at least " + x.min + " characters." : "Write a message.";
        else if (x.key === "rejected" && (!a.verification || a.verification === "unverified" || a.verification === "further-investigation")) {
          bad = a.verification ? "A problem that could not be verified yet is not a reason to reject. Finish the investigation first." : "Save the investigation first. Then you can reject it.";
        }
        ui.setFieldError(text.input, bad);
        if (bad) { text.input.focus(); return; }
        (x.confirm ? T.confirm({ title: x.label + "?", message: x.confirm, confirmLabel: x.button }) : Promise.resolve(true)).then(function (yes) {
          if (!yes) return;
          var input = { reference: a.reference, type: x.key, to: x.to && !to.wrap.hidden ? to.input.value : "both", message: msg, version: a.version }, json = JSON.stringify(input);
          if (!sent || sent.json !== json) sent = { json: json, key: api.idempotencyKey("apr") };   // a retry never sends twice
          input.idempotencyKey = sent.key;
          ui.hideAlert(ctx.alert);
          ui.setBusy(btn, true, "Saving");
          return ctx.call("respondAppeal", input).then(function (r) {
            delete d.respond;
            var chosen = noFiles(x) ? [] : files.files;
            if (!chosen.length) return { appeal: r.appeal, failed: [] };
            return AU.uploadAll(ctx.token, a.id, r.messageId, chosen).then(function (bad2) {
              return ctx.call("getAppeal", a.reference).then(function (fresh) { return { appeal: fresh, failed: bad2 }; }, function () { return { appeal: r.appeal, failed: bad2 }; });
            });
          }).then(function (r) {
            ui.hideAlert(ctx.alert);
            render(r.appeal);
            T.announce(x.done);
            if (r.failed.length) AU.failedFiles(ctx.alert, r.failed); else detailView.querySelector("h1").focus();
          }, function (err) {
            ui.setBusy(btn, false);
            if (err && err.code === "VERSION_CONFLICT") return conflict(a, err, "Something new was added to this appeal. Read it, then send again. Your text is kept.");
            failed(err);
          });
        });
      });
      return form;
    }

    /* ---- investigation ---- */
    function investigation(a, d) {
      var last = a.investigations[0] || null, base = last ? last.revision : 0;
      function read(i) {
        return h("div", null, [h("p", { class: "text-muted" }, "Version " + i.revision + " · " + i.by + " · " + ui.formatDate(i.at)),
          T.kv([["Result", VERIFICATION[i.verification]]].concat(FINDINGS.filter(function (x) { return i[x[0]]; }).map(function (x) { return [x[1], h("span", { class: "apl-pre" }, i[x[0]])]; })))]);
      }
      var older = a.investigations.slice(a.can.investigate ? 0 : 1);
      var past = older.length ? h("details", { class: "apl-more" }, [h("summary", null, a.can.investigate ? "Saved versions (" + older.length + ")" : "Earlier versions (" + older.length + ")"), h("div", { class: "stack" }, older.map(read))]) : null;
      if (!a.can.investigate) {
        return h("div", null, [last ? read(last) : h("p", { class: "text-muted" }, a.can.takeOver ? "Take this appeal over to investigate it." : "No investigation was saved."), past]);
      }
      var v = d.inv || last || { reported: a.description.slice(0, 4000) };
      var result = T.field({ label: "Result", type: "select", options: [["", "Choose"]].concat(Object.keys(VERIFICATION).map(function (k) { return [k, VERIFICATION[k]]; })), value: v.verification || "" });
      var fields = {}, btn = h("button", { type: "submit", class: "btn btn--primary" }, "Save investigation");
      FINDINGS.forEach(function (x) {
        fields[x[0]] = T.field({ label: x[1] + (x[0] === "findings" ? "" : " (optional)"), type: "textarea", rows: x[0] === "findings" ? 5 : 2, maxlength: 4000, value: v[x[0]] || "" });
      });
      function values() {
        var o = { verification: result.input.value };
        FINDINGS.forEach(function (x) { o[x[0]] = fields[x[0]].input.value; });
        return o;
      }
      function edited(e) { ui.setFieldError(e.target, ""); d.inv = values(); }
      var form = h("form", { class: "apl-act", novalidate: true }, [h("p", { class: "text-muted" }, "Only Super Admins can read this."), result.wrap]
        .concat(FINDINGS.map(function (x) { return fields[x[0]].wrap; })).concat([h("div", { class: "form-actions" }, btn)]));
      form.addEventListener("input", edited);
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        if (btn.disabled) return;
        var o = values();
        ui.setFieldError(result.input, o.verification ? "" : "Choose the result.");
        ui.setFieldError(fields.findings.input, o.findings.trim() ? "" : "Write the findings.");
        var bad = !o.verification ? result.input : !o.findings.trim() ? fields.findings.input : null;
        if (bad) { bad.focus(); return; }
        ui.hideAlert(ctx.alert);
        ui.setBusy(btn, true, "Saving");
        ctx.call("investigateAppeal", Object.assign(o, { reference: a.reference, baseRevision: base })).then(function (fresh) {
          delete d.inv;
          render(fresh);
          T.announce("Investigation saved.");
          detailView.querySelector("h1").focus();
        }, function (err) {
          ui.setBusy(btn, false);
          if (err && err.code === "VERSION_CONFLICT") return conflict(a, err, "Another administrator saved this investigation. Their version is under Saved versions. Your text is kept; save again to add yours.");
          failed(err);
        });
      });
      return h("div", null, [form, past]);
    }

    /* ---- history ---- */
    function historyPanel(a) {
      var ROLE = { teacher: "Teacher", admin: "Super Admin", student: "Student", system: "System" };
      return h("div", null, [
        block("Progress", T.timeline(a.history.map(function (x) {
          return { title: STATUS[x.status] || x.status, by: ROLE[x.role] + (x.role !== "system" && x.actor ? " " + x.actor : ""), at: x.at, note: [x.note, x.reason ? "Reason: " + x.reason : ""].filter(Boolean).join(" ") };
        }))),
        a.assignments.length ? block("Assignments", T.timeline(a.assignments.map(function (x) {
          return { title: (x.role === "admin" ? "Administrator: " : "Teacher: ") + x.to, by: x.by, at: x.at, note: x.reason };
        }))) : null,
      ]);
    }

    /* ---- records ---- */
    function records(a, box) {
      var R = ExamApp.adminConfig.routes;
      function st(v) { return T.STATUS[v] || v || "—"; }
      function attempt(t, total) {
        return ["Attempt " + t.no, st(t.status), t.score != null ? "Score " + t.score + (total != null ? " of " + total : "") : "", t.status === "submitted" ? st(t.gradeStatus) : "",
          t.submittedAt ? ui.formatDate(t.submittedAt) : "", t.gradeChanges ? t.gradeChanges + " grade change(s)" : "", t.warnings ? t.warnings + " warning(s)" : ""].filter(Boolean).join(" · ");
      }
      return S.loadRegion(box, "Loading the records", function () {
        return ctx.call("getAppealRecords", a.reference).then(function (r) {
          box.innerHTML = "";
          var s = r.student, t = r.teacher, c = r["class"];
          function add(title, body) { box.appendChild(block(title, body)); }
          box.appendChild(h("p", { class: "text-muted apl-lead" }, "The current records. Corrections are made in their own modules."));
          if (s) add("Student", T.kv([["Name", h("a", { href: R.masterlist + "?id=" + encodeURIComponent(s.studentNo) }, s.name)], ["Student number", s.studentNo], ["Program", s.program + " · Year " + s.yearLevel + " · " + s.section],
            ["Status", st(s.status)], ["Term", termText(s)], ["Gmail", s.email], ["Account", s.signedIn ? "Has signed in" : "Has never signed in"]]));
          else if (a.aboutStudentNo) add("Student", h("p", { class: "t-cell-note--warn" }, "No student has the number " + a.aboutStudentNo + "."));
          if (t) add("Teacher", T.kv([["Name", h("a", { href: R.teachers + "?id=" + encodeURIComponent(t.employeeId) }, t.name)], ["Employee number", t.employeeId], ["Department", t.department], ["Status", st(t.status)],
            ["Gmail", t.email], ["Account", t.signedIn ? "Has signed in" : "Has never signed in"]]));
          if (c) add("Class", T.kv([["Subject", c.subjectCode + " · " + c.subjectName], ["Section", c.section], ["Teacher", c.teacher], ["Class", st(c.status)], ["Assignment", st(c.assignmentStatus)], ["Students", String(c.students)]]));
          if (r.enrollments) add("Enrollments", r.enrollments.length ? T.table([
            { label: "Subject", render: function (x) { return x.subjectCode + " · " + x.subjectName + (x.sameClass ? " (this appeal)" : ""); } },
            { label: "Section", render: function (x) { return x.section; } }, { label: "Term", render: termText }, { label: "Teacher", render: function (x) { return x.teacher; } },
            { label: "Status", render: function (x) { return st(x.status); } }, { label: "Joined", render: function (x) { return x.joinedAt ? ui.formatDate(x.joinedAt) : "—"; } },
          ], r.enrollments, { label: "Enrollments", compact: true }) : h("p", { class: "text-muted" }, "Not enrolled in any class."));
          if (r.assignments) add("Teaching assignments", r.assignments.length ? T.table([
            { label: "Subject", render: function (x) { return x.subjectCode + " · " + x.subjectName + (x.sameClass ? " (this appeal)" : ""); } },
            { label: "Section", render: function (x) { return x.section; } }, { label: "Term", render: termText },
            { label: "Assignment", render: function (x) { return st(x.status); } }, { label: "Class", render: function (x) { return x.classStatus ? st(x.classStatus) : "Not created"; } },
          ], r.assignments, { label: "Teaching assignments", compact: true }) : h("p", { class: "text-muted" }, "No teaching assignments."));
          if (r.exams) add("Examinations of this class", r.exams.length ? T.table([
            { label: "Examination", render: function (x) { return x.title + (x.reported ? " (this appeal)" : ""); } },
            { label: "Status", render: function (x) { return st(x.status); } },
            { label: "Results", render: function (x) { return (x.releasedAt ? "Released " + ui.formatDate(x.releasedAt) : "Not released") + " · " + x.submitted + " submitted · " + x.ungraded + " to grade"; } },
            s ? { label: "This student", render: function (x) { return x.attempts && x.attempts.length ? h("div", null, x.attempts.map(function (y) { return h("p", { class: "apl-item__meta" }, attempt(y, x.total)); })) : "No attempt"; } } : null,
          ].filter(Boolean), r.exams, { label: "Examinations", compact: true }) : h("p", { class: "text-muted" }, "No examinations."));
          if (r.participants) add("Students in this appeal", T.table([
            { label: "Student", render: function (x) { return x.name + " · " + x.studentNo + (x.representative ? " (representative)" : ""); } },
            { label: "Answer", render: function (x) { return { confirmed: "Confirmed", declined: "Not affected", invited: "Not answered" }[x.state]; } },
            { label: "In the class", render: function (x) { return x.enrolled ? "Yes" : "No"; } },
            { label: "Submitted", num: true, render: function (x) { return String(x.submitted); } }, { label: "Graded", num: true, render: function (x) { return String(x.graded); } },
            { label: "Released", num: true, render: function (x) { return String(x.released); } },
          ], r.participants, { label: "Students in this appeal", compact: true }));
          if (r.others.length) add("Similar appeals", h("div", null, [h("p", { class: "text-muted" }, "Same category and class or section. Read them before deciding that they are related."), table(r.others, "Similar appeals")]));
          if (r.fromSame.length) add("Other appeals from this " + (a.kind === "teacher" ? "teacher" : "student"), table(r.fromSame, "Other appeals"));
          if (r.activity.length) add("Recent activity", T.table([
            { label: "When", render: function (x) { return ui.formatDate(x.at); } }, { label: "Who", render: function (x) { return x.who.replace(":", " "); } },
            { label: "Action", render: function (x) { return x.action.replace(/[._-]+/g, " "); } },
          ], r.activity, { label: "Recent activity", compact: true, rowHeader: false }));
        });
      });
    }

    /* ---- assign ---- */
    function assignDialog(a) {
      var teachers = a.can.assignTeacher ? a.teachers.filter(function (t) { return !a.teacher || t.no !== a.teacher.no; }) : [];
      var admins = a.admins.filter(function (x) { return x.email !== a.assignedAdmin; });
      var options = admins.map(function (x) { return ["admin|" + x.email, x.email + (x.isMe ? " (you)" : "")]; })
        .concat(teachers.map(function (t) { return ["teacher|" + t.no, t.name + " (teacher)"]; }));
      if (!options.length) { T.announce("There is nobody else to assign.", "info"); return; }
      var to = T.field({ label: "Assign to", type: "select", options: options, hint: " " });
      var reason = T.field({ label: "Reason", type: "textarea", rows: 3, maxlength: 500 });
      function sync() {
        to.wrap.querySelector(".field__hint").textContent = to.input.value.indexOf("teacher|") === 0
          ? "This teacher will be able to read the appeal and the messages sent to everyone. The student is told. You still decide." : "This administrator becomes responsible for the appeal.";
      }
      to.input.addEventListener("change", sync); sync();
      reason.input.addEventListener("input", function () { ui.setFieldError(reason.input, ""); });
      T.dialog({ title: "Assign " + a.reference, eyebrow: "Appeal Management", body: h("div", null, [to.wrap, reason.wrap]),
        actions: [{ label: "Cancel" }, { label: "Assign", primary: true, onClick: function () {
          var why = reason.input.value.trim(), v = to.input.value.split("|");
          ui.setFieldError(reason.input, why ? "" : "Write the reason.");
          if (!why) { reason.input.focus(); return true; }
          return ctx.call("assignAppeal", { reference: a.reference, role: v[0], to: v[1], reason: why, version: a.version }).then(function (fresh) { render(fresh); T.announce("Assigned."); },
            function (err) { if (err && err.code === "VERSION_CONFLICT") { return conflict(a, err, "Something new was added to this appeal. Read it, then assign again."); } throw err; });
        } }] });
    }

    /* ==================================================================== *
     * C. Categories
     * ==================================================================== */
    function categories() {
      var mine = show(catView), box = h("div");
      catView.innerHTML = "";
      T.append(catView, [T.pageHead("Appeal categories", "The problems students and teachers can choose. A category that is turned off stays in older appeals.",
        [T.btn("Add category", { primary: true, onClick: function () { edit(null); } }), backBtn()]), box]);
      function draw(list) {
        box.innerHTML = "";
        [["student", "Student Portal"], ["teacher", "Teacher Portal"]].forEach(function (g) {
          box.appendChild(block(g[1], T.table([
            { label: "Category", render: function (c) { return h("div", null, [c.label, c.hint ? h("p", { class: "t-cell-note" }, c.hint) : null]); } },
            { label: "Goes to", render: function (c) { return c.route === "teacher" ? "Teacher" : "Super Admin"; } },
            { label: "Answer within", render: function (c) { return c.route === "teacher" ? c.teacherDays + " days, then " + c.adminDays + " if escalated" : c.adminDays + " days"; } },
            { label: "Appeals", num: true, render: function (c) { return String(c.used); } },
            { label: "State", render: function (c) { return h("span", { class: "t-status t-status--" + (c.active ? "active" : "inactive") }, c.active ? "On" : "Off"); } },
            { label: "Edit", render: function (c) { return T.btn("Edit", { aria: "Edit " + c.label, onClick: function () { edit(c); } }); } },
          ], list.filter(function (c) { return c.audience === g[0]; }), { label: g[1] + " categories", compact: true })));
        });
      }
      function edit(c) {
        var n = c || { audience: "student", label: "", hint: "", active: true, sort: 100, route: "teacher", teacherDays: 3, adminDays: 5 };
        var audience = T.field({ label: "Used in", type: "select", options: [["student", "Student Portal"], ["teacher", "Teacher Portal"]], value: n.audience });
        var label = T.field({ label: "Name", maxlength: 80, value: n.label });
        var hint = T.field({ label: "Short explanation (optional)", maxlength: 200, value: n.hint });
        var routeTo = T.field({ label: "Goes first to", type: "select", options: [["teacher", "The teacher of the class"], ["admin", "The Super Admin"]], value: n.route });
        var tDays = T.field({ label: "Days for the teacher", type: "number", min: 1, max: 60, value: n.teacherDays }), aDays = T.field({ label: "Days for the Super Admin", type: "number", min: 1, max: 60, value: n.adminDays });
        var sort = T.field({ label: "Position in the list", type: "number", min: 0, max: 9999, value: n.sort });
        var active = T.field({ label: "People can choose it", type: "checkbox", value: n.active });
        function sync() {
          var fixed = c ? c.fixedRoute : audience.input.value === "teacher";
          routeTo.wrap.hidden = fixed; tDays.wrap.hidden = fixed || routeTo.input.value === "admin";
        }
        audience.wrap.hidden = !!c;
        audience.input.addEventListener("change", sync); routeTo.input.addEventListener("change", sync); sync();
        T.dialog({ title: c ? "Edit category" : "Add category", eyebrow: "Appeal Management", wide: true,
          body: h("div", null, [audience.wrap, label.wrap, hint.wrap, routeTo.wrap, h("div", { class: "apl-pair" }, [tDays.wrap, aDays.wrap, sort.wrap]), active.wrap]),
          actions: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: function () {
            return ctx.call("saveAppealCategory", { key: c ? c.key : null, updatedAt: c ? c.updatedAt : null, audience: audience.input.value, label: label.input.value, hint: hint.input.value,
              active: String(active.input.checked), sort: sort.input.value, route: routeTo.input.value, teacherDays: tDays.input.value, adminDays: aDays.input.value })
              .then(function (list) { filtersLoaded = false; draw(list); T.announce("Category saved."); });
          } }] });
      }
      return S.loadRegion(box, "Loading categories", function () {
        return ctx.call("listAppealCategories").then(function (list) { if (mine === turn) draw(list); });
      });
    }

    var monitor = ExamApp.appealMonitor({ ctx: ctx, view: monitorView, page: PAGE, show: show, isCurrent: function (t) { return t === turn; }, go: go, table: table, backBtn: backBtn,
      facts: AU.facts, status: STATUS, kind: KIND, term: termText, list: function (q) { show(listView); window.scrollTo(0, 0); pick(q); } });

    function route() {
      var ref = T.param("ref");
      if (ref) return open(ref);
      if (T.param("incident")) return monitor.incident(T.param("incident"));
      if (T.param("related")) return monitor.suggestion(T.param("related"));
      if (T.param("view") === "related") return monitor.related();
      if (T.param("view") === "reports") return monitor.reports();
      if (T.param("view") === "categories") return categories();
      return showList();
    }
    window.addEventListener("popstate", route);
    var v0 = T.param("view"), s0 = T.param("status"), k0 = T.param("kind");
    if (VIEWS.indexOf(v0) !== -1) f.view = v0;
    else if (s0 === "open" || s0 === "all") f.view = s0;                 // links from before Appeal Management
    if (STATUS_KEYS.indexOf(s0) !== -1) { f.status = s0; f.view = "all"; inputs.status.value = s0; }
    if (KIND[k0]) { f.kind = k0; inputs.kind.value = k0; }
    ["category", "subject", "section", "program", "yearLevel", "term", "from", "to"].forEach(function (k) {      // links from the reports
      if (T.param(k)) { f[k] = T.param(k); inputs[k].value = f[k]; details.open = true; }
    });
    renderCounts(null);
    return route();
  });
})(window.ExamApp);
