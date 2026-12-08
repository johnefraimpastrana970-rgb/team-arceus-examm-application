/* ==========================================================================
   TEACHER ACCESS — Examination preview.
   Shows the examination the way students will see it: no answer keys and
   no grading guides. The teacher can switch the key on for checking; that
   view is clearly marked and never shown to students.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var cfg = ExamApp.teacherConfig, X = cfg.exams, R = cfg.routes;

  T.page("exams", function (ctx) {
    var id = T.param("id");
    var box = h("div");
    ctx.root.appendChild(box);
    var showKey = false, exam = null;

    T.loadRegion(box, "Loading examination", function () {
      return api.getExam(ctx.token, id).then(function (e) { exam = e; draw(); });
    });

    function draw() {
      var e = exam;
      box.innerHTML = "";
      document.title = e.title + " · Preview · Teacher Portal";
      var editable = e.status === "draft" || e.status === "returned";
      box.appendChild(T.pageHead(e.title, e.subjectCode + " · " + e.section + " · " + e.type, [
        h("a", { class: "btn btn--ghost btn--sm", href: R.exams }, "Examination Center"),
        editable && !e.classArchived ? h("a", { class: "btn btn--ghost btn--sm", href: R.examEditor + "?id=" + encodeURIComponent(e.id) }, "Edit") : null,
        T.btn(showKey ? "Hide answer key" : "Show answer key", { onClick: function () { showKey = !showKey; draw(); } }),
      ]));
      /* Everything related to this examination, one click away. */
      var can = function (a) { return ExamApp.teacherPolicy.can(ctx.profile, a); };
      box.appendChild(h("nav", { class: "t-quick", "aria-label": "Related" }, [
        h("a", { class: "btn btn--ghost btn--sm", href: T.links.cls(e.classId) }, "Class " + e.section),
        (e.status === "approved" || e.status === "published") && can("exam.code") ? h("a", { class: "btn btn--ghost btn--sm", href: T.links.codes(e.id) }, "Codes (" + e.codeCount + ")") : null,
        can("upload.manage") ? h("a", { class: "btn btn--ghost btn--sm", href: T.links.uploads(e.id) }, "Files (" + e.uploadCount + ")") : null,
        e.status === "published" || e.status === "archived" ? h("a", { class: "btn btn--ghost btn--sm", href: T.links.grades(e.id) }, "Grades (" + e.submissionCount + " submissions)") : null,
        h("a", { class: "btn btn--ghost btn--sm", href: T.links.report(e.subjectId) }, "Subject report"),
      ]));
      box.appendChild(h("p", { class: "notice t-preview-note" }, showKey
        ? [h("strong", null, "Answer key visible. "), "Only you can see this view."]
        : [h("strong", null, "Student view. "), "Answer keys and grading guides are hidden, exactly as students will see them."]));

      box.appendChild(T.kv([["Status", T.statusChip(e.status)], ["Format", X.formats[e.examType] || e.examType],
        ["Opens", e.availableAt ? ui.formatDate(e.availableAt) : "Not set"], ["Closes", e.deadline ? ui.formatDate(e.deadline) : "Not set"],
        ["Duration", e.durationMinutes + " minutes"], ["Attempts", String(e.attemptsAllowed)], ["Questions", e.questionCount + " · " + e.totalPoints + " points"],
        ["Shuffling", [e.settings.shuffleQuestions ? "questions" : null, e.settings.shuffleChoices ? "choices" : null].filter(Boolean).join(" and ") || "Off"],
        ["Tools", (e.settings.tools || []).map(function (t) { return t === "calculator" ? "Calculator" : "Formula sheet"; }).join(", ") || "None"],
        ["Approval", e.requiresApproval ? "Required (department)" : "Not required"]]));

      if (e.instructions) box.appendChild(T.section("Instructions", h("ul", { class: "cr-list" }, e.instructions.split("\n").filter(Boolean).map(function (l) { return h("li", null, l); }))));

      var n = 0;
      e.sections.forEach(function (s) {
        var ol = h("ol", { class: "t-preview-list", start: String(n + 1) });
        s.questions.forEach(function (q) { n++; ol.appendChild(question(q)); });
        box.appendChild(T.section(s.title, s.questions.length ? ol : h("p", { class: "text-muted" }, "No questions.")));
      });
      if (!n) { var d = h("div"); T.empty(d, "No questions yet", "Add questions in the editor."); box.appendChild(d); }

      if (e.history && e.history.length) box.appendChild(T.section("History", T.timeline(e.history.map(function (x) {
        return { title: T.STATUS[x.status] || x.status, by: x.by, at: x.at, note: x.note };
      }))));
    }

    function question(q) {
      var li = h("li", { class: "t-preview-q cut-frame" }, [
        h("p", { class: "t-preview-q__meta" }, X.questionTypes[q.type] + " · " + q.points + " pt" + (q.points === 1 ? "" : "s")),
        h("p", { class: "t-preview-q__prompt" }, q.prompt || "(no question text)"),
        q.image ? h("img", { class: "t-q__img", src: q.image.dataUrl, alt: q.image.alt || "" }) : null,
      ]);
      if (q.type === "mcq") li.appendChild(h("ol", { class: "t-preview-choices", type: "A" }, q.options.map(function (o) {
        return h("li", { class: showKey && o.id === q.answer ? "is-key" : null }, [o.label || "(empty choice)", showKey && o.id === q.answer ? h("strong", null, " — correct") : null]);
      })));
      else if (q.type === "tf") li.appendChild(h("p", { class: "text-muted" }, showKey ? "Answer: " + (q.answer === true ? "True" : q.answer === false ? "False" : "not set") : "True / False"));
      else if (q.type === "identification") li.appendChild(h("p", { class: "text-muted" }, showKey ? "Accepted: " + ((q.answer || []).join(", ") || "none set") : "Short answer"));
      else if (q.type === "enumeration") li.appendChild(h("p", { class: "text-muted" }, showKey
        ? "Give " + q.answer.count + " of: " + (q.answer.items.map(function (v) { return v.join(" / "); }).join("; ") || "none set")
        : "List " + q.answer.count + " item" + (q.answer.count > 1 ? "s" : "")));
      else li.appendChild(h("p", { class: "text-muted" }, showKey && q.guide ? "Grading guide: " + q.guide : "Essay answer"));
      return li;
    }
  });
})(window.ExamApp);
