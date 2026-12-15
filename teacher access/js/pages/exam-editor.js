/* ==========================================================================
   TEACHER ACCESS — Examination editor (question builder).
   exam-editor.html?id=<examId>     edit a draft / returned examination
   exam-editor.html?class=<classId> new examination for one of your classes

   Never loses work:
     • A local recovery copy is written ~1.5 s after each change (this
       browser only, scoped to the signed-in teacher) and removed after a
       successful save. On reopening, a newer local copy is offered back.
     • Leaving with unsaved changes asks first (beforeunload).
     • Saves carry baseVersion. If the examination changed elsewhere the
       server refuses (VERSION_CONFLICT) and the teacher chooses: load the
       latest version, or keep editing their copy — never a silent overwrite.
   The server re-validates and sanitizes everything (see teacher-mock-exams).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var cfg = ExamApp.teacherConfig, X = cfg.exams, R = cfg.routes;
  var MAX_IMAGE = 500 * 1024;

  function rid(p) { var b = new Uint8Array(4); crypto.getRandomValues(b); return p + Array.prototype.map.call(b, function (x) { return x.toString(36); }).join("").slice(0, 7); }

  function blankQuestion(type) {
    var q = { id: rid("q-"), type: type, prompt: "", points: 1 };
    if (type === "mcq") { q.options = [{ id: "a", label: "" }, { id: "b", label: "" }, { id: "c", label: "" }, { id: "d", label: "" }]; q.answer = null; }
    if (type === "tf") q.answer = null;
    if (type === "identification") q.answer = [];
    if (type === "enumeration") q.answer = { count: 2, items: [] };
    if (type === "essay") { q.answer = null; q.guide = ""; q.points = 10; }
    if (type === "math") {
      q.points = 10; q.solution = "required"; q.final = "required"; q.grading = "manual";
      q.answer = { answers: [], unit: "", unitRequired: false, showUnit: false, tolerance: {}, sigFigs: 0 };
      q.rubric = []; q.symbols = { add: [], remove: [] }; q.guide = "";
    }
    return q;
  }

  function blankInfo() { return { about: "", description: "", objectives: "", level: "", topics: [], subtopics: [], gradingMethod: "manual" }; }
  function listText(a) { return (a || []).join(", "); }
  function textToList(s) { return String(s || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean); }

  T.page("exams", function (ctx) {
    var examId = T.param("id"), classId = T.param("class");
    var draftKey = "icct-exam.teacher-draft." + ctx.profile.employeeId + "." + (examId || "new-" + classId);
    var exam = null, version = null, serverIssues = [], dirty = false, saving = false, autosaveTimer = null;
    var classes = [];

    var head = h("div");
    var form = h("form", { class: "t-editor", novalidate: true, onsubmit: function (e) { e.preventDefault(); save(); } });
    var issuesBox = h("div", { class: "t-issues", "aria-live": "polite" });
    var statusLine = h("p", { class: "t-save-status text-muted", role: "status", "aria-live": "polite" });
    ctx.root.appendChild(head);
    ctx.root.appendChild(form);

    window.addEventListener("beforeunload", function (e) { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

    /* ---- load ------------------------------------------------------------- */
    function load() {
      T.loadRegion(form, "Loading examination", function () {
        return api.listClasses(ctx.token).then(function (cls) {
          classes = cls;
          if (examId) return api.getExam(ctx.token, examId).then(function (e) {
            if (e.status !== "draft" && e.status !== "returned") {
              form.innerHTML = "";
              T.empty(form, "This examination can no longer be edited", "It is " + (T.STATUS[e.status] || e.status).toLowerCase() + ". Duplicate it from the Examination Center to make a new version.");
              form.appendChild(h("a", { class: "btn btn--ghost btn--sm cr-retry", href: R.examPreview + "?id=" + encodeURIComponent(e.id) }, "Preview it"));
              return;
            }
            setFromServer(e);
            offerRecovery(e.updatedAt);
          });
          if (!classes.some(function (c) { return c.id === classId; })) {
            form.innerHTML = "";
            return T.empty(form, "Class not available", "Choose one of your active classes in the Examination Center.");
          }
          var startType = X.types.indexOf(T.param("type")) !== -1 ? T.param("type") : "Quiz";
          exam = { classId: classId, title: "", type: startType, examType: "mixed", instructions: "", availableAt: "", deadline: "",
            durationMinutes: X.quizTypes.indexOf(startType) !== -1 ? 30 : 60, attemptsAllowed: 1, settings: { shuffleQuestions: true, shuffleChoices: true, tools: [] },
            sections: [{ id: rid("sec-"), title: "Part I", questions: [] }],
            info: blankInfo(), math: { groups: [], approved: false }, codeRequired: false };
          version = null; serverIssues = [];
          render();
          offerRecovery(null);
        });
      });
    }

    function setFromServer(e) {
      exam = { id: e.id, classId: e.classId, title: e.title, type: e.type, examType: e.examType, instructions: e.instructions,
        availableAt: e.availableAt, deadline: e.deadline, durationMinutes: e.durationMinutes, attemptsAllowed: e.attemptsAllowed,
        settings: e.settings || { tools: [] }, sections: e.sections.length ? e.sections : [{ id: rid("sec-"), title: "Part I", questions: [] }],
        info: Object.assign(blankInfo(), e.info || {}), math: e.math || { groups: [], approved: false }, codeRequired: !!e.codeRequired,
        status: e.status, reviewNote: e.reviewNote, history: e.history };
      version = e.version; serverIssues = e.issues || [];
      dirty = false;
      render();
    }

    /* ---- local recovery copy ------------------------------------------------- */
    function readLocal() { try { return JSON.parse(localStorage.getItem(draftKey) || "null"); } catch (e) { return null; } }
    function writeLocal() {
      try { localStorage.setItem(draftKey, JSON.stringify({ savedAt: new Date().toISOString(), baseVersion: version, data: exam })); statusLine.textContent = "Unsaved changes · recovery copy kept in this browser"; }
      catch (e) { statusLine.textContent = "Unsaved changes · this browser could not keep a recovery copy (storage full)"; }
    }
    function clearLocal() { try { localStorage.removeItem(draftKey); } catch (e) { /* ignore */ } }

    function offerRecovery(serverUpdatedAt) {
      var local = readLocal();
      if (!local || !local.data) return;
      if (serverUpdatedAt && Date.parse(local.savedAt) <= Date.parse(serverUpdatedAt) && local.baseVersion === version) { clearLocal(); return; }
      T.dialog({ title: "Restore unsaved changes?", eyebrow: "Recovery copy found",
        body: h("p", null, "This browser kept a copy of changes you had not saved (" + ui.formatDate(local.savedAt) + ")." +
          (local.baseVersion != null && local.baseVersion !== version ? " The examination has been saved since then, so saving the copy will ask you to resolve the difference." : "")),
        actions: [{ label: "Discard copy", onClick: function () { clearLocal(); } },
          { label: "Restore my changes", primary: true, onClick: function () {
            var keep = { id: exam.id, status: exam.status, reviewNote: exam.reviewNote, history: exam.history };
            exam = Object.assign(local.data, keep);
            exam.info = Object.assign(blankInfo(), exam.info || {});
            exam.math = exam.math || { groups: [], approved: false };
            if (local.baseVersion != null) version = local.baseVersion;
            dirty = true; render(); statusLine.textContent = "Restored unsaved changes · not saved yet";
          } }] });
    }

    function changed() {
      dirty = true;
      statusLine.textContent = "Unsaved changes";
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(writeLocal, X.draftAutosaveMs);
      summary();
      queueSymbols();
    }

    /* ---- render ----------------------------------------------------------------- */
    function render() {
      head.innerHTML = "";
      form.innerHTML = "";
      var cls = classes.filter(function (c) { return c.id === exam.classId; })[0];
      mathClass = isMathClass(cls);
      head.appendChild(T.pageHead(exam.id ? "Edit examination" : "New examination", cls ? cls.subjectCode + " · " + cls.section + " — " + cls.subjectTitle : "", [
        h("a", { class: "btn btn--ghost btn--sm", href: R.exams }, "Examination Center"),
        exam.id ? h("a", { class: "btn btn--ghost btn--sm", href: R.examPreview + "?id=" + encodeURIComponent(exam.id) }, "Preview") : null,
      ]));
      if (exam.status === "returned" && exam.reviewNote) {
        var al = h("div", { class: "alert cut-frame" });
        ui.showAlert(al, { tone: "warning", title: "Returned by the department", message: exam.reviewNote + " Saving your edits turns it back into a draft; submit it again when ready.", focus: false });
        head.appendChild(al);
      }

      /* settings */
      var f = {
        title: T.field({ label: "Title", value: exam.title, maxlength: 160, required: true }),
        type: T.field({ label: "Examination type", type: "select", options: X.types.map(function (t) { return [t, t]; }), value: exam.type }),
        examType: T.field({ label: "Format", type: "select", options: formatOptions(), value: exam.examType }),
        classId: T.field({ label: "Class", type: "select", options: classes.map(function (c) { return [c.id, c.subjectCode + " · " + c.section]; }), value: exam.classId }),
        availableAt: T.field({ label: "Opens", type: "datetime-local", value: T.toLocalInput(exam.availableAt), cls: "t-field--half" }),
        deadline: T.field({ label: "Closes", type: "datetime-local", value: T.toLocalInput(exam.deadline), cls: "t-field--half" }),
        durationMinutes: T.field({ label: "Duration (minutes)", type: "number", min: 5, max: X.maxDurationMinutes, value: exam.durationMinutes, cls: "t-field--half" }),
        attemptsAllowed: T.field({ label: "Attempts allowed", type: "number", min: 1, max: X.maxAttempts, value: exam.attemptsAllowed, cls: "t-field--half" }),
        instructions: T.field({ label: "Instructions for students", type: "textarea", rows: 3, value: exam.instructions, maxlength: 4000 }),
      };
      var approvalNote = h("p", { class: "t-cell-note" });
      var windowHint = h("p", { class: "t-cell-note", "aria-live": "polite" },
        "Students can start any time between the opening and closing times; each student then has the duration below.");
      var code = T.field({ label: "Students must enter an examination code to start", type: "checkbox", value: !!exam.codeRequired });
      code.input.addEventListener("change", function () { exam.codeRequired = code.input.checked; syncApproval(); changed(); });
      function syncApproval() {
        var quiz = X.quizTypes.indexOf(exam.type) !== -1;
        var practice = X.practiceTypes.indexOf(exam.type) !== -1;
        approvalNote.textContent = quiz
          ? (practice ? "Practice quiz (not counted toward the grade). " : "Graded quiz. ") +
            "Students open it from their class during the schedule you set — no examination code, no department approval."
          : "Formal examination. No approval needed — post it to the class when it is ready." +
            (exam.codeRequired ? " Students must also enter the examination code you share; the code never replaces sign-in or enrollment checks."
              : " Tick the box below if students must enter an examination code.");
        code.wrap.hidden = quiz;
        if (quiz) exam.codeRequired = false;
      }
      syncApproval();
      Object.keys(f).forEach(function (k) {
        f[k].input.addEventListener(f[k].input.tagName === "SELECT" ? "change" : "input", function () {
          var v = f[k].input.value;
          if (k === "availableAt" || k === "deadline") v = T.fromLocalInput(v);
          if (k === "durationMinutes" || k === "attemptsAllowed") v = +v;
          exam[k] = v;
          // Opening time chosen and no workable closing time yet: suggest one
          // (opening + duration), which the teacher can still change.
          if ((k === "availableAt" || k === "durationMinutes") && exam.availableAt) {
            var o = Date.parse(exam.availableAt), c = Date.parse(exam.deadline), need = (+exam.durationMinutes || 0) * 60000;
            if (!isNaN(o) && need > 0 && (!exam.deadline || isNaN(c) || c - o < need)) {
              exam.deadline = new Date(o + need).toISOString();
              f.deadline.input.value = T.toLocalInput(exam.deadline);
              windowHint.textContent = "Closing time set to " + T.dayTime(exam.deadline) + " (opening + duration). Change it to give students a longer window.";
            }
          }
          if (k === "type") syncApproval();
          // Math symbols follow the class: switching between a math and a non-math subject redraws the editor.
          if (k === "classId" && isMathClass(classes.filter(function (c) { return c.id === v; })[0]) !== mathClass) { changed(); render(); return; }
          if (k === "examType" && v !== "mixed") renderQuestions();
          changed();
        });
      });
      var set = exam.settings || (exam.settings = { tools: [] });
      var sq = T.field({ label: "Shuffle question order for each student", type: "checkbox", value: set.shuffleQuestions });
      var sc = T.field({ label: "Shuffle answer choices", type: "checkbox", value: set.shuffleChoices });
      var calc = T.field({ label: "Allow the on-screen calculator", type: "checkbox", value: (set.tools || []).indexOf("calculator") !== -1 });
      var form2 = T.field({ label: "Show the formula sheet", type: "checkbox", value: (set.tools || []).indexOf("formulas") !== -1 });
      [sq, sc, calc, form2].forEach(function (x) { x.input.addEventListener("change", function () {
        set.shuffleQuestions = sq.input.checked; set.shuffleChoices = sc.input.checked;
        set.tools = [calc.input.checked ? "calculator" : null, form2.input.checked ? "formulas" : null].filter(Boolean);
        changed();
      }); });

      form.appendChild(T.section("Details", h("div", { class: "t-grid-2" }, [
        h("div", { class: "stack" }, [f.title.wrap, f.type.wrap, approvalNote, code.wrap, f.examType.wrap, f.classId.wrap]),
        h("div", { class: "stack" }, [h("div", { class: "t-row" }, [f.availableAt.wrap, f.deadline.wrap]), windowHint, h("div", { class: "t-row" }, [f.durationMinutes.wrap, f.attemptsAllowed.wrap]), f.instructions.wrap]),
      ])));
      form.appendChild(T.section("About this assessment", aboutFields(cls)));
      form.appendChild(T.section("Settings", h("div", { class: "t-grid-2" }, [sq.wrap, sc.wrap, calc.wrap, form2.wrap])));
      // Math symbol groups only matter for older "Math solution" questions.
      if (mathClass && hasMath()) {
        symbolsBox = h("div", { class: "t-symbols" });
        form.appendChild(T.section("Math symbols for students", symbolsBox));
        drawSymbols();
      } else {
        symbolsBox = null;
        if (hasMath()) {
          form.appendChild(T.section("Math symbols for students", h("p", { class: "t-cell-note" },
            "Math symbols are only available in math subjects. This class is not a math subject, so remove the Math solution questions or move the examination to a math class.")));
        }
      }

      qBox = h("div", { class: "t-qbuilder" });
      form.appendChild(T.section("Questions", qBox, { actions: [T.btn("Add section", { onClick: function () {
        exam.sections.push({ id: rid("sec-"), title: "Part " + (exam.sections.length + 1), questions: [] }); renderQuestions(); changed();
      } })] }));
      renderQuestions();

      summaryBox = h("div", { class: "t-summary" });
      readyBox = h("div", { class: "t-ready", "aria-live": "polite" });
      var canPost = !!(ctx.session && ctx.session.identitySession && ExamApp.teacherTransfer);
      form.appendChild(h("div", { class: "t-editor__bar cut-frame" }, [summaryBox, statusLine, readyBox, h("div", { class: "t-row-actions" }, canPost ? [
        T.btn("Save draft", { submit: true, small: false }),
        T.btn("Save and post to class", { primary: true, small: false, onClick: saveAndPost, title: "Save, check everything, then post it to the class" }),
      ] : [
        T.btn("Save draft", { primary: true, submit: true, small: false }),
        T.btn("Save & mark ready", { small: false, onClick: submit, title: "Save, then mark it ready to post (no approval needed)" }),
      ])]));
      form.appendChild(issuesBox);
      summary();
      showIssues(serverIssues, false);
    }

    var qBox, summaryBox, readyBox, symbolsBox, symbolsTimer, mathClass = false;

    /* ---- readiness: what is still missing before students can take it ------------
       The same rules the database checks when posting, in plain words. */
    function questionProblem(q) {
      if (!String(q.prompt || "").trim()) return "write the question.";
      if (!(+q.points > 0)) return "give it points.";
      if (q.type === "mcq") {
        if ((q.options || []).some(function (o) { return !String(o.label || "").trim(); })) return "fill in every choice (or remove the empty ones).";
        if (!(q.options || []).some(function (o) { return o.id === q.answer; })) return "mark the correct choice.";
      }
      if (q.type === "tf" && typeof q.answer !== "boolean") return "choose True or False as the correct answer.";
      if (q.type === "identification" && !(q.answer || []).length) return "add at least one accepted answer.";
      if (q.type === "enumeration") {
        var need = (q.answer && q.answer.count) || 1;
        if (((q.answer && q.answer.items) || []).length < need) return "list at least " + need + " accepted item" + (need === 1 ? "" : "s") + ".";
      }
      if (q.type === "math") {
        if (q.solution === "off" && q.final === "off") return "turn on the solution, the final answer, or both.";
        if (q.final !== "off" && !((q.answer && q.answer.answers) || []).some(function (s) { return String(s || "").trim(); })) return "enter the expected final answer.";
        if (q.grading === "partial") {
          var s = Math.round((q.rubric || []).reduce(function (t, r) { return t + (+r.points || 0); }, 0) * 100) / 100;
          if (s !== +q.points) return "the partial-credit steps must add up to its points.";
        }
      }
      return "";
    }

    function readiness() {
      var todo = [];
      if (!exam.title || exam.title.trim().length < 3) todo.push("Give it a title (at least 3 characters).");
      var o = Date.parse(exam.availableAt), c = Date.parse(exam.deadline), d = +exam.durationMinutes;
      if (!(d >= 5 && d <= X.maxDurationMinutes)) todo.push("Set a duration of 5 to " + X.maxDurationMinutes + " minutes.");
      if (!exam.availableAt || !exam.deadline || isNaN(o) || isNaN(c)) todo.push("Set when it opens and when it closes.");
      else if (c <= o) todo.push("The closing time must be after the opening time.");
      else if (c - o < d * 60000) todo.push("Students need at least " + d + " minutes between opening and closing.");
      else if (c <= Date.now()) todo.push("The closing time has already passed. Choose new times.");
      var n = 0;
      exam.sections.forEach(function (s) {
        if (!s.questions.length) todo.push("“" + (s.title || "A part") + "” has no questions. Add one or remove the part.");
        s.questions.forEach(function (q) { n++; var why = questionProblem(q); if (why) todo.push("Question " + n + ": " + why); });
      });
      if (!n) todo.push("Add at least one question.");
      return todo;
    }

    function drawReady() {
      if (!readyBox) return;
      var todo = readiness();
      readyBox.innerHTML = "";
      if (!todo.length) {
        readyBox.appendChild(h("p", { class: "t-ready__ok" }, "✓ Ready to post. Students will get it when it opens."));
        return;
      }
      readyBox.appendChild(h("p", { class: "t-ready__title" }, todo.length + (todo.length === 1 ? " thing" : " things") + " to finish before posting:"));
      readyBox.appendChild(h("ul", { class: "t-ready__list" }, todo.slice(0, 6).map(function (t) { return h("li", null, t); })
        .concat(todo.length > 6 ? [h("li", null, "…and " + (todo.length - 6) + " more.")] : [])));
    }

    /* Save, then post (submit + publish) in one step when nothing is missing. */
    function saveAndPost() {
      var todo = readiness();
      if (todo.length) {
        drawReady();
        if (readyBox) { readyBox.setAttribute("tabindex", "-1"); readyBox.focus(); }
        T.announce("Finish " + todo.length + (todo.length === 1 ? " item" : " items") + " before posting.", "info");
        return;
      }
      save().then(function (ok) {
        if (!ok || !exam.id) return;
        if (serverIssues && serverIssues.length) { showIssues(serverIssues, true); return; }
        var cls = classes.filter(function (c) { return c.id === exam.classId; })[0] || {};
        var n = 0, pts = 0;
        exam.sections.forEach(function (s) { s.questions.forEach(function (q) { n++; pts += +q.points || 0; }); });
        ExamApp.teacherTransfer.postExam(ctx, { id: exam.id, status: exam.status, version: version, title: exam.title, type: exam.type,
          subjectCode: cls.subjectCode, section: cls.section, availableAt: exam.availableAt, deadline: exam.deadline,
          durationMinutes: exam.durationMinutes, questionCount: n, totalPoints: pts, codeRequired: !!exam.codeRequired })
          .then(function (res) {
            if (!res) return;
            dirty = false; clearLocal();
            window.location.href = R.exams + "?status=published&posted=" + encodeURIComponent(exam.id);
          }, function (err) {
            if (err && err.code === "INVALID_EXAM" && err.details) { showIssues(err.details.issues, true); return; }
            if (err && err.code === "VERSION_CONFLICT") return conflictDialog(err);
            T.showError(ctx.alert, err, { title: "Not posted" });
          });
      });
    }

    function isMathClass(cls) {
      return !!(cls && ExamApp.mathSubject && ExamApp.mathSubject.is(cls.subjectCode, cls.subjectTitle));
    }

    /* Question types this class offers for NEW questions. Math subjects:
       multiple choice and typed answer only. */
    function offeredTypes() {
      if (mathClass && X.mathQuestionTypes) return X.mathQuestionTypes.slice();
      return Object.keys(X.questionTypes).filter(function (k) { return k !== "math"; });
    }
    function typeLabel(t) {
      return (mathClass && X.mathTypeLabels && X.mathTypeLabels[t]) || X.questionTypes[t] || X.formats[t] || t;
    }
    function formatOptions() {
      var keys = mathClass ? ["mixed"].concat(offeredTypes()) : Object.keys(X.formats).filter(function (k) { return k !== "math"; });
      if (exam.examType && keys.indexOf(exam.examType) === -1) keys.push(exam.examType);     // older exam: keep its format readable
      return keys.map(function (k) { return [k, typeLabel(k)]; });
    }
    /* Typed math answers are compared without spaces ("x + 1" = "x+1"). */
    function mathText(s) { return String(s || "").normalize("NFC").replace(/\s+/g, ""); }

    /* Symbol buttons for math classes: insert into the last text box used in
       this question card (prompt, choices or accepted answers). */
    function symbolBar(card) {
      var last = null;
      card.addEventListener("focusin", function (e) {
        var t = e.target;
        if (t && (t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && (t.type === "text" || !t.type || t.type === "search")))) last = t;
      });
      var bar = h("div", { class: "t-symbar", role: "group", "aria-label": "Insert a math symbol" });
      (X.mathSymbols || []).forEach(function (s) {
        var b = h("button", { type: "button", class: "t-symbar__btn", "aria-label": "Insert " + s }, s);
        b.addEventListener("mousedown", function (e) { e.preventDefault(); });   // keep the caret in the text box
        b.addEventListener("click", function () {
          var t = last || card.querySelector("textarea");
          if (!t) return;
          var a = t.selectionStart == null ? t.value.length : t.selectionStart, z = t.selectionEnd == null ? a : t.selectionEnd;
          t.value = t.value.slice(0, a) + s + t.value.slice(z);
          t.focus();
          try { t.setSelectionRange(a + s.length, a + s.length); } catch (err) { /* not a text field */ }
          t.dispatchEvent(new Event("input", { bubbles: true }));
        });
        bar.appendChild(b);
      });
      return bar;
    }

    /* ---- about this assessment ---------------------------------------------------- */
    function aboutFields(cls) {
      var info = exam.info, IL = X.infoLimits;
      var about = T.field({ label: "What is this assessment about?", type: "textarea", rows: 2, value: info.about, maxlength: IL.about, required: true,
        hint: "In a sentence or two. This is used to choose the math symbols students get." });
      var topics = T.field({ label: "Topics covered", value: listText(info.topics), maxlength: 1200, required: true, hint: "Separate with commas, e.g. Derivatives, Chain rule" });
      var subtopics = T.field({ label: "Subtopics (optional)", value: listText(info.subtopics), maxlength: 2400, hint: "Separate with commas." });
      var level = T.field({ label: "Academic level", type: "select", options: [["", "Choose…"]].concat(X.levels.map(function (l) { return [l, l]; })), value: info.level });
      var grading = T.field({ label: "Grading method (default for new math questions)", type: "select",
        options: Object.keys(X.gradingMethods).map(function (k) { return [k, X.gradingMethods[k]]; }), value: info.gradingMethod });
      var desc = T.field({ label: "Description (optional)", type: "textarea", rows: 2, value: info.description, maxlength: IL.description });
      var obj = T.field({ label: "Learning objectives (optional)", type: "textarea", rows: 2, value: info.objectives, maxlength: IL.objectives });
      var subject = h("p", { class: "t-cell-note" }, cls ? "Subject: " + cls.subjectCode + " — " + cls.subjectTitle + " (from the class)" : "");
      function bind(fl, key, list) {
        fl.input.addEventListener(fl.input.tagName === "SELECT" ? "change" : "input", function () {
          info[key] = list ? textToList(fl.input.value) : fl.input.value;
          changed();
          queueSymbols();
        });
      }
      bind(about, "about"); bind(topics, "topics", true); bind(subtopics, "subtopics", true); bind(level, "level");
      bind(grading, "gradingMethod"); bind(desc, "description"); bind(obj, "objectives");
      return h("div", { class: "t-grid-2" }, [
        h("div", { class: "stack" }, [subject, about.wrap, topics.wrap, subtopics.wrap]),
        h("div", { class: "stack" }, [h("div", { class: "t-row" }, [level.wrap, grading.wrap]), desc.wrap, obj.wrap]),
      ]);
    }

    /* ---- math symbols: recommended from the details, approved by the teacher ------------ */
    function recoInput() {
      var cls = classes.filter(function (c) { return c.id === exam.classId; })[0];
      var prompts = [];
      exam.sections.forEach(function (s) { s.questions.forEach(function (q) { if (q.prompt) prompts.push(q.prompt); }); });
      return { subject: cls ? cls.subjectTitle + " " + cls.subjectCode : "", level: exam.info.level, topics: exam.info.topics,
        subtopics: exam.info.subtopics, about: exam.info.about, description: exam.info.description, questions: prompts };
    }

    function queueSymbols() { clearTimeout(symbolsTimer); symbolsTimer = setTimeout(drawSymbols, 400); }

    function hasMath() { return exam.sections.some(function (s) { return s.questions.some(function (q) { return q.type === "math"; }); }); }

    function drawSymbols() {
      if (!symbolsBox) return;
      var CAT = ExamApp.mathCatalog, TOP = ExamApp.mathTopics;
      symbolsBox.innerHTML = "";
      if (!CAT || !TOP) { symbolsBox.appendChild(h("p", { class: "text-muted" }, "The symbol catalog could not load. Reload the page.")); return; }
      var focusedId = document.activeElement && document.activeElement.id;
      var reco = TOP.recommend(recoInput());
      var m = exam.math;
      var chosen = CAT.normalizeGroups(m.groups.length || m.approved ? m.groups : reco.groups);
      symbolsBox.appendChild(h("p", { class: "t-cell-note" }, "Students only see the symbol groups you approve here, in Math solution questions. " +
        "Recommendations come from the subject, topics, subtopics, the “about” text and the question text; each question can add or remove groups."));
      var state = !hasMath() ? ["info", "No Math solution questions yet. You can still prepare the symbols now."]
        : m.approved ? ["ok", "Approved. Students will see the ticked groups."]
        : ["warn", "Not approved yet. Review the ticked groups, then approve them."];
      symbolsBox.appendChild(h("p", { class: "t-symbols__state t-symbols__state--" + state[0], role: "status" }, state[1]));
      var added = reco.groups.filter(function (g) { return chosen.indexOf(g) === -1; });
      var extra = chosen.filter(function (g) { return reco.groups.indexOf(g) === -1; });
      if (m.approved && (added.length || extra.length)) {
        symbolsBox.appendChild(h("div", { class: "t-symbols__diff" }, [
          h("span", null, "Your details now suggest " + [added.length ? "adding " + added.map(function (g) { return CAT.group(g).label; }).join(", ") : "",
            extra.length ? "removing " + extra.map(function (g) { return CAT.group(g).label; }).join(", ") : ""].filter(Boolean).join(" and ") + "."),
          T.btn("Use the recommendation", { onClick: function () { m.groups = reco.groups.slice(); m.approved = false; changed(); drawSymbols(); } }),
        ]));
      }
      var list = h("ul", { class: "t-symbols__list" });
      CAT.groups.forEach(function (g) {
        var id = "symgrp-" + g.id;
        var cb = h("input", { type: "checkbox", id: id, value: g.id });
        cb.checked = chosen.indexOf(g.id) !== -1;
        cb.disabled = !!g.always;
        cb.addEventListener("change", function () {
          var now = Array.prototype.slice.call(list.querySelectorAll("input:checked")).map(function (x) { return x.value; });
          m.groups = CAT.normalizeGroups(now);
          m.approved = false;
          changed();
          drawSymbols();
        });
        var why = reco.reasons[g.id];
        list.appendChild(h("li", { class: "t-symbols__item" + (reco.groups.indexOf(g.id) !== -1 ? " is-reco" : "") }, [
          cb,
          h("label", { for: id, class: "t-symbols__label" }, [
            h("span", { class: "t-symbols__name" }, g.label),
            reco.groups.indexOf(g.id) !== -1 && !g.always ? h("span", { class: "badge badge--info t-symbols__badge" }, "Recommended") : null,
            h("span", { class: "t-symbols__sample", "aria-hidden": "true" }, g.symbols.slice(0, 6).map(function (s) { return s.label; }).join("  ")),
            h("span", { class: "t-symbols__why" }, why && !g.always ? why.join(" · ") : g.desc),
          ]),
        ]));
      });
      symbolsBox.appendChild(list);
      symbolsBox.appendChild(h("div", { class: "t-row-actions" }, [
        T.btn(m.approved ? "Approved" : "Approve these symbol groups", { primary: !m.approved, disabled: m.approved, onClick: function () {
          m.groups = chosen.slice();
          m.approved = true;
          changed();
          drawSymbols();
          T.announce("Math symbols approved: " + chosen.map(function (g) { return CAT.group(g).label; }).join(", ") + ".");
        } }),
      ]));
      if (focusedId) { var back = document.getElementById(focusedId); if (back && symbolsBox.contains(back)) back.focus(); }
    }

    function summary() {
      if (!summaryBox) return;
      var n = 0, pts = 0;
      exam.sections.forEach(function (s) { s.questions.forEach(function (q) { n++; pts += +q.points || 0; }); });
      summaryBox.textContent = n + " question" + (n === 1 ? "" : "s") + " · " + pts + " point" + (pts === 1 ? "" : "s");
      drawReady();
    }

    function showIssues(issues, focus) {
      issuesBox.innerHTML = "";
      if (!issues || !issues.length) return;
      var al = h("div", { class: "alert cut-frame", tabindex: "-1" });
      ui.showAlert(al, { tone: "warning", title: issues.length + " item" + (issues.length > 1 ? "s" : "") + " to fix before submitting", items: issues.map(function (i) { return { message: i.message }; }), focus: false });
      issuesBox.appendChild(al);
      if (focus) al.focus();
    }

    /* ---- question builder ------------------------------------------------------- */
    function move(arr, i, d) { var j = i + d; if (j < 0 || j >= arr.length) return; var t = arr[i]; arr[i] = arr[j]; arr[j] = t; }

    function renderQuestions() {
      if (!qBox) return;
      qBox.innerHTML = "";
      var number = 0;
      exam.sections.forEach(function (sec, si) {
        var title = T.field({ label: "Section title", value: sec.title, maxlength: 120 });
        title.input.addEventListener("input", function () { sec.title = title.input.value; changed(); });
        var list = h("ol", { class: "t-qlist", start: String(number + 1) });
        sec.questions.forEach(function (q, qi) { number++; list.appendChild(questionCard(sec, q, qi, number)); });
        var offered = offeredTypes();
        var fixed = exam.examType !== "mixed" && offered.indexOf(exam.examType) !== -1;
        var typeSel = T.field({ label: "Question type", type: "select", options: offered.map(function (k) { return [k, typeLabel(k)]; }),
          value: fixed ? exam.examType : offered[0] });
        if (fixed) typeSel.input.disabled = true;
        qBox.appendChild(h("fieldset", { class: "t-qsection cut-frame" }, [
          h("legend", { class: "visually-hidden" }, "Section " + (si + 1)),
          h("div", { class: "t-qsection__head" }, [title.wrap, h("div", { class: "t-row-actions" }, [
            T.btn("Up", { disabled: si === 0, aria: "Move section up", onClick: function () { move(exam.sections, si, -1); renderQuestions(); changed(); } }),
            T.btn("Down", { disabled: si === exam.sections.length - 1, aria: "Move section down", onClick: function () { move(exam.sections, si, 1); renderQuestions(); changed(); } }),
            T.btn("Remove section", { danger: true, disabled: exam.sections.length === 1, onClick: function () {
              var go = function () { exam.sections.splice(si, 1); renderQuestions(); changed(); };
              if (!sec.questions.length) return go();
              T.confirm({ title: "Remove \"" + sec.title + "\"?", message: "Its " + sec.questions.length + " question(s) are removed too. You can still leave without saving to undo.", confirmLabel: "Remove" }).then(function (y) { if (y) go(); });
            } }),
          ])]),
          sec.questions.length ? list : h("p", { class: "text-muted" }, "No questions in this section yet."),
          h("div", { class: "t-qsection__add" }, [typeSel.wrap, T.btn("Add question", { onClick: function () {
            var q = blankQuestion(typeSel.input.value);
            if (q.type === "math") q.grading = exam.info.gradingMethod || "manual";
            sec.questions.push(q); renderQuestions(); changed();
            var el = document.getElementById("prompt-" + q.id); if (el) el.focus();
          } })]),
        ]));
      });
      summary();
    }

    function questionCard(sec, q, qi, number) {
      var li = h("li", { class: "t-q cut-frame" });
      var prompt = T.field({ id: "prompt-" + q.id, label: "Question " + number + " · " + typeLabel(q.type), type: "textarea", rows: 2, value: q.prompt, maxlength: 4000 });
      prompt.input.addEventListener("input", function () { q.prompt = prompt.input.value; changed(); });
      var pts = T.field({ label: "Points", type: "number", min: 0.5, step: 0.5, value: q.points, cls: "t-field--points" });
      pts.input.addEventListener("input", function () { q.points = +pts.input.value; changed(); });

      li.appendChild(h("div", { class: "t-q__head" }, [prompt.wrap, pts.wrap]));
      if (mathClass && q.type !== "math") li.appendChild(symbolBar(li));
      li.appendChild(imageEditor(q));
      li.appendChild(answerEditor(q));
      li.appendChild(h("div", { class: "t-row-actions t-q__tools" }, [
        T.btn("Up", { disabled: qi === 0, aria: "Move question " + number + " up", onClick: function () { move(sec.questions, qi, -1); renderQuestions(); changed(); } }),
        T.btn("Down", { disabled: qi === sec.questions.length - 1, aria: "Move question " + number + " down", onClick: function () { move(sec.questions, qi, 1); renderQuestions(); changed(); } }),
        T.btn("Duplicate", { aria: "Duplicate question " + number, onClick: function () { var c = JSON.parse(JSON.stringify(q)); c.id = rid("q-"); sec.questions.splice(qi + 1, 0, c); renderQuestions(); changed(); } }),
        T.btn("Delete", { danger: true, aria: "Delete question " + number, onClick: function () { sec.questions.splice(qi, 1); renderQuestions(); changed(); T.announce("Question deleted. Leave without saving to undo.", "info"); } }),
      ]));
      return li;
    }

    function imageEditor(q) {
      var box = h("div", { class: "t-q__image" });
      function draw() {
        box.innerHTML = "";
        if (q.image) {
          var alt = T.field({ label: "Image description (for screen readers)", value: q.image.alt || "", maxlength: 200 });
          alt.input.addEventListener("input", function () { q.image.alt = alt.input.value; changed(); });
          box.appendChild(h("figure", { class: "t-q__fig" }, [h("img", { src: q.image.dataUrl, alt: q.image.alt || "", class: "t-q__img" }), h("figcaption", { class: "text-muted" }, q.image.name)]));
          box.appendChild(alt.wrap);
          box.appendChild(T.btn("Remove image", { danger: true, onClick: function () { delete q.image; draw(); changed(); } }));
        } else {
          var inp = h("input", { type: "file", accept: "image/png,image/jpeg", class: "visually-hidden", id: "img-" + q.id });
          var err = h("p", { class: "field__error", hidden: true });
          inp.addEventListener("change", function () {
            var file = inp.files[0]; err.hidden = true;
            if (!file) return;
            if (["image/png", "image/jpeg"].indexOf(file.type) === -1) { err.textContent = "Use a PNG or JPEG image."; err.hidden = false; return; }
            if (file.size > MAX_IMAGE) { err.textContent = "Images must be 500 KB or smaller."; err.hidden = false; return; }
            var r = new FileReader();
            r.onload = function () { q.image = { name: file.name, dataUrl: r.result, alt: "" }; draw(); changed(); };
            r.onerror = function () { err.textContent = "The image could not be read."; err.hidden = false; };
            r.readAsDataURL(file);
          });
          box.appendChild(h("label", { class: "btn btn--ghost btn--sm", for: inp.id }, "Add image"));
          box.appendChild(inp);
          box.appendChild(err);
        }
      }
      draw();
      return box;
    }

    function answerEditor(q) {
      var box = h("div", { class: "t-q__answer" });
      var name = "ans-" + q.id;
      if (q.type === "mcq") {
        var fs = h("fieldset", { class: "t-options" }, [h("legend", { class: "field__label" }, "Choices — select the correct answer")]);
        q.options.forEach(function (o, i) {
          var radio = h("input", { type: "radio", name: name, value: o.id, "aria-label": "Correct answer: choice " + String.fromCharCode(65 + i) });
          radio.checked = q.answer === o.id;
          radio.addEventListener("change", function () { q.answer = o.id; changed(); });
          var txt = h("input", { class: "input", value: o.label, maxlength: 500, "aria-label": "Choice " + String.fromCharCode(65 + i) + " text" });
          txt.addEventListener("input", function () { o.label = txt.value; changed(); });
          fs.appendChild(h("div", { class: "t-option" }, [radio, h("span", { class: "t-option__key" }, String.fromCharCode(65 + i)),
            h("div", { class: "input-frame cut-frame cut-frame--sm t-option__text" }, txt),
            T.btn("Remove", { disabled: q.options.length <= 2, aria: "Remove choice " + String.fromCharCode(65 + i), onClick: function () {
              q.options.splice(i, 1); if (q.answer === o.id) q.answer = null; box.replaceWith(answerEditor(q)); changed(); } })]));
        });
        fs.appendChild(T.btn("Add choice", { disabled: q.options.length >= 8, onClick: function () {
          var used = q.options.map(function (o) { return o.id; });
          var id = "abcdefgh".split("").filter(function (c) { return used.indexOf(c) === -1; })[0];
          q.options.push({ id: id, label: "" }); box.replaceWith(answerEditor(q)); changed();
        } }));
        box.appendChild(fs);
      } else if (q.type === "tf") {
        var tf = h("fieldset", { class: "t-options t-options--inline" }, [h("legend", { class: "field__label" }, "Correct answer")]);
        [[true, "True"], [false, "False"]].forEach(function (p) {
          var r = h("input", { type: "radio", name: name });
          r.checked = q.answer === p[0];
          r.addEventListener("change", function () { q.answer = p[0]; changed(); });
          tf.appendChild(h("label", { class: "check" }, [r, h("span", null, p[1])]));
        });
        box.appendChild(tf);
      } else if (q.type === "identification") {
        var idf = T.field({ label: mathClass ? "Correct answer — every form you accept, one per line" : "Accepted answers (one per line)", type: "textarea", rows: 2,
          value: (q.answer || []).join("\n"),
          hint: mathClass ? "Example: 1/2 on one line and 0.5 on the next. Spaces and capital letters don't matter; x^2 and x² are different, so add both if both are fine."
            : "Matching ignores capital letters and extra spaces." });
        idf.input.addEventListener("input", function () {
          q.answer = idf.input.value.split("\n").map(function (s) { return mathClass ? mathText(s) : s.trim(); }).filter(Boolean)
            .filter(function (s, i, all) { return all.indexOf(s) === i; });
          changed();
        });
        box.appendChild(idf.wrap);
      } else if (q.type === "enumeration") {
        var cnt = T.field({ label: "Items the student must give", type: "number", min: 1, max: 20, value: q.answer.count, cls: "t-field--points" });
        cnt.input.addEventListener("input", function () { q.answer.count = +cnt.input.value || 1; changed(); });
        var items = T.field({ label: "Accepted items (one per line; alternatives separated by |)", type: "textarea", rows: 3,
          value: q.answer.items.map(function (v) { return v.join(" | "); }).join("\n"), hint: "Example: Newton's first law | law of inertia" });
        items.input.addEventListener("input", function () {
          q.answer.items = items.input.value.split("\n").map(function (l) { return l.split("|").map(function (s) { return s.trim(); }).filter(Boolean); }).filter(function (v) { return v.length; });
          changed();
        });
        box.appendChild(h("div", { class: "stack" }, [cnt.wrap, items.wrap]));
      } else if (q.type === "math") {
        box.appendChild(mathSettings(q, function () { box.replaceWith(answerEditor(q)); }));
      } else {
        var g = T.field({ label: "Grading guide (only you see this)", type: "textarea", rows: 2, value: q.guide || "", maxlength: 2000, hint: "Essays are graded by you in Grades & Results." });
        g.input.addEventListener("input", function () { q.guide = g.input.value; changed(); });
        box.appendChild(g.wrap);
      }
      return box;
    }

    /* ---- Math solution question settings ----------------------------------------- */

    /* A math input for the teacher: MathLive when available, LaTeX text otherwise.
       Teachers are not limited to the students' symbol set. */
    function mathInput(value, label, onInput) {
      var f;
      if (window.MathfieldElement && window.customElements && window.customElements.get("math-field")) {
        f = document.createElement("math-field");
        f.className = "t-mf";
        f.setAttribute("aria-label", label);
        var ready = false;
        setTimeout(function () {
          try { f.mathVirtualKeyboardPolicy = "manual"; f.popoverPolicy = "off"; } catch (e) { /* defaults are fine */ }
          f.value = value || "";
          ready = true;
        }, 0);
        f.addEventListener("input", function () { if (ready) onInput(f.value); });
      } else {
        f = h("input", { class: "input t-mf-text", value: value || "", "aria-label": label + " (LaTeX)", maxlength: 500, spellcheck: "false" });
        f.addEventListener("input", function () { onInput(f.value); });
      }
      return f;
    }

    function mathSettings(q, redraw) {
      var MX = X.math, a = q.answer, box = h("div", { class: "t-math" });
      function sel(label, key, options, hint) {
        var fl = T.field({ label: label, type: "select", options: options, value: q[key], hint: hint });
        fl.input.addEventListener("change", function () { q[key] = fl.input.value; changed(); redraw(); });
        return fl.wrap;
      }
      var modes = Object.keys(MX.modes).map(function (k) { return [k, MX.modes[k]]; });
      var gm = Object.keys(X.gradingMethods).map(function (k) { return [k, X.gradingMethods[k]]; });
      var gradingHint = {
        final: "Scored automatically from the final answer (mathematically equivalent forms count). You can override any score.",
        manual: "You grade the whole solution. The final-answer check is shown to you only as a suggestion.",
        partial: "You award points per step below. A correct method with an arithmetic slip can still earn credit.",
      }[q.grading];
      box.appendChild(h("div", { class: "t-row" }, [
        sel("Solution (working)", "solution", modes),
        sel("Final answer", "final", modes),
        sel("Grading", "grading", gm),
      ]));
      box.appendChild(h("p", { class: "t-cell-note" }, gradingHint));
      if (q.solution === "off" && q.final === "off") box.appendChild(h("p", { class: "t-cell-note t-cell-note--warn" }, "Turn on the solution, the final answer, or both."));

      /* answer key */
      if (q.final !== "off") {
        var key = h("fieldset", { class: "t-math__key" }, [h("legend", { class: "field__label" }, "Final answer key (only you see this)")]);
        var answers = a.answers.length ? a.answers : [""];
        answers.forEach(function (val, i) {
          var row = h("div", { class: "t-math__ans" }, [
            h("span", { class: "t-math__ans-label" }, i === 0 ? "Expected" : "Variant " + i),
            mathInput(val, i === 0 ? "Expected final answer" : "Accepted variant " + i, function (v) {
              a.answers[i] = v;
              a.answers = a.answers.slice(0, MX.maxAnswers);
              changed();
            }),
            i > 0 ? T.btn("Remove", { aria: "Remove variant " + i, onClick: function () { a.answers.splice(i, 1); changed(); redraw(); } }) : null,
          ]);
          key.appendChild(row);
        });
        if (!a.answers.length) a.answers = [""];
        key.appendChild(T.btn("Add accepted variant", { disabled: a.answers.length >= MX.maxAnswers, onClick: function () {
          a.answers.push(""); changed(); redraw();
        } }));
        var unit = T.field({ label: "Expected unit", value: a.unit, maxlength: 40, placeholder: "e.g. N, m/s^2, kΩ", cls: "t-field--half" });
        unit.input.addEventListener("input", function () { a.unit = unit.input.value.trim(); changed(); });
        var tol = T.field({ label: "Tolerance (%)", type: "number", min: 0, max: MX.maxTolerancePct, step: 0.1,
          value: a.tolerance && a.tolerance.rel ? Math.round(a.tolerance.rel * 10000) / 100 : 0, cls: "t-field--points", hint: "0 = exact" });
        tol.input.addEventListener("input", function () { var v = +tol.input.value; a.tolerance = v > 0 ? { rel: Math.min(v, MX.maxTolerancePct) / 100 } : {}; changed(); });
        var sig = T.field({ label: "Significant figures", type: "number", min: 0, max: 10, value: a.sigFigs || 0, cls: "t-field--points", hint: "0 = ignore" });
        sig.input.addEventListener("input", function () { a.sigFigs = Math.max(0, Math.min(10, Math.round(+sig.input.value || 0))); changed(); });
        var req = T.field({ label: "A unit is required", type: "checkbox", value: !!a.unitRequired });
        req.input.addEventListener("change", function () { a.unitRequired = req.input.checked; changed(); });
        var show = T.field({ label: "Tell students the expected unit", type: "checkbox", value: !!a.showUnit });
        show.input.addEventListener("change", function () { a.showUnit = show.input.checked; changed(); });
        key.appendChild(h("div", { class: "t-row" }, [unit.wrap, tol.wrap, sig.wrap]));
        key.appendChild(h("div", { class: "t-row" }, [req.wrap, show.wrap]));
        key.appendChild(answerTester(q));
        box.appendChild(key);
      }

      /* partial credit steps */
      if (q.grading === "partial") {
        q.rubric = q.rubric || [];
        var rub = h("fieldset", { class: "t-math__rubric" }, [h("legend", { class: "field__label" }, "Partial-credit steps")]);
        var total = h("p", { class: "t-cell-note" });
        function sumNote() {
          var s = Math.round(q.rubric.reduce(function (t, r) { return t + (+r.points || 0); }, 0) * 100) / 100;
          total.textContent = "Steps total " + s + " of " + q.points + " point" + (q.points === 1 ? "" : "s") + (s === q.points ? "." : " — they must add up to the question's points.");
          total.className = "t-cell-note" + (s === q.points ? "" : " t-cell-note--warn");
        }
        q.rubric.forEach(function (r, i) {
          var lab = h("input", { class: "input", value: r.label, maxlength: 200, "aria-label": "Step " + (i + 1) + " description", placeholder: "e.g. Correct formula F = ma" });
          lab.addEventListener("input", function () { r.label = lab.value; changed(); });
          var pts = h("input", { class: "input t-math__pts", type: "number", min: 0, step: 0.5, value: r.points, "aria-label": "Step " + (i + 1) + " points" });
          pts.addEventListener("input", function () { r.points = +pts.value || 0; changed(); sumNote(); });
          rub.appendChild(h("div", { class: "t-math__step" }, [
            h("span", { class: "t-math__step-no" }, String(i + 1)),
            h("div", { class: "input-frame cut-frame cut-frame--sm t-math__step-label" }, lab),
            h("div", { class: "input-frame cut-frame cut-frame--sm" }, pts),
            T.btn("Remove", { aria: "Remove step " + (i + 1), onClick: function () { q.rubric.splice(i, 1); changed(); redraw(); } }),
          ]));
        });
        rub.appendChild(T.btn("Add step", { disabled: q.rubric.length >= MX.maxRubric, onClick: function () {
          q.rubric.push({ id: rid("r-"), label: "", points: 0 }); changed(); redraw();
        } }));
        sumNote();
        rub.appendChild(total);
        box.appendChild(rub);
      }

      if (mathClass) box.appendChild(questionSymbols(q));
      var guide = T.field({ label: "Grading instructions (only you see this)", type: "textarea", rows: 2, value: q.guide || "", maxlength: 2000,
        hint: "What to look for in the solution, common mistakes, how to treat units." });
      guide.input.addEventListener("input", function () { q.guide = guide.input.value; changed(); });
      box.appendChild(guide.wrap);
      return box;
    }

    /* Try a student answer against the key, with the same checker the grading uses. */
    function answerTester(q) {
      var wrap = h("div", { class: "t-math__test" });
      var out = h("div", { class: "t-math__test-out", "aria-live": "polite" });
      var val = "";
      var input = mathInput("", "Sample student answer", function (v) { val = v; });
      var unit = h("input", { class: "input", maxlength: 40, placeholder: "unit", "aria-label": "Sample answer unit" });
      wrap.appendChild(h("p", { class: "field__label" }, "Answer tester"));
      wrap.appendChild(h("div", { class: "t-math__test-row" }, [input, h("div", { class: "input-frame cut-frame cut-frame--sm t-math__test-unit" }, unit),
        T.btn("Check", { onClick: function () {
          var C = ExamApp.mathCheck;
          out.innerHTML = "";
          if (!C) { out.appendChild(h("p", { class: "text-muted" }, "The checker could not load.")); return; }
          var key = Object.assign({}, q.answer, { answers: q.answer.answers.filter(function (s) { return String(s || "").trim(); }) });
          var r = C.checkFinal({ latex: val, unit: unit.value.trim() }, key);
          var label = { correct: "Correct", incorrect: "Incorrect", review: "Needs your review", blank: "Blank" }[r.status];
          out.appendChild(h("p", null, [h("span", { class: "t-math__verdict t-math__verdict--" + r.status }, label),
            q.grading !== "final" ? h("span", { class: "text-muted" }, " (a suggestion only — this question is graded by you)") : null]));
          out.appendChild(h("ul", { class: "t-math__reasons" }, r.reasons.map(function (t) { return h("li", null, t); })));
        } })]));
      wrap.appendChild(out);
      return wrap;
    }

    /* Question-level refinement of the approved symbol groups. */
    function questionSymbols(q) {
      var CAT = ExamApp.mathCatalog, TOP = ExamApp.mathTopics;
      var fs = h("fieldset", { class: "t-math__sym" }, [h("legend", { class: "field__label" }, "Symbols for this question")]);
      if (!CAT || !TOP) return fs;
      q.symbols = q.symbols || { add: [], remove: [] };
      var base = CAT.normalizeGroups(exam.math.groups);
      var resolved = TOP.resolve(base, q.symbols);
      var sugg = TOP.recommend({ questions: [q.prompt] }).groups.filter(function (g) { return resolved.indexOf(g) === -1; });
      fs.appendChild(h("p", { class: "t-cell-note" }, "Students see: " + resolved.map(function (g) { return CAT.group(g).label; }).join(", ") + "." +
        (exam.math.approved ? "" : " (The assessment's symbols are not approved yet.)")));
      if (sugg.length) fs.appendChild(h("p", { class: "t-cell-note t-cell-note--warn" }, "This question's text suggests also: " + sugg.map(function (g) { return CAT.group(g).label; }).join(", ") + "."));
      var list = h("div", { class: "t-math__sym-list" });
      CAT.groups.forEach(function (g) {
        if (g.always) return;
        var on = resolved.indexOf(g.id) !== -1;
        var inBase = base.indexOf(g.id) !== -1;
        var cb = h("input", { type: "checkbox", id: "qs-" + q.id + "-" + g.id });
        cb.checked = on;
        cb.addEventListener("change", function () {
          var add = q.symbols.add.filter(function (x) { return x !== g.id; });
          var rem = q.symbols.remove.filter(function (x) { return x !== g.id; });
          if (cb.checked && !inBase) add.push(g.id);
          if (!cb.checked && inBase) rem.push(g.id);
          q.symbols = { add: add, remove: rem };
          changed();
          fs.replaceWith(questionSymbols(q));
          var back = document.getElementById(cb.id); if (back) back.focus();
        });
        list.appendChild(h("label", { class: "check t-math__sym-item" + (inBase ? "" : " is-extra") }, [cb, h("span", null, g.label + (inBase ? "" : " (extra)"))]));
      });
      fs.appendChild(list);
      return fs;
    }

    /* ---- save / submit ------------------------------------------------------------ */
    function payload() {
      var p = JSON.parse(JSON.stringify(exam));
      ["status", "reviewNote", "history"].forEach(function (k) { delete p[k]; });
      // Math subjects: typed-answer keys are kept without spaces, like the students' answers.
      if (mathClass) p.sections.forEach(function (s) { s.questions.forEach(function (q) {
        if (q.type === "identification" && Array.isArray(q.answer)) {
          q.answer = q.answer.map(mathText).filter(Boolean).filter(function (x, i, all) { return all.indexOf(x) === i; });
        }
      }); });
      p.baseVersion = version;
      p.idempotencyKey = api.idempotencyKey("exm");
      return p;
    }

    function save() {
      if (saving) return Promise.resolve(false);
      if (!exam.title || exam.title.trim().length < 3) {
        var t = form.querySelector("input"); if (t) { ui.setFieldError(t, "Enter a title (at least 3 characters)."); t.focus(); }
        return Promise.resolve(false);
      }
      saving = true;
      statusLine.textContent = "Saving…";
      return api.saveExam(ctx.token, payload()).then(function (r) {
        saving = false;
        clearLocal();
        var wasNew = !exam.id;
        setFromServer(r.exam);
        serverIssues = r.issues; showIssues(r.issues, false);
        statusLine.textContent = "Saved " + new Date().toLocaleTimeString() + (r.issues.length ? " · draft has " + r.issues.length + " item(s) to fix before submitting" : " · ready to submit");
        if (wasNew) {
          clearLocal();
          draftKey = "icct-exam.teacher-draft." + ctx.profile.employeeId + "." + r.exam.id;
          window.history.replaceState(null, "", "?id=" + encodeURIComponent(r.exam.id));
          examId = r.exam.id;
        }
        T.announce("Draft saved.");
        return true;
      }, function (err) {
        saving = false;
        writeLocal();
        statusLine.textContent = "Not saved — your changes are still on this page";
        if (T.handleAuth(err)) return false;
        if (err.code === "VERSION_CONFLICT") conflictDialog(err);
        else T.showError(ctx.alert, err);
        return false;
      });
    }

    function conflictDialog(err) {
      var cur = err.details && err.details.current;
      T.dialog({ title: "This examination was changed somewhere else", eyebrow: "Not saved",
        body: h("div", { class: "stack" }, [
          h("p", null, "Another tab or device saved a newer version" + (cur ? " (" + ui.formatDate(cur.updatedAt) + ", status: " + (T.STATUS[cur.status] || cur.status) + ")" : "") + ". Your changes were NOT saved and are still on this page and in this browser's recovery copy."),
          h("p", { class: "text-muted" }, "Load the latest version to see what changed (your copy stays available to restore), or keep editing your copy."),
        ]),
        actions: [{ label: "Keep editing my copy" }, { label: "Load latest version", primary: true, onClick: function () {
          writeLocal();
          if (cur && (cur.status === "draft" || cur.status === "returned")) {
            var mine = readLocal();
            setFromServer(cur);
            if (mine) offerRecovery(cur.updatedAt);
          } else window.location.reload();
        } }] });
    }

    function submit() {
      save().then(function (ok) {
        if (!ok || !exam.id) return;
        var approval = X.approvalTypes.indexOf(exam.type) !== -1;
        T.confirm({ title: approval ? "Submit for department approval?" : "Mark as ready to publish?", confirmLabel: approval ? "Submit" : "Mark ready",
          message: approval ? "The examination is locked while the department reviews it." : "A " + exam.type + " needs no approval. After this you can publish it from the Examination Center." })
          .then(function (y) {
            if (!y) return;
            api.submitExam(ctx.token, exam.id, { baseVersion: version }).then(function () {
              dirty = false; clearLocal();
              window.location.href = R.exams + "?status=" + (approval ? "pending" : "approved");
            }, function (err) {
              if (err.code === "INVALID_EXAM") { showIssues(err.details.issues, true); return; }
              if (err.code === "VERSION_CONFLICT") return conflictDialog(err);
              T.showError(ctx.alert, err);
            });
          });
      });
    }

    load();
  });
})(window.ExamApp);
