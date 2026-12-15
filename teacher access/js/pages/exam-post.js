/* ==========================================================================
   TEACHER ACCESS — Post an Exam.
   Attach an exam file, post it to one of your classes, and the SERVER
   generates a random numeric code for that exam (8 digits; at least 6).
   Students on the class roster enter the code in the Student Portal
   ("Enter code to answer exam") to open the file and submit their answer.
   The code is shown in full once, masked in lists, and every later reveal
   is recorded in Activity History.

   Deep links: exam-post.html?id=<postId>   ?new=1&class=<classId>
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var tcfg = ExamApp.teacherConfig;
  var U = tcfg.uploads;
  var TYPES = tcfg.exams.types.filter(function (t) { return tcfg.exams.approvalTypes.indexOf(t) === -1; });
  var MODES = [["text", "Written answer"], ["file", "File upload"], ["both", "Written answer and file"]];
  var ACCEPT = Object.keys(U.accept);
  var LIMIT = U.maxBytes;
  var EXT_ACCEPT = ACCEPT.map(function (k) { return U.accept[k].ext.map(function (e) { return "." + e; }).join(","); }).join(",");

  /* ---- small helpers ------------------------------------------------------------- */

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject({ code: "FILE_UNREADABLE", message: "The file could not be read. Nothing was posted." }); };
      r.readAsDataURL(file);
    });
  }

  function localCheck(file) {
    var ext = (file.name.split(".").pop() || "").toLowerCase();
    var rule = U.accept[file.type];
    if (!rule || rule.ext.indexOf(ext) === -1) return "This file type is not allowed. Allowed: " + ACCEPT.map(function (k) { return U.accept[k].label; }).join(", ") + ".";
    if (!file.size) return "The file is empty.";
    if (file.size > LIMIT) return "Files must be " + T.bytes(LIMIT) + " or smaller.";
    return null;
  }

  function openFile(c, preview) {
    var m = /^data:([^;]+);base64,(.*)$/.exec(c.dataUrl);
    var bin = atob(m[2]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([arr], { type: m[1] }));
    if (!preview) {
      var a = h("a", { href: url, download: c.name }); document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      return;
    }
    var media = c.type.indexOf("image/") === 0 ? h("img", { src: url, alt: "Preview of " + c.name, class: "t-file-preview" })
      : h("iframe", { src: url, title: "Preview of " + c.name, class: "t-file-preview t-file-preview--doc" });
    T.dialog({ title: c.name, eyebrow: "Preview", xwide: true, body: media, onClose: function () { URL.revokeObjectURL(url); } });
  }
  function previewable(type) { return type === "application/pdf" || type.indexOf("image/") === 0; }

  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { T.announce("Code copied."); }, function () { T.announce("Copy failed — select the code and copy it manually.", "error"); });
    }
    T.announce("Select the code and copy it manually.", "info");
  }

  function grouped(code) { return code.length === 8 ? code.slice(0, 4) + " " + code.slice(4) : code; }

  function codeBlock(code) {
    return h("div", { class: "t-code-reveal" }, [
      h("code", { class: "cr-code t-code", "aria-label": "Exam code " + code.split("").join(" ") }, grouped(code)),
      T.btn("Copy", { onClick: function () { copy(code); } }),
    ]);
  }

  /* Shown once, right after posting or regenerating. */
  function showCode(post, code, fresh) {
    T.dialog({
      title: fresh ? "Exam posted" : "New code for “" + post.title + "”", eyebrow: post.classLabel,
      lead: "Give this code to your students. They enter it in the Student Portal under “Enter Exam Code” to open the exam.",
      body: h("div", { class: "stack" }, [
        codeBlock(code),
        h("p", { class: "text-muted t-post-codehint" }, "Only the " + post.counts.eligible + " students enrolled in " + post.classLabel +
          " can use it, from " + ui.formatDate(post.opensAt) + " until " + ui.formatDate(post.closesAt) + ". The code is masked from now on; revealing it again is recorded in your activity history."),
      ]),
      actions: [{ label: "Done", primary: true }],
    });
  }

  function windowText(p) { return ui.formatDate(p.opensAt) + " → " + ui.formatDate(p.closesAt); }

  /* ---- page --------------------------------------------------------------------- */

  /* ---- live (Supabase) page: post an examination you created ---------------------- */

  function livePage(ctx) {
    var X = ExamApp.teacherTransfer;
    var R = tcfg.routes;
    ctx.root.appendChild(T.pageHead("Post an Exam",
      "Post an examination you created to its class. Every type — quiz, practice test, prelim, midterm, final or special — goes live right away; no approval is needed.", [
        h("a", { class: "btn btn--primary btn--sm", href: R.exams + "?new=1" }, "New examination"),
        T.btn("Import examination", { onClick: function () {
          X.importExam(ctx, { onDone: function (exam) { window.location.href = R.examEditor + "?id=" + encodeURIComponent(exam.id); } });
        } }),
      ]));
    var readyBox = h("div"), postedBox = h("div");
    ctx.root.appendChild(T.section("Ready to post", readyBox));
    ctx.root.appendChild(T.section("Posted exams", postedBox));

    function items(e) { return e.questionCount + " items · " + e.totalPoints + " pts"; }
    function classCell(e) { return h("a", { href: T.links.cls(e.classId) }, e.subjectCode + " · " + e.section); }
    function exportBtn(e) {
      return T.btn("Export", { onClick: function () { X.exportExam(ctx, e.id).catch(function (err) { T.showError(ctx.alert, err); }); }, aria: "Export " + e.title });
    }

    function reload() {
      T.loadRegion(readyBox, "Loading examinations", function () {
        return api.listExams(ctx.token).then(function (all) {
          draw(readyBox, all.filter(function (e) { return !!X.postStep(e); }), "Nothing to post",
            "Create an examination (or import one), then post it from here.", [
              { label: "Opens", render: function (e) { return e.availableAt ? T.dayTime(e.availableAt) : "Not set"; } },
              { label: "Status", render: function (e) { return h("div", null, [T.statusChip(e.status),
                e.reviewNote && e.status === "returned" ? h("p", { class: "t-cell-note t-cell-note--warn" }, "Returned: " + e.reviewNote) : null]); } },
              { label: "Actions", render: function (e) {
                var step = X.postStep(e);
                var editable = e.status === "draft" || e.status === "returned";
                return h("div", { class: "t-row-actions" }, [
                  T.btn(step.label, { primary: true, onClick: function () {
                    X.postExam(ctx, e).then(function (res) { if (res) reload(); }, function (err) {
                      T.showError(ctx.alert, err, { title: "Not posted" });
                      if (err && (err.code === "VERSION_CONFLICT" || err.code === "APPROVAL_REQUIRED")) reload();
                    });
                  } }),
                  editable ? h("a", { class: "btn btn--ghost btn--sm", href: R.examEditor + "?id=" + encodeURIComponent(e.id) }, "Edit") : null,
                  h("a", { class: "btn btn--ghost btn--sm", href: R.examPreview + "?id=" + encodeURIComponent(e.id) }, "Preview"),
                  exportBtn(e),
                ]);
              } },
            ]);
          draw(postedBox, all.filter(function (e) { return e.status === "published"; }), "Nothing posted yet",
            "Posted examinations appear here with their submissions.", [
              { label: "Window", render: function (e) { return (e.availableAt ? T.dayTime(e.availableAt) : "?") + " → " + (e.deadline ? T.dayTime(e.deadline) : "?"); } },
              { label: "Submitted", num: true, render: function (e) { return String(e.submissionCount || 0); } },
              { label: "Actions", render: function (e) { return h("div", { class: "t-row-actions" }, [
                h("a", { class: "btn btn--primary btn--sm", href: R.grades + "?exam=" + encodeURIComponent(e.id) }, "Grades"),
                h("a", { class: "btn btn--ghost btn--sm", href: R.examPreview + "?id=" + encodeURIComponent(e.id) }, "Preview"),
                exportBtn(e)]); } },
            ]);
        });
      });
    }

    function draw(box, rows, emptyTitle, emptyText, extra) {
      box.innerHTML = "";
      if (!rows.length) return T.empty(box, emptyTitle, emptyText);
      box.appendChild(T.table([
        { label: "Examination", render: function (e) { return h("div", null, [e.title, h("p", { class: "t-cell-note" }, e.type + " · " + items(e))]); } },
        { label: "Class", render: classCell },
      ].concat(extra), rows, { label: emptyTitle }));
    }

    reload();
  }

  T.page("examPosts", function (ctx) {
    if (ctx.session && ctx.session.identitySession && ExamApp.teacherTransfer) return livePage(ctx);
    var postId = T.param("id");
    var can = ExamApp.teacherPolicy.can(ctx.profile, "upload.manage") && ExamApp.teacherPolicy.can(ctx.profile, "exam.code");
    if (postId) return detail(ctx, postId, can);

    ctx.root.appendChild(T.pageHead("Post an Exam",
      "Attach an exam file, post it to a class and share the generated code. Students enter the code to open and answer it."));
    if (!can) {
      var d0 = h("div");
      T.empty(d0, "Permission required", "Posting an exam needs the “upload files” and “generate exam codes” permissions. Request them in the Appeal Center.");
      ctx.root.appendChild(d0);
    } else {
      ctx.root.appendChild(form(ctx, reloadList));
    }
    var listBox = h("div");
    ctx.root.appendChild(T.section("Posted exams", listBox));
    function reloadList() { loadList(ctx, listBox); }
    reloadList();
  });

  /* ---- post form ------------------------------------------------------------------ */

  function form(ctx, onPosted) {
    var t0 = Date.now();
    var cls = T.field({ label: "Class", type: "select", options: [["", "Loading…"]], required: true });
    var title = T.field({ label: "Title", maxlength: 150, required: true, placeholder: "e.g. Quiz 3 — Laplace transforms" });
    var type = T.field({ label: "Type", type: "select", options: TYPES.map(function (x) { return [x, x]; }),
      hint: "Examinations with questions are created in the Examination Center." });
    var instr = T.field({ label: "Instructions for students", type: "textarea", rows: 3, maxlength: 4000, placeholder: "Answer all items. Show your solutions…" });
    var opens = T.field({ label: "Opens", type: "datetime-local", value: T.toLocalInput(new Date(t0).toISOString()), required: true });
    var closes = T.field({ label: "Closes", type: "datetime-local", value: T.toLocalInput(new Date(t0 + 24 * 3600000).toISOString()), required: true });
    var dur = T.field({ label: "Time limit (minutes)", type: "number", value: "60", min: 0, max: 600, step: 1, hint: "Counted from when each student enters the code. 0 = no limit (until the closing time)." });
    var mode = T.field({ label: "Students answer with", type: "select", options: MODES, value: "both" });
    var score = T.field({ label: "Total score", type: "number", value: "50", min: 1, max: 1000, step: 1, required: true });
    var fileInput = h("input", { type: "file", accept: EXT_ACCEPT, id: "post-file", class: "t-file-input", "aria-describedby": "post-file-hint post-file-error" });
    var fileErr = h("p", { class: "field__error", id: "post-file-error", hidden: true });
    var formErr = h("div", { class: "alert cut-frame", role: "alert", tabindex: "-1", hidden: true });
    var postBtn = T.btn("Post exam and generate code", { primary: true, submit: true, small: false });
    var key = null;

    var fields = { classId: cls, title: title, type: type, opensAt: opens, closesAt: closes, durationMinutes: dur, answerMode: mode, maxScore: score };
    [cls, title, type, instr, opens, closes, dur, mode, score].forEach(function (f) { f.input.addEventListener("input", function () { key = null; }); });
    fileInput.addEventListener("change", function () { key = null; fileErr.hidden = true; fileInput.removeAttribute("aria-invalid"); });

    var el = h("form", { class: "stack t-post-form", novalidate: true, onsubmit: function (e) { e.preventDefault(); submit(); } }, [
      formErr,
      h("div", { class: "t-form-grid" }, [cls.wrap, title.wrap, type.wrap, mode.wrap]),
      instr.wrap,
      h("div", { class: "t-form-grid" }, [opens.wrap, closes.wrap, dur.wrap, score.wrap]),
      h("div", { class: "field" }, [h("label", { class: "field__label", for: "post-file" }, "Exam file (questionnaire)"), fileInput,
        h("p", { class: "field__hint", id: "post-file-hint" }, "PDF, PNG, JPEG or Word (.docx) · up to " + T.bytes(LIMIT) + "."), fileErr]),
      h("div", { class: "t-row-actions" }, postBtn),
    ]);

    api.listClasses(ctx.token, { archived: false }).then(function (list) {
      cls.input.innerHTML = "";
      cls.input.appendChild(h("option", { value: "" }, list.length ? "Choose a class" : "No active classes"));
      list.forEach(function (c) { cls.input.appendChild(h("option", { value: c.id }, c.subjectCode + " · " + c.section + " (" + c.studentCount + " students)")); });
      var want = T.param("class");
      if (want) cls.input.value = want;
      if (T.param("new")) title.input.focus();
    }, function (err) { if (!T.handleAuth(err)) T.showError(ctx.alert, err); });

    function setInvalid(f, msg) {
      var e = f.wrap.querySelector(".field__error");
      if (!e) { e = h("p", { class: "field__error" }); f.wrap.appendChild(e); }
      e.textContent = msg; e.hidden = false; f.input.setAttribute("aria-invalid", "true");
    }
    function clearInvalid() {
      Object.keys(fields).forEach(function (k) {
        var e = fields[k].wrap.querySelector(".field__error"); if (e) e.hidden = true;
        fields[k].input.removeAttribute("aria-invalid");
      });
      fileErr.hidden = true; formErr.hidden = true;
    }

    function submit() {
      clearInvalid();
      var file = fileInput.files[0];
      var local = [];
      if (!cls.input.value) local.push(["classId", "Choose a class."]);
      if (title.input.value.trim().length < 3) local.push(["title", "Give the exam a title (at least 3 characters)."]);
      if (!file) { fileErr.textContent = "Attach the exam file."; fileErr.hidden = false; fileInput.setAttribute("aria-invalid", "true"); }
      else { var p = localCheck(file); if (p) { fileErr.textContent = p; fileErr.hidden = false; fileInput.setAttribute("aria-invalid", "true"); } }
      local.forEach(function (x) { setInvalid(fields[x[0]], x[1]); });
      if (local.length) return fields[local[0][0]].input.focus();
      if (!fileErr.hidden) return fileInput.focus();

      ui.setBusy(postBtn, true, "Posting…");
      key = key || api.idempotencyKey("post");     // a retry reuses the key → never two posts
      readFile(file).then(function (dataUrl) {
        return api.postExam(ctx.token, {
          classId: cls.input.value, title: title.input.value, type: type.input.value, instructions: instr.input.value,
          opensAt: T.fromLocalInput(opens.input.value), closesAt: T.fromLocalInput(closes.input.value),
          durationMinutes: dur.input.value, answerMode: mode.input.value, maxScore: score.input.value,
          file: { name: file.name, type: file.type, size: file.size, dataUrl: dataUrl }, idempotencyKey: key,
        });
      }).then(function (res) {
        ui.setBusy(postBtn, false);
        key = null;
        title.input.value = ""; instr.input.value = ""; fileInput.value = "";
        showCode(res.post, res.code, true);
        onPosted();
      }, function (err) {
        ui.setBusy(postBtn, false);
        if (T.handleAuth(err)) return;
        if (!api.isRetryable(err)) key = null;
        var issues = err && err.details && err.details.issues;
        if (issues && issues.length) {
          issues.forEach(function (i) { if (fields[i.path]) setInvalid(fields[i.path], i.message); });
          var first = issues[0].path === "file" ? fileInput : fields[issues[0].path] && fields[issues[0].path].input;
          if (issues[0].path === "file") { fileErr.textContent = issues[0].message; fileErr.hidden = false; }
          if (first) { first.focus(); return; }
        }
        if (/^FILE_|UPLOAD_FAILED/.test(err.code || "")) { fileErr.textContent = ui.errorMessage(err); fileErr.hidden = false; fileInput.focus(); return; }
        T.showError(formErr, err, { title: "Not posted" });
        formErr.focus();
      });
    }

    return T.section("Post a new exam", el);
  }

  /* ---- list -------------------------------------------------------------------- */

  function loadList(ctx, box) {
    T.loadRegion(box, "Loading posted exams", function () {
      return api.listExamPosts(ctx.token).then(function (posts) {
        box.innerHTML = "";
        if (!posts.length) return T.empty(box, "Nothing posted yet", "Exams you post appear here with their codes and submissions.");
        box.appendChild(T.table([
          { label: "Exam", render: function (p) { return h("div", null, [h("a", { href: T.links.examPost(p.id) }, p.title), h("p", { class: "t-cell-note" }, p.type + " · " + p.file.name)]); } },
          { label: "Class", render: function (p) { return h("a", { href: T.links.cls(p.classId) }, p.classLabel); } },
          { label: "Window", render: function (p) { return windowText(p); } },
          { label: "Status", render: function (p) { return T.statusChip(p.status); } },
          { label: "Code", render: function (p) { return h("code", { class: "t-code--masked", "aria-label": "Code hidden" }, p.codeMasked); } },
          { label: "Submitted", num: true, render: function (p) { return p.counts.submitted + " / " + p.counts.eligible; } },
          { label: "Actions", render: function (p) {
            return h("div", { class: "t-row-actions" }, [
              h("a", { class: "btn btn--sm btn--primary", href: T.links.examPost(p.id) }, p.counts.submitted > p.counts.graded ? "Grade" : "Open"),
              T.btn("Reveal code", { small: true, onClick: function () { reveal(ctx, p); }, aria: "Reveal code for " + p.title }),
            ]);
          } },
        ], posts, { label: "Posted exams" }));
      });
    });
  }

  function reveal(ctx, p) {
    api.revealExamPostCode(ctx.token, p.id).then(function (r) {
      T.dialog({ title: p.title, eyebrow: "Exam code · " + p.classLabel, lead: "This view was recorded in your activity history.",
        body: codeBlock(r.code), actions: [{ label: "Close", primary: true }] });
    }, function (err) { if (!T.handleAuth(err)) T.showError(ctx.alert, err); });
  }

  /* ---- one post: details, code, submissions, grading ------------------------------ */

  function detail(ctx, postId, can) {
    var head = h("div"), info = h("div"), subs = h("div");
    ctx.root.appendChild(h("p", { class: "t-back" }, h("a", { href: tcfg.routes.examPosts }, "← All posted exams")));
    ctx.root.appendChild(head);
    ctx.root.appendChild(info);
    ctx.root.appendChild(T.section("Students", subs));
    load();

    function load() {
      return T.loadRegion(subs, "Loading submissions", function () {
        return api.listExamPostSubmissions(ctx.token, postId).then(function (res) { render(res); });
      }).then(function () {}, function () {});
    }

    function render(res) {
      var p = res.post, s = res.summary;
      head.innerHTML = ""; info.innerHTML = ""; subs.innerHTML = "";
      head.appendChild(T.pageHead(p.title, p.type + " · " + p.classLabel + " · " + p.subjectTitle, [T.statusChip(p.status)]));

      var codeArea = h("div", { class: "t-code-reveal" }, [
        h("code", { class: "cr-code t-code t-code--masked", "aria-label": "Code hidden" }, p.codeMasked),
        T.btn("Reveal", { onClick: function () { reveal(ctx, p); }, disabled: !can }),
        p.status !== "closed" ? T.btn("Regenerate", { disabled: !can, onClick: regen }) : null,
        p.status !== "closed" ? T.btn("Close now", { danger: true, onClick: close }) : null,
      ]);

      var fileRow = h("div", { class: "t-row-actions" }, [
        h("span", null, p.file.name + " · " + T.bytes(p.file.size)),
        previewable(p.file.type) ? T.btn("Preview", { small: true, onClick: function () { getFile(null, true); } }) : null,
        T.btn("Download", { small: true, onClick: function () { getFile(null, false); } }),
      ]);

      info.appendChild(h("div", { class: "t-post-grid" }, [
        T.section("Exam", T.kv([
          ["Class", h("a", { href: T.links.cls(p.classId) }, p.classLabel)],
          ["Opens", ui.formatDate(p.opensAt)],
          ["Closes", ui.formatDate(p.closesAt) + (p.closedEarly ? " (closed by you)" : "")],
          ["Time limit", p.durationMinutes ? p.durationMinutes + " minutes from entering the code" : "None (until closing)"],
          ["Answer with", p.answerModeLabel],
          ["Total score", String(p.maxScore)],
          ["Instructions", p.instructions || "—"],
          ["Attached file", fileRow],
        ])),
        T.section("Exam code", h("div", { class: "stack" }, [
          codeArea,
          h("p", { class: "text-muted t-post-codehint" }, p.codeLength + "-digit code, generated by the server. Only students enrolled in this class can use it while the exam is open. Regenerating stops the old code; students who already entered it keep access."),
          T.kv([["Eligible students", String(s.eligible)], ["Entered the code", String(p.counts.unlocked)], ["Submitted", String(s.submitted + s.graded)], ["Graded", String(s.graded)], ["Average score", s.average == null ? "—" : s.average + " / " + p.maxScore]]),
        ])),
      ]));

      if (!res.rows.length) return T.empty(subs, "No students", "Nobody was enrolled in the class when this exam was posted.");
      subs.appendChild(T.table([
        { label: "Student", render: function (r) { return h("div", null, [r.fullName, h("p", { class: "t-cell-note" }, r.studentNo)]); } },
        { label: "Status", render: function (r) { return h("div", null, [T.statusChip(r.status), r.late ? h("p", { class: "t-cell-note t-cell-note--warn" }, "Late") : null]); } },
        { label: "Entered code", render: function (r) { return r.unlockedAt ? ui.formatDate(r.unlockedAt) : "—"; } },
        { label: "Submitted", render: function (r) { return r.submittedAt ? ui.formatDate(r.submittedAt) : "—"; } },
        { label: "Score", num: true, render: function (r) { return r.score == null ? "—" : r.score + " / " + p.maxScore; } },
        { label: "Actions", render: function (r) {
          return r.submittedAt ? T.btn(r.score == null ? "Grade" : "View / regrade", { small: true, primary: r.score == null, onClick: function () { grade(p, r); }, aria: "Grade " + r.fullName }) : "—";
        } },
      ], res.rows, { label: "Students and submissions" }));

      function regen() {
        T.confirm({ title: "Generate a new code?", message: "The current code stops working immediately. Students who already entered it keep access.", confirmLabel: "Generate new code" }).then(function (y) {
          if (!y) return;
          api.regenerateExamPostCode(ctx.token, p.id).then(function (r) { showCode(r.post, r.code, false); load(); },
            function (err) { if (!T.handleAuth(err)) T.showError(ctx.alert, err); });
        });
      }
      function close() {
        T.confirm({ title: "Close this exam now?", message: "No one can enter the code or submit after this. Answers already submitted are kept.", confirmLabel: "Close exam" }).then(function (y) {
          if (!y) return;
          api.closeExamPost(ctx.token, p.id).then(function () { T.announce("Exam closed."); load(); },
            function (err) { if (!T.handleAuth(err)) T.showError(ctx.alert, err); });
        });
      }
    }

    function getFile(studentNo, preview) {
      return api.getExamPostFile(ctx.token, postId, studentNo || undefined).then(function (c) { openFile(c, preview); },
        function (err) { if (!T.handleAuth(err)) T.showError(ctx.alert, err); });
    }

    function grade(p, r) {
      var sc = T.field({ label: "Score (0–" + p.maxScore + ")", type: "number", min: 0, max: p.maxScore, step: 0.5, value: r.score == null ? "" : String(r.score), required: true });
      var fb = T.field({ label: "Feedback to the student", type: "textarea", rows: 3, maxlength: 2000, value: r.feedback });
      var body = h("div", { class: "stack" }, [
        T.kv([["Submitted", ui.formatDate(r.submittedAt) + (r.late ? " (late)" : "")], ["Entered code", r.unlockedAt ? ui.formatDate(r.unlockedAt) : "—"]]),
        r.text ? h("div", null, [h("p", { class: "field__label" }, "Written answer"), h("pre", { class: "t-answer-text" }, r.text)]) : null,
        r.file ? h("div", { class: "t-row-actions" }, [h("span", null, "Answer file: " + r.file.name + " · " + T.bytes(r.file.size)),
          previewable(r.file.type) ? T.btn("Preview", { small: true, onClick: function () { getFile(r.studentNo, true); } }) : null,
          T.btn("Download", { small: true, onClick: function () { getFile(r.studentNo, false); } })]) : null,
        !r.text && !r.file ? h("p", { class: "text-muted" }, "The student submitted without an answer.") : null,
        sc.wrap, fb.wrap,
      ]);
      T.dialog({ title: r.fullName, eyebrow: p.title + " · " + r.studentNo, wide: true, body: body,
        actions: [{ label: "Cancel" }, { label: "Save grade", primary: true, onClick: function () {
          return api.gradeExamPostSubmission(ctx.token, p.id, r.studentNo, { score: sc.input.value, feedback: fb.input.value, baseVersion: r.version })
            .then(function () { T.announce("Grade saved. The student can now see it."); load(); },
              function (e) { if (e && e.code === "VERSION_CONFLICT") load(); throw e; });
        } }] });
      sc.input.focus();
    }
  }
})(window.ExamApp);
