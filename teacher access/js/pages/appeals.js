/* ==========================================================================
   TEACHER ACCESS — Teacher Appeal Center.
   Appeals go to the institution's administrators (the future Super Admin
   portal, not part of this build). A teacher sees only their own appeals,
   can reply when more information is requested, and follows the status:
   Submitted → Under Review → (Requires Additional Information) →
   Approved / Rejected → Resolved.
   Links from other pages may pre-fill: ?new=<category>&exam=&student=
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var A = ExamApp.teacherConfig.appeals;

  T.page("appeals", function (ctx) {
    ctx.root.appendChild(T.pageHead("Appeal Center", "Report a problem or request a change. Administrators review every appeal.",
      [T.btn("New appeal", { primary: true, onClick: function () { compose({}); } })]));
    ctx.root.appendChild(T.mockNote("there is no administrator portal yet; decisions are simulated from the Mock mode panel."));
    var box = h("div");
    ctx.root.appendChild(box);

    function reload() {
      return T.loadRegion(box, "Loading appeals", function () {
        return api.listAppeals(ctx.token).then(function (list) {
          box.innerHTML = "";
          if (!list.length) return T.empty(box, "No appeals", "Appeals you submit are tracked here.");
          box.appendChild(T.table([
            { label: "Reference", render: function (a) { return h("button", { type: "button", class: "link-btn", onclick: function () { open(a.reference); } }, a.reference); } },
            { label: "Category", render: function (a) { return a.categoryLabel; } },
            { label: "About", render: function (a) { return [a.subjectCode, a.classLabel, a.studentNo].filter(Boolean).join(" · ") || "—"; } },
            { label: "Submitted", render: function (a) { return ui.formatDate(a.submittedAt); } },
            { label: "Updated", render: function (a) { return T.relative(a.updatedAt); } },
            { label: "Status", render: function (a) { return h("span", null, [T.statusChip(a.status), a.canRespond ? h("span", { class: "t-cell-note t-cell-note--warn" }, " reply needed") : null]); } },
          ], list, { label: "Appeals" }));
        });
      });
    }

    function open(ref) {
      api.getAppeal(ctx.token, ref).then(function (a) {
        var reply = a.canRespond ? T.field({ label: "Your reply", type: "textarea", rows: 3, maxlength: A.descriptionMax }) : null;
        var att = a.canRespond ? T.field({ label: "Attachment name (optional)", maxlength: 120, hint: "In mock mode only the file name is recorded." }) : null;
        T.dialog({ title: a.categoryLabel, eyebrow: a.reference + " · " + (A.statuses[a.status] || a.status), wide: true,
          body: h("div", { class: "stack" }, [
            T.kv([["Status", T.statusChip(a.status)], ["Subject", a.subjectId ? h("a", { href: T.links.subject(a.subjectId) }, a.subjectCode) : null],
              ["Class", a.classId ? h("a", { href: T.links.cls(a.classId) }, a.classLabel) : null],
              ["Examination", a.examId ? h("a", { href: T.links.examPreview(a.examId) }, "Open examination") : null], ["Student", a.studentNo],
              ["Submitted", ui.formatDate(a.submittedAt)], ["Attachment", a.attachmentName]]),
            h("p", null, a.description),
            a.adminResponse ? h("p", { class: "notice" }, [h("strong", null, "Administrator: "), a.adminResponse]) : null,
            T.timeline(a.history.slice().reverse().map(function (x) { return { title: A.statuses[x.status] || x.status, by: x.by, at: x.at, note: x.note }; })),
            reply ? reply.wrap : null, att ? att.wrap : null,
          ]),
          actions: a.canRespond ? [{ label: "Close" }, { label: "Send reply", primary: true, onClick: function () {
            return api.respondToAppeal(ctx.token, a.reference, { message: reply.input.value, attachmentName: att.input.value || null })
              .then(function () { T.announce("Reply sent. The appeal is under review again."); reload(); });
          } }] : [{ label: "Close" }] });
      }, function (err) { T.showError(ctx.alert, err); });
    }

    function compose(pre) {
      var cat = T.field({ label: "Category", type: "select", options: Object.keys(A.categories).map(function (k) { return [k, A.categories[k]]; }), value: pre.category || "technical" });
      var sub = T.field({ label: "Subject (optional)", type: "select", options: [["", "—"]] });
      var cls = T.field({ label: "Class (optional)", type: "select", options: [["", "—"]] });
      var exam = T.field({ label: "Examination", type: "select", options: [["", "—"]], hint: "Needed for an academic record correction." });
      var stu = T.field({ label: "Student number", value: pre.student || "", maxlength: 20, hint: "Needed for an academic record correction." });
      var desc = T.field({ label: "Description", type: "textarea", rows: 5, maxlength: A.descriptionMax, hint: A.descriptionMin + "–" + A.descriptionMax + " characters. Do not include passwords or personal security data." });
      var att = T.field({ label: "Attachment name (optional)", maxlength: 120 });
      Promise.all([api.listSubjects(ctx.token), api.listClasses(ctx.token), api.listExams(ctx.token)]).then(function (r) {
        r[0].forEach(function (s) { sub.input.appendChild(h("option", { value: s.id }, s.code)); });
        r[1].forEach(function (c) { cls.input.appendChild(h("option", { value: c.id }, c.subjectCode + " · " + c.section)); });
        r[2].forEach(function (e) { exam.input.appendChild(h("option", { value: e.id }, e.title + " — " + e.section)); });
        if (pre.exam) exam.input.value = pre.exam;
      });
      var key = api.idempotencyKey("apl");
      T.dialog({ title: "New appeal", eyebrow: "Appeal Center", wide: true,
        body: h("div", { class: "stack" }, [cat.wrap, h("div", { class: "t-row" }, [sub.wrap, cls.wrap]), h("div", { class: "t-row" }, [exam.wrap, stu.wrap]), desc.wrap, att.wrap]),
        actions: [{ label: "Cancel" }, { label: "Submit appeal", primary: true, onClick: function () {
          ui.setFieldError(desc.input, "");
          if (desc.input.value.trim().length < A.descriptionMin) { ui.setFieldError(desc.input, "Describe the issue in at least " + A.descriptionMin + " characters."); desc.input.focus(); return true; }
          return api.submitAppeal(ctx.token, { category: cat.input.value, subjectId: sub.input.value || null, classId: cls.input.value || null,
            examId: exam.input.value || null, studentNo: stu.input.value.trim() || null, description: desc.input.value, attachmentName: att.input.value || null, idempotencyKey: key })
            .then(function (a) { T.announce("Appeal " + a.reference + " submitted."); T.setParam("new", ""); reload(); }, function (err) { key = api.idempotencyKey("apl"); throw err; });
        } }] });
    }

    reload().then(function () {
      var n = T.param("new");
      if (n && A.categories[n]) compose({ category: n, exam: T.param("exam"), student: T.param("student") });
      else if (T.param("ref")) open(T.param("ref"));
    });
  });
})(window.ExamApp);
