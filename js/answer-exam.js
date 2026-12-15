/* ==========================================================================
   Enter Exam Code — answer an exam your instructor posted.

   1. Enter the numeric code from your instructor (at least 6 digits).
   2. The server checks it is for an exam posted to YOUR class and that the
      exam is open, then unlocks it for you.
   3. Open the attached exam file, write your answer and/or attach a file,
      and submit once before your time runs out.

   Deep link: answer-exam.html?post=<postId>  (from a notification or list)
   The written answer is kept as a draft on this device until it is
   submitted, so a refresh or closed tab does not lose it.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var P = ExamApp.postedExams;
  var S = ExamApp.postedExamStore;
  var ui = ExamApp.ui;
  var CUI = ExamApp.classroomUI;
  var el = CUI.el;
  var routes = ExamApp.config.routes;

  var alertEl = document.getElementById("page-alert");
  var form = document.getElementById("code-form");
  var input = document.getElementById("exam-code");
  var codeErr = document.getElementById("exam-code-error");
  var openBtn = document.getElementById("code-submit");
  var examBox = document.querySelector('[data-region="exam"]');
  var listBox = document.querySelector('[data-region="posted"]');

  var ACCEPT = S ? S.ACCEPT : {};
  var LIMIT = S ? S.MOCK_MAX_BYTES : 2 * 1024 * 1024;
  var EXT = Object.keys(ACCEPT).map(function (k) { return ACCEPT[k].ext.map(function (e) { return "." + e; }).join(","); }).join(",");
  var TONE = { success: "badge--success", warning: "badge--warning", error: "badge--error", info: "badge--info", neutral: "" };

  var token = null, studentId = null;
  var timer = null, dirty = false;

  /* ---- helpers ----------------------------------------------------------------- */

  function badge(status) {
    var s = P.STATUS[status] || { label: status, tone: "neutral" };
    var b = el("span", "badge cr-status " + (TONE[s.tone] || ""), s.label);
    return b;
  }

  function meta(rows) {
    var dl = el("dl", "cr-exam__meta");
    rows.forEach(function (r) {
      if (!r) return;
      dl.appendChild(el("dt", null, r[0]));
      var dd = el("dd");
      if (typeof r[1] === "string") dd.textContent = r[1]; else dd.appendChild(r[1]);
      dl.appendChild(dd);
    });
    return dl;
  }

  function bytes(n) { return n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 102.4) / 10 + " KB" : Math.round(n / 104857.6) / 10 + " MB"; }
  function limitText(x) { return x.durationMinutes ? CUI.duration(x.durationMinutes) + " after you enter the code" : "No time limit (until it closes)"; }

  function setParam(postId) {
    var u = new URL(location.href);
    if (postId) u.searchParams.set("post", postId); else u.searchParams.delete("post");
    history.replaceState(null, "", u.pathname + u.search);
  }

  function draftKey(postId) { return "icct-exam.posted-draft." + studentId + "." + postId; }
  function getDraft(postId) { try { return localStorage.getItem(draftKey(postId)) || ""; } catch (e) { return ""; } }
  function setDraft(postId, v) { try { if (v) localStorage.setItem(draftKey(postId), v); else localStorage.removeItem(draftKey(postId)); } catch (e) { /* storage full / blocked */ } }

  function openFile(c, download) {
    var m = /^data:([^;]+);base64,(.*)$/.exec(c.dataUrl);
    var bin = atob(m[2]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([arr], { type: m[1] }));
    if (download) {
      var a = el("a"); a.href = url; a.download = c.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    } else {
      window.open(url, "_blank", "noopener");
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    }
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject({ code: "FILE_UNREADABLE", message: "Your file could not be read. Nothing was submitted." }); };
      r.readAsDataURL(file);
    });
  }

  function localFileProblem(file) {
    var ext = (file.name.split(".").pop() || "").toLowerCase();
    var rule = ACCEPT[file.type];
    if (!rule || rule.ext.indexOf(ext) === -1) return "Use a PDF, PNG, JPEG or Word (.docx) file.";
    if (!file.size) return "The file is empty.";
    if (file.size > LIMIT) return "Files must be " + bytes(LIMIT) + " or smaller" + (P.isMock() ? " in mock mode." : ".");
    return null;
  }

  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

  window.addEventListener("beforeunload", function (e) { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

  /* ---- code form --------------------------------------------------------------- */

  function showCodeError(msg) {
    codeErr.textContent = msg; codeErr.hidden = false;
    input.setAttribute("aria-invalid", "true");
    input.focus();
  }

  input.addEventListener("input", function () {
    codeErr.hidden = true; input.removeAttribute("aria-invalid");
    if (/[^\d\s-]/.test(input.value)) input.value = input.value.replace(/[^\d\s-]/g, "");   // digits only
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    ui.hideAlert(alertEl);
    var problem = P.codeError(input.value);
    if (problem) return showCodeError(problem);
    ui.setBusy(openBtn, true, "Checking…");
    P.redeemExamCode(token, input.value).then(function (x) {
      ui.setBusy(openBtn, false);
      input.value = "";
      setParam(x.id);
      renderExam(x, true);
      loadList();
    }, function (err) {
      ui.setBusy(openBtn, false);
      if (ExamApp.auth.isAuthError(err)) { ExamApp.auth.signOut(err); return; }
      // Wrong or rate-limited codes are a guessing signal. Only the error code is
      // kept — never the code that was typed. The server keeps the real count.
      if (err && (err.code === "INVALID_CODE" || err.code === "RATE_LIMITED") && ExamApp.securityLog) {
        ExamApp.securityLog.record("permission.denied", { env: "student", reason: "exam-code", code: err.code });
      }
      showCodeError(ui.errorMessage(err));
    });
  });

  /* ---- one exam -------------------------------------------------------------------- */

  function loadExam(postId) {
    ui.renderState(examBox, { tone: "busy", title: "Opening the exam", text: "One moment…" });
    examBox.hidden = false;
    P.getPostedExam(token, postId).then(function (x) { renderExam(x, false); }, function (err) {
      stopTimer();
      if (err && err.code === "LOCKED") {
        var s = err.details && err.details.summary;
        examBox.innerHTML = "";
        ui.renderState(examBox, { tone: "info", title: s ? s.title : "Enter the code first",
          text: (s ? s.subjectCode + " · " + s.teacherName + ". " : "") + "Enter the exam code from your instructor above to open this exam." });
        input.focus();
        return;
      }
      ui.renderState(examBox, { tone: err && err.code === "NOT_FOUND" ? "warning" : "error", title: "Unable to open", text: ui.errorMessage(err) });
    });
  }

  function renderExam(x, justUnlocked) {
    stopTimer();
    dirty = false;
    examBox.hidden = false;
    examBox.innerHTML = "";
    var card = el("article", "cr-block pe-exam cut-frame");

    var top = el("div", "cr-exam__top");
    top.appendChild(el("span", "cr-exam__type", x.type));
    var bs = el("span", "cr-exam__badges"); bs.appendChild(badge(x.status)); if (P.isMock()) bs.appendChild(el("span", "badge badge--mock", "Mock"));
    top.appendChild(bs);
    card.appendChild(top);
    var h2 = el("h2", "pe-exam__title", x.title); h2.tabIndex = -1;
    card.appendChild(h2);
    if (justUnlocked) card.appendChild(el("p", "pe-ok", "Code accepted. The exam is unlocked for you."));

    card.appendChild(meta([
      ["Subject", x.subjectCode + " · " + x.subjectTitle],
      ["Class", x.classLabel],
      ["Instructor", x.teacherName],
      ["Closes", ui.formatDate(x.closesAt)],
      ["Time limit", limitText(x)],
      ["Answer with", x.answerModeLabel],
      ["Total score", String(x.maxScore)],
    ]));

    if (x.instructions) {
      card.appendChild(el("h3", "pe-sub", "Instructions"));
      card.appendChild(el("p", "pe-instructions", x.instructions));
    }

    if (x.file) {
      card.appendChild(el("h3", "pe-sub", "Exam file"));
      var fr = el("div", "pe-file");
      fr.appendChild(el("span", null, x.file.name + " · " + bytes(x.file.size)));
      var view = el("button", "btn btn--primary btn--sm", "Open exam file"); view.type = "button";
      var dl = el("button", "btn btn--ghost btn--sm", "Download"); dl.type = "button";
      function get(download, b) {
        ui.setBusy(b, true, "Opening…");
        P.getPostedExamFile(token, x.id).then(function (c) { ui.setBusy(b, false); openFile(c, download); },
          function (err) { ui.setBusy(b, false); ui.showAlert(alertEl, { title: "Unable to open the file", message: ui.errorMessage(err) }); });
      }
      view.addEventListener("click", function () { get(false, view); });
      dl.addEventListener("click", function () { get(true, dl); });
      fr.appendChild(view); fr.appendChild(dl);
      card.appendChild(fr);
    }

    if (x.status === "unlocked") card.appendChild(answerForm(x));
    else card.appendChild(resultPanel(x));

    var back = el("p", "pe-back");
    var a = el("a", null, "← All posted exams"); a.href = routes.answerExam;
    back.appendChild(a);
    examBox.appendChild(back);
    examBox.appendChild(card);
    h2.focus();
  }

  function resultPanel(x) {
    var box = el("div", "pe-result");
    if (x.status === "missed") {
      box.appendChild(el("h3", "pe-sub", "Not submitted"));
      box.appendChild(el("p", "text-muted", "The time for this exam ended before an answer was submitted. Contact your instructor if you think this is wrong."));
      return box;
    }
    box.appendChild(el("h3", "pe-sub", x.status === "graded" ? "Your grade" : "Submitted"));
    if (x.status === "graded") {
      box.appendChild(el("p", "pe-score", x.score + " / " + x.maxScore));
      if (x.feedback) { box.appendChild(el("p", "field__label", "Feedback from your instructor")); box.appendChild(el("p", "pe-instructions", x.feedback)); }
    } else {
      box.appendChild(el("p", "text-muted", "Your instructor has your answer. The grade appears here once it is checked."));
    }
    var rows = [["Submitted", ui.formatDate(x.submittedAt) + (x.late ? " (late)" : "")]];
    if (x.answer && x.answer.file) rows.push(["Your file", x.answer.file.name + " · " + bytes(x.answer.file.size)]);
    box.appendChild(meta(rows));
    if (x.answer && x.answer.text) { box.appendChild(el("p", "field__label", "Your written answer")); box.appendChild(el("pre", "pe-answer", x.answer.text)); }
    return box;
  }

  function answerForm(x) {
    var f = el("form", "pe-form stack");
    f.noValidate = true;
    f.appendChild(el("h3", "pe-sub", "Your answer"));

    var clock = el("p", "pe-clock"); clock.setAttribute("role", "timer"); clock.setAttribute("aria-live", "off");
    var warn = el("p", "pe-clock__warn"); warn.setAttribute("aria-live", "assertive");
    f.appendChild(clock); f.appendChild(warn);

    var errBox = el("div", "alert cut-frame"); errBox.setAttribute("role", "alert"); errBox.tabIndex = -1; errBox.hidden = true;
    f.appendChild(errBox);

    var ta = null, fileIn = null, fileErr = null;
    if (x.answerMode !== "file") {
      var tf = el("div", "field");
      var tl = el("label", "field__label", "Written answer"); tl.htmlFor = "pe-text";
      ta = el("textarea", "input input--textarea pe-textarea"); ta.id = "pe-text"; ta.rows = 10; ta.maxLength = 20000;
      ta.value = getDraft(x.id);
      var th = el("p", "field__hint", "Saved as a draft on this device until you submit.");
      var frame = el("div", "input-frame cut-frame cut-frame--sm"); frame.appendChild(ta);
      var glow = el("div", "field__glow"); glow.appendChild(frame);
      tf.appendChild(tl); tf.appendChild(glow); tf.appendChild(th);
      f.appendChild(tf);
      // Written answers are typed, not pasted (same rule as the secure examination).
      ["paste", "drop", "copy", "cut"].forEach(function (t) {
        ta.addEventListener(t, function (e) { e.preventDefault(); th.textContent = "Copy and paste are turned off. Type your answer."; });
      });
      ta.addEventListener("beforeinput", function (e) {
        if (/^insertFrom(Paste|Drop|PasteAsQuotation)$/.test(e.inputType || "")) e.preventDefault();
      });
      ta.addEventListener("input", function () { setDraft(x.id, ta.value); dirty = !!ta.value.trim(); th.textContent = "Draft saved on this device · " + ta.value.length + " characters."; });
      dirty = !!ta.value.trim();
    }
    if (x.answerMode !== "text") {
      var ff = el("div", "field");
      var fl = el("label", "field__label", x.answerMode === "both" ? "Answer file (optional if you wrote your answer)" : "Answer file"); fl.htmlFor = "pe-file";
      fileIn = el("input", "pe-file-input"); fileIn.type = "file"; fileIn.id = "pe-file"; fileIn.accept = EXT;
      var fh = el("p", "field__hint", "PDF, PNG, JPEG or Word (.docx) · up to " + bytes(LIMIT) + (P.isMock() ? " in mock mode" : "") + ". Photos of handwritten solutions are fine.");
      fileErr = el("p", "field__error"); fileErr.hidden = true;
      ff.appendChild(fl); ff.appendChild(fileIn); ff.appendChild(fh); ff.appendChild(fileErr);
      f.appendChild(ff);
      fileIn.addEventListener("change", function () { fileErr.hidden = true; if (fileIn.files[0]) dirty = true; });
    }

    var actions = el("div", "form-actions");
    var submit = el("button", "btn btn--primary", "Submit answer"); submit.type = "submit";
    actions.appendChild(submit);
    f.appendChild(actions);
    f.appendChild(el("p", "text-muted pe-note", "You can submit only once. Check your answer before submitting."));

    var key = null, sending = false;
    var deadline = Date.parse(x.deadline);
    var skew = Date.now() - Date.parse(x.serverNow);   // local clock vs server clock

    function tick() {
      var left = deadline - (Date.now() - skew);
      if (left <= 0) {
        clock.textContent = "Time is up.";
        warn.textContent = "Submitting what you have now…";
        stopTimer();
        if (!sending) send(true);
        return;
      }
      var m = Math.floor(left / 60000), s = Math.floor(left / 1000) % 60, hh = Math.floor(m / 60);
      clock.textContent = "Time left: " + (hh ? hh + "h " + (m % 60) + "m" : m + "m " + ("0" + s).slice(-2) + "s") + " · due " + ui.formatDate(x.deadline);
      if (left < 5 * 60000 && !warn.textContent) warn.textContent = "Less than 5 minutes left. Submit soon.";
    }
    tick();
    timer = setInterval(tick, 1000);

    f.addEventListener("submit", function (e) { e.preventDefault(); send(false); });

    function send(auto) {
      if (sending) return;
      errBox.hidden = true;
      var text = ta ? ta.value : "";
      var file = fileIn && fileIn.files[0];
      if (file) { var p = localFileProblem(file); if (p) { fileErr.textContent = p; fileErr.hidden = false; fileIn.focus(); return; } }
      if (!auto) {
        if (x.answerMode === "text" && !text.trim()) return fail("Write your answer before submitting.", ta);
        if (x.answerMode === "file" && !file) return fail("Attach your answer file before submitting.", fileIn);
        if (x.answerMode === "both" && !text.trim() && !file) return fail("Write your answer or attach a file before submitting.", ta);
      } else if (!text.trim() && !file) {
        warn.textContent = "Time is up and nothing was entered, so nothing was submitted.";
        return;
      }
      var go = auto ? Promise.resolve(true) : CUI.confirm({ title: "Submit your answer?", text: "You can submit only once. After this you cannot change your answer.", confirmLabel: "Submit" }, submit);
      go.then(function (yes) {
        if (!yes) return;
        sending = true;
        ui.setBusy(submit, true, "Submitting…");
        key = key || P.idempotencyKey("pe");        // a retry reuses the key → never two submissions
        (file ? readFile(file) : Promise.resolve(null)).then(function (dataUrl) {
          return P.submitPostedExam(token, x.id, { text: text, file: file ? { name: file.name, type: file.type, size: file.size, dataUrl: dataUrl } : null, idempotencyKey: key });
        }).then(function (res) {
          sending = false; dirty = false;
          setDraft(x.id, "");
          stopTimer();
          ui.showAlert(alertEl, { tone: "success", title: "Answer submitted", message: "Your instructor received your answer for “" + x.title + "”.", focus: false });
          renderExam(res, false);
          loadList();
        }, function (err) {
          sending = false;
          ui.setBusy(submit, false);
          if (!P.isRetryable(err)) key = null;
          if (err && err.code === "ALREADY_SUBMITTED") { setDraft(x.id, ""); dirty = false; loadExam(x.id); return; }
          ui.showAlert(errBox, { title: "Not submitted", message: ui.errorMessage(err) + (P.isRetryable(err) ? " Your answer is still here — press Submit again." : "") });
          errBox.hidden = false; errBox.focus();
        });
      });
    }

    function fail(msg, focusEl) {
      ui.showAlert(errBox, { title: "Not submitted", message: msg });
      errBox.hidden = false;
      if (focusEl) focusEl.focus(); else errBox.focus();
    }

    return f;
  }

  /* ---- list -------------------------------------------------------------------- */

  function loadList() {
    ui.renderState(listBox, { tone: "busy", title: "Loading posted exams", text: "One moment…" });
    P.listPostedExams(token).then(function (list) {
      listBox.innerHTML = "";
      if (!list.length) {
        ui.renderState(listBox, { tone: "info", title: "No posted exams yet", text: "When your instructor posts an exam to your class, it appears here. You will need the exam code they give you." });
        return;
      }
      var grid = el("div", "cr-exam-grid pe-grid");
      list.forEach(function (x) { grid.appendChild(card(x)); });
      listBox.appendChild(grid);
    }, function (err) {
      ui.renderState(listBox, { tone: "error", title: "Unable to load", text: ui.errorMessage(err) });
      var b = el("button", "btn btn--ghost btn--sm cr-retry", "Try again"); b.type = "button";
      b.addEventListener("click", loadList);
      listBox.appendChild(b);
    });
  }

  function card(x) {
    var c = el("article", "cr-exam cut-frame pe-card");
    var top = el("div", "cr-exam__top");
    top.appendChild(el("span", "cr-exam__type", x.type));
    var bs = el("span", "cr-exam__badges"); bs.appendChild(badge(x.status)); top.appendChild(bs);
    c.appendChild(top);
    c.appendChild(el("h3", "cr-exam__title", x.title));
    c.appendChild(meta([
      ["Subject", x.subjectCode + " · " + x.subjectTitle],
      ["Instructor", x.teacherName],
      ["Opens", ui.formatDate(x.opensAt)],
      ["Closes", ui.formatDate(x.closesAt)],
      ["Time limit", x.durationMinutes ? CUI.duration(x.durationMinutes) : "None"],
      x.status === "graded" ? ["Score", x.score + " / " + x.maxScore] : null,
    ]));
    var foot = el("div", "cr-exam__foot");
    var when = x.status === "upcoming" ? "Opens " + CUI.relative(x.opensAt)
      : x.status === "locked" ? "Enter the code from your instructor to open it"
      : x.status === "unlocked" ? "In progress · due " + ui.formatDate(x.deadline)
      : x.status === "submitted" ? "Submitted " + ui.formatDate(x.submittedAt)
      : x.status === "graded" ? "Graded" : "Closed " + ui.formatDate(x.closesAt);
    foot.appendChild(el("p", "cr-exam__when", when));
    var acts = el("div", "cr-exam__actions");
    if (x.status === "locked") {
      var b = el("button", "btn btn--primary btn--sm", "Enter code"); b.type = "button";
      b.setAttribute("aria-label", "Enter the code for " + x.title);
      b.addEventListener("click", function () { input.focus(); input.scrollIntoView({ block: "center" }); });
      acts.appendChild(b);
    } else if (x.unlockedAt) {
      var a = el("a", "btn btn--sm " + (x.status === "unlocked" ? "btn--primary" : "btn--ghost"), x.status === "unlocked" ? "Continue" : "View");
      a.href = routes.answerExam + "?post=" + encodeURIComponent(x.id);
      a.setAttribute("aria-label", (x.status === "unlocked" ? "Continue " : "View ") + x.title);
      a.addEventListener("click", function (e) { e.preventDefault(); setParam(x.id); loadExam(x.id); });
      acts.appendChild(a);
    }
    foot.appendChild(acts);
    c.appendChild(foot);
    return c;
  }

  /* ---- start ------------------------------------------------------------------- */

  function start(session) {
    token = session.token; studentId = session.studentId;
    var postId = new URLSearchParams(location.search).get("post");
    if (postId) loadExam(postId);
    else if (new URLSearchParams(location.search).get("focus") !== "0") input.focus();
    loadList();
  }

  ExamApp.shell.init("answerExam").then(function (ctx) { start(ctx.session); }).catch(function (err) {
    ui.showAlert(alertEl, { title: "Unable to load your profile", message: ui.errorMessage(err), focus: false });
    var s = ExamApp.auth.getSession(); if (s) start(s);
  });
})(window.ExamApp);
