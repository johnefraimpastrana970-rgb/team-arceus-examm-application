/* ==========================================================================
   TEACHER ACCESS — Grades and Results.
   Objective items are graded automatically by the server; essays need the
   teacher. Any item can be overridden. Saving keeps a draft; "Finalize"
   locks the grade (changing it later needs an Academic record correction
   in the Appeal Center). Results are released per examination only when
   every submission is final. Live release authorization is enforced by
   the database for the assigned teacher; demo release uses its mock policy.
   Every change is recorded in the submission's history.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var cfg = ExamApp.teacherConfig, X = cfg.exams, R = cfg.routes;

  function answerText(it) {
    var r = it.response;
    if (r == null || r === "") return "(no answer)";
    if (it.type === "mcq") { var o = (it.options || []).filter(function (x) { return x.id === r; })[0]; return o ? o.label : String(r); }
    if (it.type === "tf") return r === true ? "True" : r === false ? "False" : String(r);
    if (Array.isArray(r)) return r.join(", ");
    return String(r);
  }
  function keyText(it) {
    if (it.type === "mcq") { var o = (it.options || []).filter(function (x) { return x.id === it.key; })[0]; return o ? o.label : "—"; }
    if (it.type === "tf") return it.key === true ? "True" : it.key === false ? "False" : "—";
    if (it.type === "identification") return (it.key || []).join(" / ") || "—";
    if (it.type === "enumeration") return it.key ? "Any " + it.key.count + " of: " + it.key.items.map(function (v) { return v.join(" / "); }).join("; ") : "—";
    return it.guide ? "Guide: " + it.guide : "Graded by you";
  }

  T.page("grades", function (ctx) {
    ctx.root.appendChild(T.pageHead("Grades & Results", "Review submissions, grade essays, finalize and release results."));
    var pick = T.field({ label: "Examination", type: "select", options: [["", "Loading…"]] });
    ctx.root.appendChild(h("div", { class: "t-toolbar" }, h("div", { class: "t-filter__wide" }, pick.wrap)));
    var box = h("div");
    ctx.root.appendChild(box);

    api.listExams(ctx.token).then(function (list) {
      var exams = list.filter(function (e) { return (e.status === "published" || e.status === "archived") && Date.parse(e.availableAt) <= Date.now(); })
        .sort(function (a, b) { return b.availableAt.localeCompare(a.availableAt); });
      pick.input.innerHTML = "";
      if (!exams.length) { T.empty(box, "No examinations to grade", "Published examinations appear here once they open."); return; }
      exams.forEach(function (e) { pick.input.appendChild(h("option", { value: e.id }, e.title + " — " + e.subjectCode + " · " + e.section)); });
      var want = T.param("exam");
      if (want && exams.some(function (e) { return e.id === want; })) pick.input.value = want;
      load();
    }, function (err) { T.showError(ctx.alert, err); });
    pick.input.addEventListener("change", function () { T.setParam("exam", pick.input.value); load(); });

    function load() {
      T.loadRegion(box, "Loading submissions", function () {
        return api.listSubmissions(ctx.token, pick.input.value).then(draw);
      });
    }

    function draw(d) {
      box.innerHTML = "";
      var s = d.summary, e = d.exam;
      box.appendChild(h("nav", { class: "t-quick", "aria-label": "Related" }, [
        h("a", { class: "btn btn--ghost btn--sm", href: T.links.examPreview(e.id) }, "Open examination"),
        h("a", { class: "btn btn--ghost btn--sm", href: T.links.cls(e.classId) }, "Class " + e.section),
        h("a", { class: "btn btn--ghost btn--sm", href: T.links.students(e.classId) }, "Students"),
        h("a", { class: "btn btn--ghost btn--sm", href: T.links.report(e.subjectId) }, "Subject report"),
      ]));
      box.appendChild(h("ul", { class: "cr-stats cr-stats--5", "aria-label": "Summary" }, [
        ["Enrolled", s.enrolled], ["Submitted", s.submitted], ["Need grading", s.needsGrading], ["Final", s.final], ["Average", s.average == null ? "—" : s.average + "%"],
      ].map(function (p) { return h("li", { class: "cr-stat cut-frame" }, [h("span", { class: "cr-stat__value" }, String(p[1])), h("span", { class: "cr-stat__label" }, p[0])]); })));

      var rel = h("div", { class: "t-release cut-frame" });
      if (s.released) rel.appendChild(h("p", null, [h("strong", null, "Results released. "), "Students can see their scores and feedback."]));
      else {
        rel.appendChild(h("p", null, s.canRelease ? "All submissions are final. You can release the results." : "Release becomes available when every submission is finalized" + (s.missing ? " (missing submissions do not block it)" : "") + "."));
        rel.appendChild(T.btn("Release results", { primary: true, disabled: !s.canRelease, onClick: function () {
          T.confirm({ title: "Release results for " + e.title + "?", confirmLabel: "Release",
            message: s.submitted + " student(s) will see their score and feedback. Finalized grades stay locked." })
            .then(function (y) { if (y) api.releaseResults(ctx.token, e.id).then(function (r) { T.announce(r.released + " results released."); load(); }, function (err) { T.showError(ctx.alert, err); load(); }); });
        } }));
      }
      box.appendChild(rel);
      integrity(e);

      if (!d.submissions.length) return T.empty(box, "No students", "Nobody is enrolled in this class.");
      box.appendChild(T.table([
        { label: "Student", render: function (r) { return h("div", null, [r.fullName, h("p", { class: "t-cell-note" }, r.studentNo)]); } },
        { label: "Submitted", render: function (r) { return r.submittedAt ? ui.formatDate(r.submittedAt) : "—"; } },
        { label: "Score", num: true, render: function (r) { return r.submissionId ? (r.score == null ? r.partial + " + " + r.pending + " ungraded" : r.score + " / " + r.total + " (" + r.percentage + "%)") : "—"; } },
        { label: "Status", render: function (r) { return h("span", null, [T.statusChip(r.status), r.released ? h("span", { class: "t-cell-note" }, " released") : null]); } },
        { label: "Actions", render: function (r) {
          return r.submissionId ? T.btn(r.status === "final" ? "View" : "Grade", { primary: r.status === "needs-grading", onClick: function () { grade(r.submissionId); }, aria: (r.status === "final" ? "View " : "Grade ") + r.fullName }) : "—";
        } },
      ], d.submissions, { label: "Submissions" }));
    }

    /* Secure examination warnings (exam-lockdown.js on the student's page):
       left full screen, switched windows, screenshot keys… per student. */
    var KIND = { "fullscreen-exit": "left full screen", "tab-hidden": "switched tab", "window-blur": "switched window/app",
      "pointer-left": "mouse left the screen", "split-screen": "split/resized window", "second-display": "second display",
      screenshot: "screenshot key", print: "printing", "page-left": "closed/reloaded the page",
      copy: "copy attempt", cut: "cut attempt", paste: "paste attempt", drop: "drag-and-drop attempt", "right-click": "right-click attempt",
      shortcut: "restricted shortcut", repeated: "repeated violations", "session-interrupted": "session interrupted", "access-denied": "unauthorized access attempt" };
    function integrity(e) {
      var A = ExamApp.portalAcademicApi && ExamApp.portalAcademicApi.teacher;
      if (!A || typeof A.listExamIntegrity !== "function" || !ctx.session.identitySession) return;
      var wbox = h("div", null, h("p", { class: "text-muted" }, "Loading warnings…"));
      box.appendChild(T.section("Secure examination warnings", wbox, { actions: [
        h("a", { class: "btn btn--ghost btn--sm", href: T.links.violations(e.id) }, "Full violation report") ] }));
      A.listExamIntegrity(e.id).then(function (rows) {
        wbox.innerHTML = "";
        if (!rows.length) { wbox.appendChild(h("p", { class: "text-muted" }, "No warnings: no student left the secure examination screen.")); return; }
        wbox.appendChild(h("p", { class: "text-muted t-cell-note" }, "Each warning means the examination was locked on the student's screen until they returned. Review them before finalizing grades; a warning alone does not prove cheating (for example, a notification can take focus)."));
        wbox.appendChild(T.table([
          { label: "Student", render: function (r) { return h("div", null, [r.name, h("p", { class: "t-cell-note" }, r.studentId)]); } },
          { label: "Warnings", num: true, render: function (r) { return String(r.warnings); } },
          { label: "What happened", render: function (r) {
            return Object.keys(r.kinds || {}).map(function (k) { return r.kinds[k] + "× " + (KIND[k] || k); }).join(", ");
          } },
          { label: "Last", render: function (r) { return r.lastAt ? ui.formatDate(r.lastAt) : "—"; } },
        ], rows, { label: "Secure examination warnings" }));
      }, function (err) {
        wbox.innerHTML = "";
        wbox.appendChild(h("p", { class: "text-muted" }, err && /PGRST202|Could not find the function|not found/i.test(err.message || "")
          ? "Warnings are not available until the database update is installed."
          : "Warnings could not be loaded: " + ui.errorMessage(err)));
      });
    }

    function grade(id) {
      api.getSubmission(ctx.token, id).then(function (sub) {
        var final = sub.status === "final";
        var inputs = {};
        var totalEl = h("strong");
        function recalc() {
          var t = 0, p = 0;
          sub.items.forEach(function (it) {
            var v = inputs[it.id] ? inputs[it.id].value : null;
            var n = v === "" || v == null ? (it.type === "essay" ? null : it.auto) : +v;
            if (n == null) p++; else t += n;
          });
          totalEl.textContent = Math.round(t * 100) / 100 + " / " + sub.total + (p ? " · " + p + " ungraded" : "");
        }
        var list = h("ol", { class: "t-grade-list" }, sub.items.map(function (it, i) {
          var inp = h("input", { class: "input t-points", type: "number", min: 0, max: it.points, step: 0.5, disabled: final, "aria-label": "Points for question " + (i + 1) + " (max " + it.points + ")" });
          inp.value = it.manual != null ? it.manual : it.type === "essay" ? "" : "";
          inp.placeholder = it.auto != null ? String(it.auto) : "—";
          inp.addEventListener("input", recalc);
          inputs[it.id] = inp;
          return h("li", { class: "t-grade cut-frame" + (it.type === "essay" ? " t-grade--essay" : "") }, [
            h("p", { class: "t-preview-q__meta" }, X.questionTypes[it.type] + " · " + it.points + " pts" + (it.auto != null ? " · auto: " + it.auto : "")),
            h("p", { class: "t-preview-q__prompt" }, it.prompt),
            h("p", { class: "t-grade__answer" }, [h("span", { class: "field__label" }, "Answer: "), answerText(it)]),
            h("p", { class: "t-grade__key text-muted" }, "Key: " + keyText(it)),
            h("div", { class: "t-grade__pts" }, [h("div", { class: "input-frame cut-frame cut-frame--sm" }, inp), h("span", { class: "text-muted" }, it.type === "essay" ? "points" : "override (empty = automatic)")]),
          ]);
        }));
        var fb = T.field({ label: "Feedback to the student", type: "textarea", rows: 3, value: sub.feedback, maxlength: 2000 });
        if (final) fb.input.disabled = true;
        recalc();
        function points() { var o = {}; Object.keys(inputs).forEach(function (k) { o[k] = inputs[k].value === "" ? null : inputs[k].value; }); return o; }
        function send(finalize) {
          return api.saveGrade(ctx.token, sub.id, { points: points(), feedback: fb.input.value, finalize: finalize, baseVersion: sub.version })
            .then(function (r) { T.announce(finalize ? "Grade finalized: " + r.score + " / " + r.total : "Grading draft saved."); load(); },
              function (err) { if (err.code === "VERSION_CONFLICT") err.message += " Close this window and open the submission again to see the latest grade."; throw err; });
        }
        T.dialog({ title: sub.student.fullName, eyebrow: sub.exam.title + " · " + sub.student.studentNo, xwide: true,
          lead: "Submitted " + ui.formatDate(sub.submittedAt) + " · attempt " + sub.attemptNo,
          body: h("div", { class: "stack" }, [
            final ? h("p", { class: "notice" }, [h("strong", null, "Finalized. "), "This grade is locked. To correct it, ",
              h("a", { href: R.appeals + "?new=record-correction&exam=" + encodeURIComponent(sub.exam.id) + "&student=" + encodeURIComponent(sub.student.studentNo) }, "request an Academic record correction"), "."]) : null,
            h("p", { class: "t-grade__total" }, ["Total: ", totalEl]),
            list, fb.wrap,
            sub.history.length ? h("details", { class: "t-history" }, [h("summary", null, "Grading history (" + sub.history.length + ")"),
              T.timeline(sub.history.map(function (x) { return { title: x.action, by: x.by, at: x.at, note: x.detail }; }))]) : null,
          ]),
          actions: final ? [{ label: "Close" }] : [{ label: "Close" }, { label: "Save draft", onClick: function () { return send(false); } },
            { label: "Finalize grade", primary: true, onClick: function (dlg) {
              return T.confirm({ title: "Finalize this grade?", message: "It becomes locked. Later changes need an approved correction.", confirmLabel: "Finalize" })
                .then(function (y) { if (!y) return true; return send(true); });
            } }] });
      }, function (err) { T.showError(ctx.alert, err); });
    }
  });
})(window.ExamApp);
