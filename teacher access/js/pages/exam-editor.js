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
    return q;
  }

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
          exam = { classId: classId, title: "", type: "Quiz", examType: "mixed", instructions: "", availableAt: "", deadline: "",
            durationMinutes: 60, attemptsAllowed: 1, settings: { shuffleQuestions: true, shuffleChoices: true, tools: [] },
            sections: [{ id: rid("sec-"), title: "Part I", questions: [] }] };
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
    }

    /* ---- render ----------------------------------------------------------------- */
    function render() {
      head.innerHTML = "";
      form.innerHTML = "";
      var cls = classes.filter(function (c) { return c.id === exam.classId; })[0];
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
        examType: T.field({ label: "Format", type: "select", options: Object.keys(X.formats).map(function (k) { return [k, X.formats[k]]; }), value: exam.examType }),
        classId: T.field({ label: "Class", type: "select", options: classes.map(function (c) { return [c.id, c.subjectCode + " · " + c.section]; }), value: exam.classId }),
        availableAt: T.field({ label: "Opens", type: "datetime-local", value: T.toLocalInput(exam.availableAt), cls: "t-field--half" }),
        deadline: T.field({ label: "Closes", type: "datetime-local", value: T.toLocalInput(exam.deadline), cls: "t-field--half" }),
        durationMinutes: T.field({ label: "Duration (minutes)", type: "number", min: 5, max: X.maxDurationMinutes, value: exam.durationMinutes, cls: "t-field--half" }),
        attemptsAllowed: T.field({ label: "Attempts allowed", type: "number", min: 1, max: X.maxAttempts, value: exam.attemptsAllowed, cls: "t-field--half" }),
        instructions: T.field({ label: "Instructions for students", type: "textarea", rows: 3, value: exam.instructions, maxlength: 4000 }),
      };
      var approvalNote = h("p", { class: "t-cell-note" });
      function syncApproval() { approvalNote.textContent = X.approvalTypes.indexOf(exam.type) !== -1 ? "Department approval is required before publishing (Prelim, Midterm, Final and Special examinations)." : "No department approval is needed for this type."; }
      syncApproval();
      Object.keys(f).forEach(function (k) {
        f[k].input.addEventListener(f[k].input.tagName === "SELECT" ? "change" : "input", function () {
          var v = f[k].input.value;
          if (k === "availableAt" || k === "deadline") v = T.fromLocalInput(v);
          if (k === "durationMinutes" || k === "attemptsAllowed") v = +v;
          exam[k] = v;
          if (k === "type") syncApproval();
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
        h("div", { class: "stack" }, [f.title.wrap, f.type.wrap, approvalNote, f.examType.wrap, f.classId.wrap]),
        h("div", { class: "stack" }, [h("div", { class: "t-row" }, [f.availableAt.wrap, f.deadline.wrap]), h("div", { class: "t-row" }, [f.durationMinutes.wrap, f.attemptsAllowed.wrap]), f.instructions.wrap]),
      ])));
      form.appendChild(T.section("Settings", h("div", { class: "t-grid-2" }, [sq.wrap, sc.wrap, calc.wrap, form2.wrap])));

      qBox = h("div", { class: "t-qbuilder" });
      form.appendChild(T.section("Questions", qBox, { actions: [T.btn("Add section", { onClick: function () {
        exam.sections.push({ id: rid("sec-"), title: "Part " + (exam.sections.length + 1), questions: [] }); renderQuestions(); changed();
      } })] }));
      renderQuestions();

      summaryBox = h("div", { class: "t-summary" });
      form.appendChild(h("div", { class: "t-editor__bar cut-frame" }, [summaryBox, statusLine, h("div", { class: "t-row-actions" }, [
        T.btn("Save draft", { primary: true, submit: true, small: false }),
        T.btn("Save & submit", { small: false, onClick: submit, title: "Save, then send for approval (or mark ready when no approval is needed)" }),
      ])]));
      form.appendChild(issuesBox);
      summary();
      showIssues(serverIssues, false);
    }

    var qBox, summaryBox;

    function summary() {
      if (!summaryBox) return;
      var n = 0, pts = 0;
      exam.sections.forEach(function (s) { s.questions.forEach(function (q) { n++; pts += +q.points || 0; }); });
      summaryBox.textContent = n + " question" + (n === 1 ? "" : "s") + " · " + pts + " point" + (pts === 1 ? "" : "s");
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
        var typeSel = T.field({ label: "Question type", type: "select", options: Object.keys(X.questionTypes).map(function (k) { return [k, X.questionTypes[k]]; }),
          value: exam.examType === "mixed" ? "mcq" : exam.examType });
        if (exam.examType !== "mixed") typeSel.input.disabled = true;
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
            var q = blankQuestion(typeSel.input.value); sec.questions.push(q); renderQuestions(); changed();
            var el = document.getElementById("prompt-" + q.id); if (el) el.focus();
          } })]),
        ]));
      });
      summary();
    }

    function questionCard(sec, q, qi, number) {
      var li = h("li", { class: "t-q cut-frame" });
      var prompt = T.field({ id: "prompt-" + q.id, label: "Question " + number + " · " + X.questionTypes[q.type], type: "textarea", rows: 2, value: q.prompt, maxlength: 4000 });
      prompt.input.addEventListener("input", function () { q.prompt = prompt.input.value; changed(); });
      var pts = T.field({ label: "Points", type: "number", min: 0.5, step: 0.5, value: q.points, cls: "t-field--points" });
      pts.input.addEventListener("input", function () { q.points = +pts.input.value; changed(); });

      li.appendChild(h("div", { class: "t-q__head" }, [prompt.wrap, pts.wrap]));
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
        var idf = T.field({ label: "Accepted answers (one per line)", type: "textarea", rows: 2, value: (q.answer || []).join("\n"), hint: "Matching ignores capital letters and extra spaces." });
        idf.input.addEventListener("input", function () { q.answer = idf.input.value.split("\n").map(function (s) { return s.trim(); }).filter(Boolean); changed(); });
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
      } else {
        var g = T.field({ label: "Grading guide (only you see this)", type: "textarea", rows: 2, value: q.guide || "", maxlength: 2000, hint: "Essays are graded by you in Grades & Results." });
        g.input.addEventListener("input", function () { q.guide = g.input.value; changed(); });
        box.appendChild(g.wrap);
      }
      return box;
    }

    /* ---- save / submit ------------------------------------------------------------ */
    function payload() {
      var p = JSON.parse(JSON.stringify(exam));
      ["status", "reviewNote", "history"].forEach(function (k) { delete p[k]; });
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
