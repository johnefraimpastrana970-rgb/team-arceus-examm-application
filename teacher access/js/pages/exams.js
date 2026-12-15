/* ==========================================================================
   TEACHER ACCESS — Examination Management Center.
   Lifecycle: Draft → (Submit) → Ready → Published → Archived
   No examination type needs department approval. Every button is a
   request — the server decides, and its answer is shown.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h;
  var R = ExamApp.teacherConfig.routes;
  var FILTERS = [["", "All"], ["draft", "Drafts"], ["pending", "Pending"], ["returned", "Returned"], ["approved", "Approved"], ["published", "Published"], ["archived", "Archived"]];

  T.page("exams", function (ctx) {
    var can = function (a) { return ExamApp.teacherPolicy.can(ctx.profile, a); };
    var status = T.param("status");
    var q = "";
    var X = ctx.session && ctx.session.identitySession ? ExamApp.teacherTransfer : null;   // live sign-in
    ctx.root.appendChild(T.pageHead("Examination Center", "Create, post and manage your examinations. No approval is needed.", X ? [
      T.btn("New examination", { primary: true, onClick: newExam }),
      T.btn("Import examination", { onClick: function () {
        X.importExam(ctx, { classId: T.param("class") || undefined, onDone: function (exam) {
          window.location.href = R.examEditor + "?id=" + encodeURIComponent(exam.id);
        } });
      } }),
      h("a", { class: "btn btn--ghost btn--sm", href: R.examPosts }, "Post an Exam"),
    ] : [
      T.btn("New examination", { primary: true, onClick: newExam }),
      can("upload.manage") && can("exam.code") ? h("a", { class: "btn btn--ghost btn--sm", href: R.examPosts + "?new=1" }, "Post an exam (file + code)") : null,
      can("exam.code") ? h("a", { class: "btn btn--ghost btn--sm", href: R.examCodes }, "Exam codes") : null,
      can("upload.manage") ? h("a", { class: "btn btn--ghost btn--sm", href: R.uploads }, "Upload Center") : null,
    ]));
    var search = T.field({ label: "Search examinations", type: "search", placeholder: "Title, type or section" });
    var timer;
    search.input.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(function () { q = search.input.value.trim().toLowerCase(); draw(); }, 200); });
    ctx.root.appendChild(h("div", { class: "t-toolbar" }, [T.chips(FILTERS, status, function (v) { status = v; T.setParam("status", v); draw(); }, "Status"), h("div", { class: "cr-search" }, search.wrap)]));
    var box = h("div");
    ctx.root.appendChild(box);
    var all = [];

    function reload() {
      return T.loadRegion(box, "Loading examinations", function () {
        return api.listExams(ctx.token).then(function (list) { all = list; draw(); });
      });
    }

    function draw() {
      box.innerHTML = "";
      var rows = all.filter(function (e) {
        return (!status || e.status === status) && (!q || (e.title + " " + e.type + " " + e.section + " " + e.subjectCode).toLowerCase().indexOf(q) !== -1);
      });
      if (!rows.length) return T.empty(box, "No examinations", status ? "No examinations with this status." : "Create your first examination.");
      box.appendChild(T.table([
        { label: "Examination", render: function (e) {
          return h("div", null, [h("a", { href: R.examPreview + "?id=" + encodeURIComponent(e.id) }, e.title),
            e.reviewNote && e.status === "returned" ? h("p", { class: "t-cell-note t-cell-note--warn" }, "Returned: " + e.reviewNote) : null,
          ]);
        } },
        { label: "Type", render: function (e) { return e.type; } },
        { label: "Class", render: function (e) { return h("a", { href: T.links.cls(e.classId) }, e.subjectCode + " · " + e.section); } },
        { label: "Opens", render: function (e) { return e.availableAt ? T.dayTime(e.availableAt) : "Not set"; } },
        { label: "Items", num: true, render: function (e) { return e.questionCount + " / " + e.totalPoints + " pts"; } },
        { label: "Status", render: function (e) { return T.statusChip(e.status); } },
        { label: "Actions", render: actions },
      ], rows, { label: "Examinations" }));
    }

    function actions(e) {
      if (X) return liveActions(e);
      var a = [];
      var editable = e.status === "draft" || e.status === "returned";
      if (editable && !e.classArchived) a.push(h("a", { class: "btn btn--ghost btn--sm", href: R.examEditor + "?id=" + encodeURIComponent(e.id) }, "Edit"));
      a.push(h("a", { class: "btn btn--ghost btn--sm", href: R.examPreview + "?id=" + encodeURIComponent(e.id) }, "Preview"));
      if (editable && !e.classArchived) a.push(T.btn("Submit", { onClick: function () { run("submitExam", e, "Submitted. " + (e.requiresApproval ? "The department will review it." : "No approval needed — you can publish it now.")); } }));
      if (e.status === "approved" || (e.status === "draft" && !e.requiresApproval && can("exam.publishDirect"))) a.push(T.btn("Publish", { primary: true, onClick: function () { publish(e); } }));
      if (e.status !== "archived" && can("upload.manage")) a.push(h("a", { class: "btn btn--ghost btn--sm", href: T.links.uploads(e.id) }, "Files"));
      if ((e.status === "approved" || e.status === "published") && can("exam.code")) a.push(h("a", { class: "btn btn--ghost btn--sm", href: R.examCodes + "?exam=" + encodeURIComponent(e.id) }, "Codes"));
      if (e.status === "published" || e.status === "archived") a.push(h("a", { class: "btn btn--ghost btn--sm", href: R.grades + "?exam=" + encodeURIComponent(e.id) }, "Grades"));
      a.push(T.btn("Duplicate", { onClick: function () { duplicate(e); } }));
      if (e.status !== "archived" && e.status !== "pending") a.push(T.btn("Archive", { danger: true, onClick: function () { archive(e); } }));
      return h("div", { class: "t-row-actions" }, a);
    }

    /* Live database: only what the database supports (no file uploads / exam codes yet). */
    function liveActions(e) {
      var a = [];
      var editable = e.status === "draft" || e.status === "returned";
      var step = X.postStep(e);
      if (editable && !e.classArchived) a.push(h("a", { class: "btn btn--ghost btn--sm", href: R.examEditor + "?id=" + encodeURIComponent(e.id) }, "Edit"));
      a.push(h("a", { class: "btn btn--ghost btn--sm", href: R.examPreview + "?id=" + encodeURIComponent(e.id) }, "Preview"));
      if (step) a.push(T.btn(step.label, { primary: true, onClick: function () {
        X.postExam(ctx, e).then(function (res) { if (res) reload(); }, function (err) {
          T.showError(ctx.alert, err, { title: "Not posted" });
          if (err && (err.code === "VERSION_CONFLICT" || err.code === "APPROVAL_REQUIRED")) reload();
        });
      } }));
      if (e.status === "published" || e.status === "archived") a.push(h("a", { class: "btn btn--ghost btn--sm", href: R.grades + "?exam=" + encodeURIComponent(e.id) }, "Grades"));
      a.push(T.btn("Export", { onClick: function () { X.exportExam(ctx, e.id).catch(function (err) { T.showError(ctx.alert, err); }); }, aria: "Export " + e.title }));
      a.push(T.btn("Duplicate", { onClick: function () { duplicate(e); } }));
      if (e.status !== "archived" && e.status !== "pending") a.push(T.btn("Archive", { danger: true, onClick: function () { archive(e); } }));
      return h("div", { class: "t-row-actions" }, a);
    }

    function run(method, e, okMsg) {
      return api[method](ctx.token, e.id, { baseVersion: e.version }).then(function () { T.announce(okMsg); reload(); },
        function (err) { T.showError(ctx.alert, err); if (err.code === "VERSION_CONFLICT") reload(); });
    }

    function publish(e) {
      T.confirm({ title: "Publish " + e.title + "?", confirmLabel: "Publish",
        message: "Students in " + e.subjectCode + " · " + e.section + " will see it and can start it when it opens (" + (e.availableAt ? T.dayTime(e.availableAt) : "not set") + ")." })
        .then(function (y) { if (y) run("publishExam", e, "Published."); });
    }

    function archive(e) {
      T.confirm({ title: "Archive " + e.title + "?", confirmLabel: "Archive", message: "Archived examinations stay in your records (with their grades) but cannot be edited, published or joined. Its active codes are deactivated." })
        .then(function (y) { if (y) run("archiveExam", e, "Archived."); });
    }

    function duplicate(e) {
      api.duplicateExam(ctx.token, e.id, { idempotencyKey: api.idempotencyKey("dup") }).then(function (n) {
        T.announce("Copy created as a draft.");
        window.location.href = R.examEditor + "?id=" + encodeURIComponent(n.id);
      }, function (err) { T.showError(ctx.alert, err); });
    }

    function newExam() {
      api.listClasses(ctx.token).then(function (cls) {
        // Live: only provisioned, active classes can hold examinations.
        if (X) cls = cls.filter(function (c) { return c.classId && c.classStatus === "active" && c.assignmentStatus === "active"; });
        if (!cls.length) return T.showError(ctx.alert, { message: "You need an active class before creating an examination." }, { title: "No classes" });
        var f = T.field({ label: "Class", type: "select", options: cls.map(function (c) { return [c.id, c.subjectCode + " · " + c.section + " — " + c.subjectTitle]; }), value: T.param("class") || undefined });
        T.dialog({ title: "New examination", eyebrow: "Examination Center", body: f.wrap,
          actions: [{ label: "Cancel" }, { label: "Continue", primary: true, onClick: function () { window.location.href = R.examEditor + "?class=" + encodeURIComponent(f.input.value); } }] });
      }, function (err) { T.showError(ctx.alert, err); });
    }

    reload().then(function () { if (T.param("new") === "1") { T.setParam("new", ""); newExam(); } });
  });
})(window.ExamApp);
