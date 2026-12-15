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
        ["Kind", e.kind === "quiz" ? (e.practice ? "Practice quiz (not graded)" : "Graded quiz") + " · opened from the class" : "Formal examination"],
        e.kind === "formal" ? ["Examination code", e.codeRequired ? "Students must enter a code" : "Not required"] : null].filter(Boolean)));

      var info = e.info || {};
      var CAT = ExamApp.mathCatalog;
      box.appendChild(T.section("About this assessment", T.kv([
        ["About", info.about || "Not written yet"],
        ["Topics", (info.topics || []).join(", ") || "None"],
        ["Subtopics", (info.subtopics || []).join(", ") || "None"],
        ["Level", info.level || "Not set"],
        ["Grading", X.gradingMethods[info.gradingMethod] || "—"],
        info.description ? ["Description", info.description] : null,
        info.objectives ? ["Objectives", info.objectives] : null,
        ["Math symbols", CAT && e.math ? (CAT.normalizeGroups(e.math.groups).map(function (g) { return CAT.group(g).label; }).join(", ") +
          (e.math.approved ? " (approved)" : " (not approved yet)")) : "—"],
      ].filter(Boolean))));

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
        h("p", { class: "t-preview-q__prompt", id: "pv-prompt-" + q.id }, q.prompt || "(no question text)"),
        q.image ? h("img", { class: "t-q__img", src: q.image.dataUrl, alt: q.image.alt || "" }) : null,
      ]);
      if (q.type === "mcq") li.appendChild(h("ol", { class: "t-preview-choices", type: "A" }, q.options.map(function (o) {
        return h("li", { class: showKey && o.id === q.answer ? "is-key" : null }, [o.label || "(empty choice)", showKey && o.id === q.answer ? h("strong", null, " — correct") : null]);
      })));
      else if (q.type === "tf") li.appendChild(h("p", { class: "text-muted" }, showKey ? "Answer: " + (q.answer === true ? "True" : q.answer === false ? "False" : "not set") : "True / False"));
      else if (q.type === "identification") li.appendChild(h("p", { class: "text-muted" }, showKey ? "Accepted: " + ((q.answer || []).join(", ") || "none set") : "Short answer"));
      else if (q.type === "math") li.appendChild(mathQuestion(q));
      else if (q.type === "enumeration") li.appendChild(h("p", { class: "text-muted" }, showKey
        ? "Give " + q.answer.count + " of: " + (q.answer.items.map(function (v) { return v.join(" / "); }).join("; ") || "none set")
        : "List " + q.answer.count + " item" + (q.answer.count > 1 ? "s" : "")));
      else li.appendChild(h("p", { class: "text-muted" }, showKey && q.guide ? "Grading guide: " + q.guide : "Essay answer"));
      return li;
    }

    /* The student's solution editor with this question's symbols — a sandbox:
       nothing typed here is saved. With the key on, the grading setup too. */
    function mathQuestion(q) {
      var wrap = h("div", { class: "t-preview-math" });
      var modes = X.math.modes;
      wrap.appendChild(h("p", { class: "text-muted" }, "Solution: " + modes[q.solution] + " · Final answer: " + modes[q.final] +
        (q.answer && q.answer.showUnit && q.answer.unit ? " · Unit shown to students: " + q.answer.unit : "")));
      var ME = ExamApp.mathEditor, TOP = ExamApp.mathTopics;
      if (ME && TOP) {
        var holder = h("div");
        wrap.appendChild(h("p", { class: "t-preview-math__try" }, "Try it as a student. Nothing you type here is saved."));
        wrap.appendChild(holder);
        var promptId = "pv-prompt-" + q.id;
        ME.mount(holder, {
          idPrefix: "pv-" + q.id,
          groups: TOP.resolve((exam.math && exam.math.groups) || [], q.symbols),
          solution: q.solution, final: q.final,
          unitHint: q.answer && q.answer.showUnit ? q.answer.unit : "",
          describedBy: promptId,
        });
      }
      if (showKey) {
        var R = ExamApp.mathRender, a = q.answer || {};
        var key = h("div", { class: "t-preview-key" }, [h("p", null, [h("strong", null, "Grading: "), X.gradingMethods[q.grading] || q.grading])]);
        if (q.final !== "off") {
          key.appendChild(h("p", null, [h("strong", null, "Expected: ")].concat((a.answers || []).length
            ? a.answers.map(function (s, i) { return h("span", null, [i ? " or " : "", R ? R.math(s) : s]); })
            : ["not set"])));
          key.appendChild(h("p", { class: "text-muted" }, [
            a.unit ? "Unit " + a.unit + (a.unitRequired ? " (required)" : " (optional)") : "No unit",
            a.tolerance && a.tolerance.rel ? " · tolerance " + Math.round(a.tolerance.rel * 10000) / 100 + " %" : " · exact",
            a.sigFigs ? " · " + a.sigFigs + " significant figures" : "",
          ].join("")));
        }
        if (q.grading === "partial" && q.rubric && q.rubric.length) {
          key.appendChild(h("ol", { class: "cr-list" }, q.rubric.map(function (r) { return h("li", null, r.label + " — " + r.points + " pt" + (r.points === 1 ? "" : "s")); })));
        }
        if (q.guide) key.appendChild(h("p", null, [h("strong", null, "Grading instructions: "), q.guide]));
        wrap.appendChild(key);
      }
      return wrap;
    }
  });
})(window.ExamApp);
