/* ==========================================================================
   TEACHER ACCESS — Student Appeals: appeals students sent about this
   teacher's classes (student-appeals.html, ?ref=<reference> for one).
   The server decides which appeals are assigned, what the teacher may read
   and which actions are possible (appeal.can). Once an appeal is with the
   Super Admin, a teacher can no longer resolve it. A complaint about a
   teacher is never listed here. Own appeals are in appeals.html.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, AU = ExamApp.teacherAppealUI, h = T.h, ui = ExamApp.ui;
  var KIND = { individual: "Individual", group: "Group", section: "Section" };
  var VIEWS = [["action", "Needs action"], ["waiting", "Waiting for student"], ["admin", "With Super Admin"], ["closed", "Closed"], ["all", "All"]];
  var EMPTY = {
    action: ["Nothing needs your action", "New appeals about your classes appear here."],
    waiting: ["Not waiting for any student", "Appeals where you asked for information appear here."],
    admin: ["No appeal is with the Super Admin", "Appeals you escalate appear here."],
    closed: ["No closed appeals", "Resolved appeals appear here."],
    all: ["No student appeals", "Appeals about your classes appear here."],
  };
  var ACTIONS = [
    { key: "reply", label: "Reply to the student", field: "Your reply", button: "Send reply", done: "Reply sent." },
    { key: "ask", label: "Ask the student for information", field: "What do you need?", button: "Send request", done: "Request sent." },
    { key: "resolve", label: "Resolve the appeal", field: "How was it resolved?", button: "Resolve appeal", done: "Appeal resolved.", noFiles: true,
      hint: "The student reads this and the appeal closes.", confirm: "Only the Super Admin can reopen it." },
    { key: "escalate", label: "Escalate to the Super Admin", field: "Why must the Super Admin handle this?", button: "Escalate", done: "Sent to the Super Admin.", min: 20, max: 2000,
      hint: "The Super Admin reads your reason; the student does not.", confirm: "From then on only the Super Admin can decide and close this appeal." },
    { key: "admin", label: "Write to the Super Admin", field: "Your message to the Super Admin", button: "Send message", done: "Sent to the Super Admin.", hint: "The student does not see this." },
    { key: "note", label: "Add an internal note", field: "Your assessment", button: "Save note", done: "Note saved.", hint: "You and the Super Admin can read this. The student cannot." },
  ];

  T.page("studentAppeals", function (ctx) {
    var listView = h("div"), detailView = h("div", { hidden: true });
    T.append(ctx.root, [listView, detailView]);
    var f = { view: "action", kind: "", q: "", page: 1 }, seq = 0;

    /* ---- list ---- */
    var tabs = h("div"), results = h("div", { "aria-live": "polite" });
    var search = T.field({ label: "Search", type: "search", maxlength: 100, placeholder: "Name, student number or reference" });
    var kind = T.field({ label: "Affects", type: "select", options: [["", "Anyone"], ["individual", "One student"], ["group", "Group"], ["section", "Section"]] });
    var timer;
    search.input.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(function () { f.q = search.input.value.trim(); f.page = 1; load(); }, 300); });
    kind.input.addEventListener("change", function () { f.kind = kind.input.value; f.page = 1; load(); });
    T.append(listView, [T.pageHead("Student Appeals", "Problems students reported about your classes."), tabs, h("div", { class: "t-filters" }, [search.wrap, kind.wrap]), results]);

    function renderTabs(counts) {
      var had = tabs.contains(document.activeElement);
      tabs.innerHTML = "";
      tabs.appendChild(T.chips(VIEWS.map(function (v) { return [v[0], v[1] + (counts && v[0] !== "all" ? " (" + counts[v[0]] + ")" : "")]; }), f.view,
        function (v) { f.view = v; f.page = 1; load(); }, "Show"));
      if (had) tabs.querySelector('[aria-pressed="true"]').focus();
    }

    function load() {
      var turn = ++seq;
      return T.loadRegion(results, "Loading appeals", function () {
        return api.listStudentAppeals(ctx.token, f).then(function (r) {
          if (turn !== seq) return;
          renderTabs(r.counts);
          results.innerHTML = "";
          if (!r.items.length) {
            if (f.q || f.kind) return T.empty(results, "No match", "Change the search or the filter.");
            return T.empty(results, EMPTY[f.view][0], EMPTY[f.view][1]);
          }
          results.appendChild(h("ul", { class: "apl-list" }, r.items.map(item)));
          results.appendChild(T.pager(r, function (p) { f.page = p; load(); }));
        });
      });
    }

    function link(a, text) {
      return h("a", { href: T.links.studentAppeal(a.reference), onclick: function (e) {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault(); open(a.reference, true);
      } }, text);
    }
    function item(a) {
      return h("li", { class: "apl-item cut-frame" }, [
        h("div", { class: "apl-item__top" }, [h("h2", { class: "apl-item__title" }, link(a, a.summary || a.categoryLabel)), T.statusChip(a.status)]),
        h("p", { class: "apl-item__meta" }, [a.student.fullName, a.student.studentNo, a.subjectCode + " · " + a.section,
          a.kind === "individual" ? "" : KIND[a.kind] + ", " + a.confirmedCount + " confirmed", a.summary ? a.categoryLabel : ""].filter(Boolean).join(" · ")),
        h("p", { class: "apl-item__text" }, a.excerpt + (a.excerpt.length >= 160 ? "…" : "")),
        h("p", { class: "apl-item__meta" }, [a.reference + " · " + T.relative(a.submittedAt),
          a.overdue ? h("span", { class: "t-cell-note--warn" }, " · Overdue since " + ui.formatDate(a.dueAt)) : a.dueAt ? " · Answer by " + ui.formatDate(a.dueAt) : null]),
      ]);
    }

    /* ---- one appeal ---- */
    var opening = 0;
    function showList(push) {
      opening++;
      detailView.hidden = true; listView.hidden = false;
      if (push) history.pushState(null, "", location.pathname);
      ui.hideAlert(ctx.alert);
      return load();
    }
    function backBtn() { return T.btn("Back to student appeals", { onClick: function () { showList(true); listView.querySelector("h1").focus(); } }); }

    function open(ref, push) {
      var turn = ++opening;
      listView.hidden = true; detailView.hidden = false;
      if (push) history.pushState(null, "", T.links.studentAppeal(ref));
      ui.hideAlert(ctx.alert);
      window.scrollTo(0, 0);
      return T.loadRegion(detailView, "Loading the appeal", function () {
        return api.getStudentAppeal(ctx.token, ref).then(function (a) {
          if (turn !== opening) return;
          render(a);
          detailView.querySelector("h1").focus();
        }).catch(function (err) {
          if (turn === opening && err && err.code === "NOT_FOUND") {
            T.empty(detailView, "Not available", "This appeal is not assigned to you.");
            detailView.appendChild(backBtn());
            return;
          }
          throw err;
        });
      });
    }

    function render(a, draft) {
      var s = a.student;
      detailView.innerHTML = "";
      var start = a.can.start ? T.btn("Start review", { primary: true, onClick: function () {
        ui.setBusy(start, true, "Saving");
        act(a, { key: "start", done: "The student was told you are reviewing this." }, "", []).catch(function (err) { ui.setBusy(start, false); failed(err); });
      } }) : null;
      detailView.appendChild(T.pageHead(a.summary || a.categoryLabel, null, [start, backBtn()].filter(Boolean)));
      detailView.querySelector(".t-page-head__text").appendChild(h("p", { class: "page-head__sub" }, [a.reference + "  ", T.statusChip(a.status)]));

      var main = h("div", null, [h("h2", null, "Conversation"),
        AU.thread(ctx.token, a, { who: s.fullName, mine: false }, function (m) { return m.role === "admin" ? "Super Admin" : m.author || "System"; }), actions(a, draft)]);
      var side = h("div", { class: "apl-detail__side" }, [
        AU.facts("Student", [["Name", s.fullName], ["Student number", s.studentNo], ["Program", s.program + " · Year " + s.yearLevel], ["Section", s.section],
          ["Contact", a.contactMethod === "email" ? a.contactEmail || "Registered Gmail" : a.contactMethod === "in-person" ? "In person" : "In the portal"]]),
        AU.facts("Appeal", [["Problem", a.categoryLabel], ["Affects", KIND[a.kind] + (a.confirmedCount ? " · " + a.confirmedCount + " confirmed" : "")],
          ["Class", a.classId ? h("a", { href: T.links.cls(a.classId) }, a.subjectCode + " · " + a.section) : ""],
          ["Subject", a.subjectName], ["Examination", a.examId ? h("a", { href: T.links.examPreview(a.examId) }, a.examTitle || "Open") : ""],
          ["Term", AU.term(a)], ["Happened on", AU.dateOnly(a.incidentDate)],
          ["Answer by", a.dueAt ? ui.formatDate(a.dueAt) + (a.overdue ? " (overdue)" : "") : ""], ["Handled by", a.withAdmin ? "Super Admin" : "You"]]),
        AU.events(function () { return ExamApp.portalAcademicApi.teacher.appealViolations(a.reference); },
          function (v) { return T.links.violations(v.examId, v.studentId); }),
        a.participants ? h("div", null, [h("h2", null, "Students"), h("ul", { class: "apl-people" }, a.participants.map(function (p) {
          return h("li", null, [h("span", null, p.name + " · " + p.studentNo + (p.representative ? " (representative)" : "")),
            h("span", { class: "text-muted" }, { confirmed: "Confirmed", declined: "Not affected", invited: "Not answered" }[p.state])]);
        }))]) : null,
        AU.progress(a),
      ]);
      detailView.appendChild(h("div", { class: "apl-detail" }, [main, side]));
    }

    function actions(a, draft) {
      var can = ACTIONS.filter(function (x) { return a.can[x.key]; });
      if (!can.length) return h("p", { class: "notice cut-frame" }, a.reopenRequestedAt
        ? "The student asked to reopen this on " + ui.formatDate(a.reopenRequestedAt) + ". The Super Admin decides." : "This appeal is closed.");
      var byKey = {};
      can.forEach(function (x) { byKey[x.key] = x; });
      var what = T.field({ label: "What do you want to do?", type: "select", options: can.map(function (x) { return [x.key, x.label]; }),
        value: draft && byKey[draft.action] ? draft.action : a.status === "awaiting-teacher" ? "admin" : "reply" });
      var text = T.field({ label: "Your reply", type: "textarea", rows: 5, maxlength: 4000, hint: " ", value: draft ? draft.message : "" });
      var files = AU.filePicker();
      var btn = h("button", { type: "submit", class: "btn btn--primary" }, "Send reply");
      var who = a.kind === "individual" ? "The student" : "Every student who confirmed";
      function cur() { return byKey[what.input.value]; }
      function sync() {
        var x = cur();
        text.wrap.querySelector("label").textContent = x.field;
        text.wrap.querySelector(".field__hint").textContent = x.hint || (x.key === "ask" ? "The appeal waits until the student answers." : who + " can read this.");
        ui.setFieldError(text.input, "");
        text.input.maxLength = x.max || 4000;
        files.wrap.hidden = !!x.noFiles;
        btn.textContent = x.button;
      }
      what.input.addEventListener("change", sync);
      sync();
      var fm = h("form", { class: "apl-act", novalidate: true }, [h("h2", null, "Respond"), what.wrap, text.wrap, files.wrap, h("div", { class: "form-actions" }, btn)]);
      var sent = null;
      text.input.addEventListener("input", function () { ui.setFieldError(text.input, ""); });
      fm.addEventListener("submit", function (e) {
        e.preventDefault();
        if (btn.disabled) return;
        var x = cur(), msg = text.input.value.trim(), min = x.min || 1;
        var bad = msg.length >= min ? "" : min > 1 ? "Explain the reason in at least " + min + " characters." : "Write a message.";
        ui.setFieldError(text.input, bad);
        if (bad) { text.input.focus(); return; }
        (x.confirm ? T.confirm({ title: x.label + "?", message: x.confirm, confirmLabel: x.button }) : Promise.resolve(true)).then(function (yes) {
          if (!yes) return;
          var json = JSON.stringify([x.key, msg, a.version]);
          if (!sent || sent.json !== json) sent = { json: json, key: api.idempotencyKey("sap") };   // a retry never sends twice
          ui.hideAlert(ctx.alert);
          ui.setBusy(btn, true, "Saving");
          return act(a, x, msg, x.noFiles ? [] : files.files, sent.key).catch(function (err) {
            ui.setBusy(btn, false);
            if (err && err.code === "VERSION_CONFLICT") {
              // Show what changed and keep what the teacher wrote.
              return api.getStudentAppeal(ctx.token, a.reference).then(function (fresh) {
                render(fresh, { action: x.key, message: msg });
                failed({ code: err.code, message: "Something new was added to this appeal. Read it, then send again. Your text is kept." });
              }, failed);
            }
            failed(err);
          });
        });
      });
      return fm;
    }

    function failed(err) { T.showError(ctx.alert, err); }

    function act(a, x, msg, files, key) {
      return api.actOnStudentAppeal(ctx.token, { reference: a.reference, action: x.key, message: msg, version: a.version, idempotencyKey: key || api.idempotencyKey("sap") })
        .then(function (r) {
          if (!files.length) return { appeal: r.appeal, failed: [] };
          return AU.uploadAll(ctx.token, a.id, r.messageId, files).then(function (bad) {
            return api.getStudentAppeal(ctx.token, a.reference).then(function (fresh) { return { appeal: fresh, failed: bad }; },
              function () { return { appeal: r.appeal, failed: bad }; });
          });
        }).then(function (r) {
          ui.hideAlert(ctx.alert);
          render(r.appeal);
          T.announce(x.done);
          if (r.failed.length) AU.failedFiles(ctx.alert, r.failed); else detailView.querySelector("h1").focus();
        });
    }

    function route() {
      var ref = T.param("ref");
      return ref ? open(ref, false) : showList(false);
    }
    window.addEventListener("popstate", route);
    renderTabs(null);
    return route();
  });
})(window.ExamApp);
