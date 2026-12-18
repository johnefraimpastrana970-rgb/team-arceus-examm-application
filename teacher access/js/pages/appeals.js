/* ==========================================================================
   TEACHER ACCESS — My Appeals: this teacher's own appeals to the Super
   Admin (appeals.html, ?ref=<reference> for one). A teacher sees only their
   own, can write at any time while it is open, and may ask for a closed one
   to be reopened; only the Super Admin decides. Student appeals are in
   student-appeals.html.
   Links from other pages may pre-fill: ?new=<category>&exam=&student=
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, AU = ExamApp.teacherAppealUI, h = T.h, ui = ExamApp.ui;
  var A = ExamApp.teacherConfig.appeals;

  T.page("appeals", function (ctx) {
    var listView = h("div"), detailView = h("div", { hidden: true }), box = h("div");
    T.append(ctx.root, [listView, detailView]);
    T.append(listView, [T.pageHead("My Appeals", "Report a problem or request a change. The Super Admin answers here.",
      [T.btn("New appeal", { primary: true, onClick: function () { compose({}); } })]), box]);

    function about(a) {
      return [a.subjectCode ? a.subjectCode + (a.section ? " · " + a.section : "") : a.unverifiedClass, a.studentNo].filter(Boolean).join(" · ");
    }

    /* ---- list ---- */
    function load() {
      return T.loadRegion(box, "Loading appeals", function () {
        return api.listAppeals(ctx.token).then(function (list) {
          box.innerHTML = "";
          if (!list.length) return T.empty(box, "No appeals", "Appeals you send are tracked here.");
          box.appendChild(h("ul", { class: "apl-list" }, list.map(function (a) {
            return h("li", { class: "apl-item cut-frame" }, [
              h("div", { class: "apl-item__top" }, [h("h2", { class: "apl-item__title" }, h("a", { href: T.links.appeal(a.reference), onclick: function (e) {
                if (e.ctrlKey || e.metaKey || e.shiftKey) return;
                e.preventDefault(); open(a.reference, true);
              } }, a.categoryLabel)), T.statusChip(a.status)]),
              h("p", { class: "apl-item__meta" }, [a.reference, a.legacyReference ? "previously " + a.legacyReference : "", about(a)].filter(Boolean).join(" · ")),
              h("p", { class: "apl-item__text" }, a.latestResponse ? "Super Admin: " + a.latestResponse.body : a.excerpt + (a.excerpt.length >= 160 ? "…" : "")),
              h("p", { class: "apl-item__meta" }, "Submitted " + ui.formatDate(a.submittedAt) + " · Updated " + T.relative(a.updatedAt)),
            ]);
          })));
        });
      });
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
    function backBtn() { return T.btn("Back to my appeals", { onClick: function () { showList(true); listView.querySelector("h1").focus(); } }); }

    function open(ref, push, after) {
      var turn = ++opening;
      listView.hidden = true; detailView.hidden = false;
      if (push) history.pushState(null, "", T.links.appeal(ref));
      ui.hideAlert(ctx.alert);
      window.scrollTo(0, 0);
      return T.loadRegion(detailView, "Loading the appeal", function () {
        return api.getAppeal(ctx.token, ref).then(function (a) {
          if (turn !== opening) return;
          render(a);
          if (after && after.length) AU.failedFiles(ctx.alert, after); else detailView.querySelector("h1").focus();
        }).catch(function (err) {
          if (turn === opening && err && err.code === "NOT_FOUND") {
            T.empty(detailView, "Not available", "That appeal is not yours.");
            detailView.appendChild(backBtn());
            return;
          }
          throw err;
        });
      });
    }

    function render(a) {
      detailView.innerHTML = "";
      detailView.appendChild(T.pageHead(a.categoryLabel, null, [backBtn()]));
      detailView.querySelector(".t-page-head__text").appendChild(h("p", { class: "page-head__sub" }, [a.reference + "  ", T.statusChip(a.status)]));
      var main = h("div", null, [h("h2", null, "Conversation"),
        AU.thread(ctx.token, a, { who: "You", mine: true }, function (m) { return m.role === "admin" ? "Super Admin" : "System"; }),
        a.canReply ? writeForm(a) : a.canRequestReopen ? reopenForm(a)
          : h("p", { class: "notice cut-frame" }, "You asked to reopen this on " + ui.formatDate(a.reopenRequestedAt) + ". The Super Admin decides.")]);
      var side = h("div", { class: "apl-detail__side" }, [
        AU.facts("Details", [["Class", a.classId ? h("a", { href: T.links.cls(a.classId) }, a.subjectCode + " · " + a.section) : a.unverifiedClass || a.subjectCode],
          ["Subject", a.subjectName], ["Term", AU.term(a)], ["Examination", a.examId ? h("a", { href: T.links.examPreview(a.examId) }, a.examTitle || "Open") : ""],
          ["Student number", a.studentNo], ["Happened on", AU.dateOnly(a.incidentDate)], ["Requested action", a.requestedAction], ["Previous code", a.legacyReference]]),
        AU.progress(a)]);
      detailView.appendChild(h("div", { class: "apl-detail" }, [main, side]));
    }

    function submitForm(kids, label, primary, onSend) {
      var btn = h("button", { type: "submit", class: "btn " + (primary ? "btn--primary" : "btn--ghost") }, label);
      var fm = h("form", { class: "apl-act", novalidate: true }, kids.concat(h("div", { class: "form-actions" }, btn)));
      fm.addEventListener("input", function (e) { ui.setFieldError(e.target, ""); });
      fm.addEventListener("submit", function (e) {
        e.preventDefault();
        if (btn.disabled) return;
        var p = onSend();
        if (!p) return;
        ui.hideAlert(ctx.alert);
        ui.setBusy(btn, true, "Sending");
        p().catch(function (err) { ui.setBusy(btn, false); T.showError(ctx.alert, err, { title: "Not sent" }); });
      });
      return fm;
    }

    function writeForm(a) {
      var text = T.field({ label: a.status === "awaiting-teacher" ? "Send the information requested" : "Add a message", type: "textarea", rows: 4, maxlength: 4000 });
      var files = AU.filePicker(), sent = null;
      return submitForm([text.wrap, files.wrap], "Send message", true, function () {
        var msg = text.input.value.trim();
        ui.setFieldError(text.input, msg ? "" : "Write a message.");
        if (!msg) { text.input.focus(); return null; }
        if (!sent || sent.msg !== msg) sent = { msg: msg, key: api.idempotencyKey("apr") };
        return function () {
          return api.respondToAppeal(ctx.token, a.reference, { message: msg, idempotencyKey: sent.key }).then(function (r) {
            return AU.uploadAll(ctx.token, a.id, r.messageId, files.files);
          }).then(function (bad) { T.announce("Message sent."); return open(a.reference, false, bad); });
        };
      });
    }

    function reopenForm(a) {
      var text = T.field({ label: "Not solved? Ask to reopen it", type: "textarea", rows: 4, maxlength: 2000 });
      return submitForm([text.wrap], "Ask to reopen", false, function () {
        var msg = text.input.value.trim(), bad = msg.length < 20 ? "Explain why in at least 20 characters." : "";
        ui.setFieldError(text.input, bad);
        if (bad) { text.input.focus(); return null; }
        return function () {
          return api.requestAppealReopen(ctx.token, a.reference, msg).then(function (out) {
            render(out); T.announce("Your request was sent to the Super Admin."); detailView.querySelector("h1").focus();
          });
        };
      });
    }

    /* ---- new appeal ---- */
    function compose(pre) {
      ui.hideAlert(ctx.alert);
      return api.getAppealOptions(ctx.token).then(function (o) { form(o, pre); }, function (err) { T.showError(ctx.alert, err, { title: "The form could not be opened" }); });
    }

    function form(o, pre) {
      function known(k) { return o.categories.some(function (c) { return c.key === k; }); }
      var wanted = [pre.category, "teacher-" + pre.category].filter(known)[0] || "";
      var cat = T.field({ label: "What is the problem about?", type: "select", options: [["", "Choose one"]].concat(o.categories.map(function (c) { return [c.key, c.label]; })), value: wanted, hint: " " });
      var cls = T.field({ label: "Class", type: "select", options: [["", "Not in this list"]].concat(o.classes.map(function (c) {
        return [c.classId, c.subjectCode + " · " + c.section + " · " + c.academicYear + (c.closed ? " (closed)" : "")]; })) });
      var typed = T.field({ label: "Subject and section (optional)", maxlength: 160, placeholder: "Example: CE301, BSCE - 3A" });
      var term = T.field({ label: "Term", type: "select", options: [["", "Not about a term"]].concat(o.terms.map(function (t) {
        return [t.academicYear + "|" + t.semester, t.academicYear + " · " + (AU.TERM[t.semester] || t.semester)]; })) });
      if (o.terms.length) term.input.value = o.terms[0].academicYear + "|" + o.terms[0].semester;
      var exam = T.field({ label: "Examination", type: "select" });
      var stu = T.field({ label: "Student number (optional)", value: pre.student || "", maxlength: 20 });
      var desc = T.field({ label: "What happened?", type: "textarea", rows: 5, maxlength: A.descriptionMax, hint: "At least " + A.descriptionMin + " characters. Never write a password or sign-in code here." });
      var date = T.field({ label: "Date it happened", type: "date", max: AU.today(), value: AU.today() });
      var want = T.field({ label: "What should the Super Admin do? (optional)", type: "textarea", rows: 2, maxlength: 1000 });
      var files = AU.filePicker("Evidence (optional)");
      var again = T.field({ label: "This is a different problem, send it anyway", type: "checkbox" });
      again.wrap.hidden = true;
      if (pre.exam) {
        var owner = o.classes.filter(function (c) { return c.exams.some(function (x) { return x.id === pre.exam; }); })[0];
        if (owner) cls.input.value = owner.classId;
      }
      function current() { return o.classes.filter(function (c) { return c.classId === cls.input.value; })[0] || null; }
      function sync(first) {
        var c = o.categories.filter(function (x) { return x.key === cat.input.value; })[0], k = current(), need = cat.input.value === "record-correction";
        cat.wrap.querySelector(".field__hint").textContent = c ? c.hint : "";
        typed.wrap.hidden = term.wrap.hidden = !!k;
        var old = first === true ? pre.exam : exam.input.value;
        exam.input.innerHTML = "";
        exam.input.appendChild(h("option", { value: "" }, need ? "Choose the examination" : "Not about an examination"));
        (k ? k.exams : []).forEach(function (x) { exam.input.appendChild(h("option", { value: x.id }, x.title)); });
        exam.input.value = old || "";
        if (exam.input.selectedIndex < 0) exam.input.value = "";
        exam.wrap.hidden = !need && !(k && k.exams.length);
        stu.wrap.querySelector("label").textContent = need ? "Student number" : "Student number (optional)";
      }
      [cat, cls, exam, stu, desc, date].forEach(function (f) { f.input.addEventListener("input", function () { ui.setFieldError(f.input, ""); }); });
      cat.input.addEventListener("change", function () { [cls, exam, stu].forEach(function (f) { ui.setFieldError(f.input, ""); }); sync(); });
      cls.input.addEventListener("change", sync);
      sync(true);

      var t = o.teacher, attempt = null;
      T.dialog({ title: "New appeal", eyebrow: "To the Super Admin", wide: true,
        lead: "Sending as " + [t.fullName, t.employeeId, t.department].filter(Boolean).join(" · "),
        body: h("div", { class: "apl-act" }, [cat.wrap, cls.wrap, typed.wrap, term.wrap, exam.wrap, stu.wrap, desc.wrap, date.wrap, want.wrap, files.wrap, again.wrap]),
        actions: [{ label: "Cancel" }, { label: "Send appeal", primary: true, busyLabel: "Sending", onClick: function (dlg) {
          var need = cat.input.value === "record-correction", bad = null;
          [[cat, cat.input.value ? "" : "Choose the kind of problem."],
           [cls, need && !current() ? "Choose the class." : ""],
           [exam, need && current() && !exam.input.value ? "Choose the examination." : ""],
           [stu, need && !stu.input.value.trim() ? "Enter the student number." : ""],
           [desc, desc.input.value.trim().length < A.descriptionMin ? "Describe what happened in at least " + A.descriptionMin + " characters." : ""],
           [date, !date.input.value ? "Enter the date it happened." : date.input.value > AU.today() ? "The date cannot be in the future." : ""]].forEach(function (c) {
            ui.setFieldError(c[0].input, c[1]);
            if (c[1] && !bad) bad = c[0].input;
          });
          if (bad) { bad.focus(); return true; }
          var k = current(), tm = k || !term.input.value ? ["", ""] : term.input.value.split("|");
          var data = { category: cat.input.value, classId: k ? k.classId : null, unverifiedClass: k ? null : typed.input.value.trim() || null,
            academicYear: tm[0], semester: tm[1], examId: exam.input.value || null, studentNo: stu.input.value.trim() || null,
            description: desc.input.value.trim(), incidentDate: date.input.value, requestedAction: want.input.value.trim() || null, separate: !again.wrap.hidden && again.input.checked };
          var json = JSON.stringify(data);
          if (!attempt || attempt.json !== json) attempt = { json: json, key: api.idempotencyKey("apl") };
          data.idempotencyKey = attempt.key;
          return api.submitAppeal(ctx.token, data).then(function (a) {
            return AU.uploadAll(ctx.token, a.id, null, files.files).then(function (failedList) {
              T.announce("Appeal " + a.reference + " sent.");
              open(a.reference, true, failedList);
            });
          }, function (err) {
            if (err && err.code === "SIMILAR_OPEN") again.wrap.hidden = false;
            if (err && (err.code === "TIMEOUT" || err.code === "NETWORK")) {
              dlg.error("We could not confirm that it was sent. Press Send appeal again. It will not be sent twice.", "Not confirmed");
              return true;
            }
            throw err;
          });
        } }] });
    }

    function route() {
      var ref = T.param("ref");
      return ref ? open(ref, false) : showList(false);
    }
    window.addEventListener("popstate", route);
    return route().then(function () {
      var n = T.param("new");
      if (!n) return;
      var pre = { category: n, exam: T.param("exam"), student: T.param("student") };
      ["new", "exam", "student"].forEach(function (k) { T.setParam(k, ""); });
      return compose(pre);
    });
  });
})(window.ExamApp);
