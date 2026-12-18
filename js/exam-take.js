/* ==========================================================================
   Examination-taking interface — exam-take.html?exam=<examId>

   Gate      eligibility + instructions → Start / Resume. Exams flagged
             "verification required" ask for a Gmail code first (the server
             answers STEP_UP_REQUIRED; ExamApp.stepUp handles the code).
   Exam      one question at a time, navigator, previous/next, mark for
             review, allowed tools only, countdown anchored to the SERVER's
             end time (reloading never resets it).
   Saving    every change is kept on this device immediately and sent to the
             server after a short pause (autosave). Offline → retried with
             back-off; the status line always says what is saved.
   Submit    confirmation with a summary; at 0:00 the attempt is submitted
             automatically (the server also closes it on its own).
   Answer keys never reach this page.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var C = ExamApp.classroom;
  var CUI = ExamApp.classroomUI;
  var ui = ExamApp.ui;
  var el = CUI.el;
  var cfg = ExamApp.config.exams;
  var routes = ExamApp.config.routes;
  var L = ExamApp.examLockdown;     // secure mode (full screen, no copy/paste, warnings)
  var lockdown = null;

  var examId = new URLSearchParams(window.location.search).get("exam");
  var gate = document.getElementById("gate");
  var gateBox = document.querySelector('[data-region="gate"]');
  var gateAlert = document.getElementById("gate-alert");
  var examRoot = document.getElementById("exam");
  var qBox = document.querySelector("[data-question]");
  var grid = document.querySelector("[data-grid]");
  var summary = document.querySelector("[data-summary]");
  var clock = document.querySelector("[data-clock]");
  var timerBox = document.querySelector("[data-timer]");
  var saveBox = document.querySelector(".exam-bar__status");
  var saveText = document.querySelector("[data-save]");
  var announceEl = document.querySelector("[data-announce]");
  var offlineEl = document.querySelector("[data-offline]");
  var prevBtn = document.querySelector("[data-prev]");
  var nextBtn = document.querySelector("[data-next]");
  var flagBtn = document.querySelector("[data-flag]");
  var submitBtn = document.querySelector("[data-submit]");
  var nav = document.getElementById("exam-nav");
  var navToggle = document.querySelector("[data-nav-toggle]");

  var session = null, token = null, exam = null, attempt = null;
  var idx = 0, answers = {}, flags = {};
  var versions = {};               // server-confirmed version per question
  var pending = {};                // questions changed locally, not yet acknowledged
  var pendingFlags = {};           // review flags not yet acknowledged
  var baseOverride = {};           // restored-from-outbox base versions
  var conflicts = {};              // qid -> conflict awaiting the student's choice
  var inflight = null, inflightPromise = null, submitKey = null;
  var closed = false, submitting = false, passive = false, tab = null;
  var ended = false, leaving = false;  // session refused by the server (E7) / navigating away on purpose
  var skew = 0, tickTimer = null, saveTimer = null, retryTimer = null, retryDelay = 0, heartbeatTimer = null;
  var warned = {};
  var lastSavedAt = null;

  /* ---- helpers ------------------------------------------------------------ */

  function announce(msg) { announceEl.textContent = ""; setTimeout(function () { announceEl.textContent = msg; }, 30); }
  function serverNow() { return Date.now() + skew; }
  function fmtClock(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    var mm = (h ? String(m).padStart(2, "0") : String(m)) + ":" + String(sec).padStart(2, "0");
    return h ? h + ":" + mm : mm;
  }
  function isEmpty(q, v) {
    if (v === undefined || v === null || v === "") return true;
    if (q.type === "enumeration") return !v.some(function (x) { return String(x).trim(); });
    if (q.type === "problem") return !String(v.final || "").trim() && !String(v.work || "").trim();
    if (typeof v === "string") return !v.trim() || (q.starter && v.trim() === q.starter.trim());
    return false;
  }
  function answered(q) { return !isEmpty(q, answers[q.id]); }

  /* ---- gate: intro / blocked / done ---------------------------------------- */

  function gateState(opts, actions) {
    gate.hidden = false;
    examRoot.hidden = true;
    ui.renderState(gateBox, opts);
    if (actions && actions.length) {
      var row = el("div", "form-actions");
      actions.forEach(function (a) { row.appendChild(a); });
      gateBox.appendChild(row);
    }
  }

  function link(label, href, primary) {
    var a = el("a", "btn btn--sm " + (primary ? "btn--primary" : "btn--ghost"), label);
    a.href = href;
    return a;
  }

  function renderIntro(x) {
    gate.hidden = false;
    examRoot.hidden = true;
    gateBox.innerHTML = "";
    document.title = x.title + " · ICCT Engineering Online Examination";
    var card = el("section", "exam-intro cut-frame");
    var head = el("div", "exam-intro__head");
    head.appendChild(el("p", "cr-eyebrow", x.type + " · " + x.subjectCode));
    var h = el("h1", "exam-intro__title", x.title);
    h.tabIndex = -1;
    head.appendChild(h);
    var badges = el("div", "cr-exam__badges");
    badges.appendChild(CUI.statusBadge(x.status));
    if (x.demo) badges.appendChild(el("span", "badge badge--mock", "Demo examination"));
    head.appendChild(badges);
    card.appendChild(head);

    var kv = el("dl", "kv cut-frame");
    [["Subject", x.subject], ["Instructor", x.instructor], ["Duration", CUI.duration(x.durationMinutes)],
     ["Questions", x.questionCount + " · " + x.totalPoints + " points"], ["Deadline", ui.formatDate(x.deadline)],
     ["Attempts", x.attemptsUsed + " of " + x.attemptsAllowed + " used"],
     ["Allowed tools", x.tools.length ? x.tools.map(function (t) { return C.TOOLS[t]; }).join(", ") : "None"],
     ["Identity check", x.verificationRequired ? "Gmail code before starting" : "Not required"]].forEach(function (r) {
      kv.appendChild(el("dt", null, r[0])); kv.appendChild(el("dd", null, r[1]));
    });
    card.appendChild(kv);

    card.appendChild(el("h2", "section-title exam-intro__sub", "Instructions"));
    var ol = el("ol", "cr-list");
    x.instructions.forEach(function (s) { ol.appendChild(el("li", null, s)); });
    card.appendChild(ol);

    var rules = el("div", "notice cut-frame exam-intro__rules");
    rules.innerHTML = "<p><strong>Before you start:</strong> the timer starts as soon as the examination opens and keeps running if you leave or lose connection. " +
      "Answers save automatically. When time runs out, your saved answers are submitted.</p>";
    card.appendChild(rules);

    // Secure mode: what is enforced, and whether this device can do it.
    var problems = L ? L.preflight() : ["Secure examination mode could not be loaded. Reload the page."];
    var secure = el("div", "notice cut-frame exam-secure-rules");
    var sp = el("p");
    sp.appendChild(el("strong", null, "Secure examination mode. "));
    sp.appendChild(document.createTextNode("The examination opens in full screen and stays locked to it:"));
    secure.appendChild(sp);
    var sl = el("ul");
    ["Stay in full screen. Leaving it, switching tabs or apps (Alt+Tab), splitting the screen or moving the mouse off the examination locks the questions until you return.",
     "Copy, cut, paste, right-click and printing are turned off.",
     "Screenshots are not allowed. Screenshot keys lock the examination.",
     "Use one display only.",
     "Each of these counts as a security warning. Your instructor sees the count, and the timer keeps running while the examination is locked."]
      .forEach(function (s) { sl.appendChild(el("li", null, s)); });
    secure.appendChild(sl);
    problems.forEach(function (p) { secure.appendChild(el("p", "exam-secure-rules__block", p)); });
    card.appendChild(secure);

    var actions = el("div", "form-actions");
    actions.appendChild(link("Back to Examinations", routes.exams));
    if (x.canStart && problems.length) {
      var recheck = el("button", "btn btn--primary", "Check again");
      recheck.type = "button";
      recheck.addEventListener("click", function () { renderIntro(x); });
      actions.appendChild(recheck);
    } else if (x.canStart) {
      var start = el("button", "btn btn--primary", x.status === "in-progress" ? "Resume in full screen" : x.verificationRequired ? "Verify and start in full screen" : "Start in full screen");
      start.type = "button";
      start.addEventListener("click", function () { begin(start); });
      actions.appendChild(start);
    } else {
      var why = el("p", "exam-intro__block");
      why.textContent = x.status === "released" ? "Results for this examination have been released."
        : x.status === "submitted" ? "You have already submitted this examination."
        : (x.startBlock && x.startBlock.message) || "This examination cannot be started.";
      card.appendChild(why);
      if (x.status === "released") actions.appendChild(link("View result", routes.results + "#" + encodeURIComponent(x.id), true));
    }
    card.appendChild(actions);
    gateBox.appendChild(card);
    h.focus();
  }

  function renderDone(r) {
    stopTimers();
    stopSecureMode();
    gate.hidden = false;
    examRoot.hidden = true;
    gateBox.innerHTML = "";
    var timeout = r.reason === "timeout";
    ui.renderState(gateBox, {
      tone: "success",
      title: timeout ? "Time is up — examination submitted" : "Examination submitted",
      text: (timeout ? "Your saved answers were submitted automatically" : "Your answers were submitted") +
        " on " + ui.formatDate(r.submittedAt) + ". Results appear in My Results after your instructor releases them.",
    });
    var nr = (r.notReceived || []).filter(function (qid) { return attempt && attempt.questions.some(function (q) { return q.id === qid; }); });
    if (nr.length && attempt) {
      var nums = nr.map(function (qid) { return "Q" + (attempt.questions.findIndex(function (q) { return q.id === qid; }) + 1); });
      var box = el("div", "notice cut-frame exam-unsent");
      var p = el("p");
      p.appendChild(el("strong", null, "Not received by the server: " + nums.join(", ") + ". "));
      p.appendChild(document.createTextNode("These latest answers were made on this device but did not reach the server before the attempt closed. They are kept on this device. Tell your instructor; they can review them if your institution allows it."));
      box.appendChild(p);
      var copy = el("button", "btn btn--ghost btn--sm", "Copy these answers");
      copy.type = "button";
      copy.addEventListener("click", function () {
        var lines = nr.map(function (qid, i) { var q = attempt.questions.filter(function (x) { return x.id === qid; })[0]; return nums[i] + ": " + summarize(q, answers[qid]); });
        var text = attempt.title + " — answers not received by the server\n" + lines.join("\n");
        (navigator.clipboard && window.isSecureContext ? navigator.clipboard.writeText(text) : Promise.reject())
          .then(function () { copy.textContent = "Copied"; }, function () { copy.textContent = "Copy not available — note them down"; });
      });
      box.appendChild(copy);
      gateBox.appendChild(box);
    }
    var row = el("div", "form-actions");
    row.appendChild(link("Go to Examinations", routes.exams + "#submitted", true));
    if (exam) row.appendChild(link("Back to class", CUI.classUrl(exam.classId, "classwork")));
    gateBox.appendChild(row);
    gate.focus();
    document.title = "Submitted · ICCT Engineering Online Examination";
    if (tab) tab.release();
  }

  /* ---- start / resume ------------------------------------------------------
     A start uses one idempotency key per exam visit (kept in sessionStorage),
     so a retried or duplicated start returns the same attempt.              */

  function startKey() {
    var k = "icct-exam.startkey." + examId;
    try {
      var v = sessionStorage.getItem(k);
      if (!v) { v = C.idempotencyKey("start"); sessionStorage.setItem(k, v); }
      return v;
    } catch (e) { return C.idempotencyKey("start"); }
  }
  function clearStartKey() { try { sessionStorage.removeItem("icct-exam.startkey." + examId); } catch (e) { /* ignore */ } }

  /* startAttempt, retried with back-off on unknown outcomes (same key). */
  function startWithRetry(onWait) {
    var key = startKey(), tries = 0;
    function go() {
      return C.startAttempt(token, examId, { idempotencyKey: key }).catch(function (err) {
        if (!C.isRetryable(err) || tries >= 4) throw err;
        tries++;
        if (onWait) onWait(tries);
        return wait(backoff(tries)).then(go);
      });
    }
    return go();
  }

  /* Code-protected examination: ask for the code the teacher shared, unlock
     it on the server (wrong guesses are limited there), then start. */
  function askExamCode() {
    var live = ExamApp.portalAcademicApi && ExamApp.portalAcademicApi.student;
    if (!live || typeof live.unlockExam !== "function") {
      return Promise.reject(new ExamApp.ApiError("EXAM_CODE_REQUIRED", "This examination needs a code from your teacher."));
    }
    var old = document.getElementById("exam-code-form");
    if (old) old.remove();
    return new Promise(function (resolve, reject) {
      var form = document.createElement("form");
      form.id = "exam-code-form";
      form.className = "stack";
      form.noValidate = true;
      var lab = document.createElement("label");
      lab.className = "field__label";
      lab.htmlFor = "exam-code-input";
      lab.textContent = "Examination code";
      var input = document.createElement("input");
      input.id = "exam-code-input";
      input.className = "input";
      input.autocomplete = "off";
      input.spellcheck = false;
      input.maxLength = 12;
      input.placeholder = "XXXX-XXXX";
      var hint = document.createElement("p");
      hint.className = "field__hint";
      hint.textContent = "Your teacher shares this code. Your time does not start until the code is accepted.";
      var msg = document.createElement("p");
      msg.className = "field__error";
      msg.setAttribute("role", "alert");
      var row = document.createElement("div");
      row.className = "t-row-actions";
      var ok = document.createElement("button");
      ok.type = "submit"; ok.className = "btn btn--primary btn--sm"; ok.textContent = "Unlock and start";
      var cancel = document.createElement("button");
      cancel.type = "button"; cancel.className = "btn btn--ghost btn--sm"; cancel.textContent = "Cancel";
      row.appendChild(ok); row.appendChild(cancel);
      [lab, input, hint, msg, row].forEach(function (n) { form.appendChild(n); });
      gateAlert.parentNode.insertBefore(form, gateAlert.nextSibling);
      input.focus();
      cancel.addEventListener("click", function () {
        form.remove();
        reject(new ExamApp.ApiError("EXAM_CODE_CANCELLED", "The examination has not started."));
      });
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        msg.textContent = "";
        if (!input.value.replace(/[^A-Za-z0-9]/g, "")) { msg.textContent = "Enter the code."; input.focus(); return; }
        ui.setBusy(ok, true, "Checking code");
        live.unlockExam(examId, input.value).then(function () {
          form.remove();
          resolve();
        }, function (err) {
          ui.setBusy(ok, false);
          msg.textContent = ui.errorMessage(err);
          input.select();
          if (err && err.code === "EXAM_CODE_INVALID") reportDenied("code-invalid");
        });
      });
    });
  }

  function begin(btn) {
    ui.hideAlert(gateAlert);
    if (!L) {
      ui.showAlert(gateAlert, { title: "Unable to start", message: "Secure examination mode could not be loaded. Reload the page." });
      return;
    }
    var problems = L.preflight();
    if (problems.length) {
      ui.showAlert(gateAlert, { title: "This device can't start the examination", message: problems.join(" ") });
      return;
    }
    // Full screen must be requested inside this click (browser rule), before anything else.
    var fullscreen = L.enterFullscreen();
    ui.setBusy(btn, true, "Preparing examination");
    var waitMsg = function (n) { ui.setBusy(btn, false); ui.setBusy(btn, true, "Reconnecting (" + n + ")…"); };
    fullscreen.then(function () { return startWithRetry(waitMsg); }).catch(function (err) {
      if (!err || err.code !== "EXAM_CODE_REQUIRED") throw err;
      ui.setBusy(btn, false);
      clearStartKey();                       // the refused start saved nothing; use a fresh key after unlocking
      return askExamCode().then(function () {
        ui.setBusy(btn, true, "Preparing examination");
        return startWithRetry(waitMsg);
      });
    }).catch(function (err) {
      if (!err || err.code !== "STEP_UP_REQUIRED") throw err;
      ui.setBusy(btn, false);
      return ExamApp.stepUp.confirm(session, {
        title: "Confirm it's you",
        text: "This examination needs a fresh identity check. We'll send a one-time code to your registered Gmail",
      }).then(function () {
        ui.setBusy(btn, true, "Preparing examination");
        return startWithRetry(waitMsg);
      });
    }).then(enter).catch(function (err) {
      if (btn.isConnected) ui.setBusy(btn, false);
      if (!lockdown) L.exitFullscreen();         // not started: give the screen back
      if (err && (err.code === "FULLSCREEN_REFUSED" || err.code === "FULLSCREEN_UNAVAILABLE")) {
        ui.showAlert(gateAlert, { title: "Full screen is required", message: err.message + " The examination has not started." });
        return;
      }
      if (err && err.code === "EXAM_CODE_CANCELLED") {
        ui.showAlert(gateAlert, { tone: "info", title: "Not started", message: "The examination has not started. Start again when you have the code." });
        return;
      }
      if (err && err.code === "STEP_UP_CANCELLED") {
        ui.showAlert(gateAlert, { tone: "info", title: "Not started", message: "The identity check was cancelled. The examination has not started." });
        return;
      }
      if (err && err.code === "ADMISSIONS_PAUSED") {
        ui.showAlert(gateAlert, { tone: "warning", title: "Starts are paused", message: err.message });
        return;
      }
      ui.showAlert(gateAlert, { title: "Unable to start", message: ui.errorMessage(err) + (C.isRetryable(err) ? " Your time has not started unless the examination opens. Try again." : "") });
    });
  }

  function enter(att) {
    attempt = att;
    clearStartKey();
    if (att.status !== "in-progress") { renderDone({ submittedAt: att.submittedAt, reason: att.reason, notReceived: [] }); return; }
    skew = Date.parse(att.serverNow) - Date.now();
    mathExam = !!(ExamApp.mathSubject && ExamApp.mathSubject.is(att.subjectCode, att.subject));
    answers = att.answers || {};
    flags = att.flags || {};
    versions = att.versions || {};

    ExamApp.answerStore.get(att.id).then(function (rec) {
      restoreOutbox(rec);
      document.querySelector('[data-x="title"]').textContent = att.title;
      document.querySelector('[data-x="subject"]').textContent = att.subjectCode + " · " + att.subject + (att.demo ? " · Demo" : "");
      document.title = att.title + " · Examination";
      setupTools(att);
      buildGrid();
      gate.hidden = true;
      examRoot.hidden = false;
      startSecureMode(att);
      var firstOpen = att.questions.findIndex(function (q) { return !answered(q); });
      show(firstOpen === -1 ? 0 : firstOpen, !(lockdown && lockdown.shielded()));
      tick();
      tickTimer = setInterval(tick, 500);
      heartbeatTimer = setInterval(heartbeat, 45000);
      tab = ExamApp.singleTab.claim(att.id, { onLost: goPassive });
      setSave(nPending() ? "pending" : "saved");
      if (nPending()) {
        // Back after a sign-in (E7), a reload or a crash: the outbox is sent now.
        var n = Object.keys(pending).length;
        if (n) showBanner("Welcome back. " + n + " answer change" + (n === 1 ? "" : "s") + " kept on this device " + (n === 1 ? "is" : "are") + " being sent now.");
        scheduleSave(200);
      }
      if (ExamApp.telemetry) ExamApp.telemetry.event("attempt-open", { count: att.questions.length, kind: ExamApp.answerStore.kind() });
    });
  }

  /* ---- secure mode ------------------------------------------------------------
     Full screen, no copy/paste/print, the questions hidden whenever the
     student leaves (see js/classroom/exam-lockdown.js). Each warning is sent
     to the server log so the instructor sees it; a failed report never
     interrupts the examination (the count is also kept on this device). */

  var warnEl = document.querySelector("[data-warnings]");

  function startSecureMode(att) {
    if (!L) return;
    var who = session ? [session.fullName || session.name, session.studentId].filter(Boolean).join(" · ") : "";
    examRoot.classList.add("is-secure");
    lockdown = L.start({
      root: examRoot,
      attemptId: att.id,
      watermark: who,
      isActive: function () { return !closed && !leaving && !ended; },
      onChange: function (n) {
        if (!warnEl) return;
        warnEl.hidden = !n;
        warnEl.textContent = n + (n === 1 ? " security warning" : " security warnings");
      },
      onReturn: function () {
        var h = qBox.querySelector(".exam-q__num");
        if (h) h.focus();
      },
      report: function (kind, count) {
        if (typeof C.reportIntegrity !== "function") return;
        C.reportIntegrity(token, att.id, { kind: kind, count: count, idempotencyKey: C.idempotencyKey("sec") })
          .catch(function () { /* kept on this device; the exam goes on */ });
      },
      // Blocked copy / paste / right-click / shortcut: recorded for the
      // instructor, grouped by exam-lockdown.js (no lock, no warning count).
      reportBlocked: function (kind, repeat, detail) {
        reportEvent(att.id, { kind: kind, repeat: repeat, detail: detail });
      },
    });
  }

  /* One recorded event for this attempt (violation report). The server sets
     the time and the student's identity; a failed report never interrupts
     the examination. */
  function reportEvent(attemptId, payload) {
    if (typeof C.reportIntegrity !== "function" || !attemptId) return;
    C.reportIntegrity(token, attemptId, Object.assign({ count: lockdown ? lockdown.count() : 0, idempotencyKey: C.idempotencyKey("evt") }, payload))
      .catch(function () { /* the exam goes on */ });
  }

  /* A refused start. The server checks the refusal again and records only a
     real one (never shown to the student as an accusation). */
  function reportDenied(reason) {
    var live = ExamApp.portalAcademicApi && ExamApp.portalAcademicApi.student;
    if (!live || typeof live.reportExamAccessDenied !== "function" || !examId) return;
    if (!session || !session.identitySession) return;
    live.reportExamAccessDenied(examId, reason).catch(function () { /* nothing to show */ });
  }

  function stopSecureMode() {
    if (lockdown) { lockdown.release(); lockdown = null; }
    examRoot.classList.remove("is-secure", "is-shielded");
  }

  /* ---- outbox (IndexedDB): unsent answers survive reloads and crashes ----- */

  function persist() {
    if (!attempt) return;
    ExamApp.answerStore.put({ attemptId: attempt.id, answers: answers, flags: flags, versions: versions,
      pending: pending, pendingFlags: pendingFlags, inflight: inflight, submitKey: submitKey, final: false });
  }

  /* Merge what this device still had unsent with the server's copy. Local
     unsent answers are re-queued against the version they were based on, so
     a newer save from another device shows up as a conflict, never a silent
     overwrite. */
  function restoreOutbox(rec) {
    if (!rec) return;
    submitKey = rec.submitKey || null;
    var base = rec.versions || {};
    var queue = {};
    Object.keys(rec.pending || {}).forEach(function (k) { queue[k] = true; });
    if (rec.inflight && rec.inflight.answers) Object.keys(rec.inflight.answers).forEach(function (k) { queue[k] = true; });
    Object.keys(queue).forEach(function (k) {
      var local = rec.answers ? rec.answers[k] : undefined;
      if (same(local, answers[k])) return;                       // server already has it
      if (local === undefined) delete answers[k]; else answers[k] = local;
      pending[k] = true;
      if (!rec.legacy && typeof base[k] === "number") baseOverride[k] = base[k];
    });
    Object.keys(rec.pendingFlags || {}).forEach(function (k) {
      pendingFlags[k] = !!rec.pendingFlags[k];
      if (rec.pendingFlags[k]) flags[k] = true; else delete flags[k];
    });
  }

  /* ---- saving ----------------------------------------------------------------
     An answer counts as saved ONLY after the server confirms it. Each batch
     has an idempotency key; on a timeout or network error the SAME batch is
     retried with the SAME key (outcome unknown), never re-applied twice.    */

  var SAVE_TEXT = {
    saved:        function () { return lastSavedAt ? "All answers saved · " + new Date(lastSavedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "All answers saved"; },
    pending:      function () { return "Changes not saved yet"; },
    saving:       function () { return "Saving…"; },
    reconnecting: function () { return "Reconnecting… answers kept on this device"; },
    offline:      function () { return "Offline — answers kept on this device"; },
    failed:       function () { return "Save failed — answers kept on this device"; },
    conflict:     function () { return "An answer needs your attention"; },
    passive:      function () { return "Open in another tab — not saving here"; },
    signedout:    function () { return "Signed out — answers kept on this device"; },
  };

  function setSave(state) {
    if (ended && !closed) state = "signedout";   // nothing is sent until the student signs in again
    saveBox.setAttribute("data-save-state", state);
    saveText.textContent = SAVE_TEXT[state]();
  }

  function nPending() { return Object.keys(pending).length + Object.keys(pendingFlags).length + (inflight ? 1 : 0); }
  function same(a, b) { return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function backoff(n) {
    var base = Math.min(cfg.retryMaxMs, cfg.retryBaseMs * Math.pow(2, Math.max(0, n - 1)));
    return Math.round(base / 2 + Math.random() * base / 2);       // jitter
  }

  function scheduleSave(ms) {
    if (closed || passive || ended) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, ms == null ? cfg.autosaveDelayMs : ms);
  }

  function buildBatch() {
    var batch = {};
    Object.keys(pending).forEach(function (k) {
      if (conflicts[k]) return;                                   // waiting for the student's choice
      var b = typeof baseOverride[k] === "number" ? baseOverride[k] : (versions[k] || 0);
      batch[k] = { value: answers[k] === undefined ? null : answers[k], baseVersion: b };
    });
    return batch;
  }

  function save() {
    if (closed || passive || ended) return Promise.resolve();
    if (inflight) return inflightPromise || Promise.resolve();
    var batch = buildBatch();
    var fl = pendingFlags;
    if (!Object.keys(batch).length && !Object.keys(fl).length) {
      if (!Object.keys(conflicts).length) setSave("saved");
      return Promise.resolve();
    }
    Object.keys(batch).forEach(function (k) { delete pending[k]; delete baseOverride[k]; });
    pendingFlags = {};
    inflight = { key: C.idempotencyKey("save"), answers: batch, flags: fl, tries: 0 };
    persist();
    return sendInflight();
  }

  function sendInflight() {
    if (!inflight || closed) return Promise.resolve();
    setSave(inflight.tries ? (navigator.onLine === false ? "offline" : "reconnecting") : "saving");
    var started = Date.now();
    inflightPromise = C.saveAnswers(token, attempt.id, { idempotencyKey: inflight.key, answers: inflight.answers, flags: inflight.flags })
      .then(function (r) {
        var sent = inflight;
        inflight = null; inflightPromise = null;
        retryDelay = 0;
        lastSavedAt = Date.parse(r.savedAt);
        skew = Date.parse(r.serverNow) - Date.now();
        applyEndsAt(r.endsAt);
        Object.keys(r.versions || {}).forEach(function (k) { versions[k] = r.versions[k]; });
        (r.conflicts || []).forEach(function (c) {
          // Same value already on the server (e.g. an earlier lost reply): not a conflict.
          if (same(c.serverValue, sent.answers[c.questionId] && sent.answers[c.questionId].value)) { versions[c.questionId] = c.serverVersion; return; }
          versions[c.questionId] = c.serverVersion;
          conflicts[c.questionId] = c;
          if (!pending[c.questionId]) pending[c.questionId] = true;     // keep the local value until the student chooses
        });
        offlineEl.hidden = true;
        persist();
        if (ExamApp.telemetry) ExamApp.telemetry.event("save-ok", { ms: Date.now() - started, count: Object.keys(sent.answers).length, outcome: r.replayed ? "replayed" : "applied" });
        if (Object.keys(conflicts).length) { setSave("conflict"); resolveConflicts(); }
        else if (nPending()) { setSave("pending"); scheduleSave(150); }
        else setSave("saved");
      })
      .catch(function (err) {
        inflightPromise = null;
        if (err && err.code === "ATTEMPT_CLOSED") { closeOut(err); return; }
        if (ExamApp.auth.isAuthError(err)) {
          // The batch was not applied: put it back in the outbox and stop sending.
          Object.keys(inflight.answers).forEach(function (k) { pending[k] = true; });
          Object.keys(inflight.flags).forEach(function (k) { if (!(k in pendingFlags)) pendingFlags[k] = inflight.flags[k]; });
          inflight = null;
          sessionEnded(err);
          return;
        }
        if (C.isRetryable(err)) {
          // Outcome unknown: retry the SAME batch with the SAME key.
          inflight.tries++;
          var off = err.code === "NETWORK" || navigator.onLine === false;
          setSave(off ? "offline" : "reconnecting");
          showBanner(off
            ? "Connection lost. Keep working — your answers are kept on this device and will be sent when the connection returns."
            : "The server is slow to respond. Retrying — your answers are kept on this device.");
          if (ExamApp.telemetry) ExamApp.telemetry.event("save-retry", { code: err.code, count: inflight.tries });
          retryDelay = backoff(inflight.tries);
          clearTimeout(retryTimer);
          retryTimer = setTimeout(sendInflight, retryDelay);
          return;
        }
        // Rejected (bad request etc.): keep the answers locally, re-queue with a fresh key later.
        Object.keys(inflight.answers).forEach(function (k) { pending[k] = true; });
        Object.keys(inflight.flags).forEach(function (k) { if (!(k in pendingFlags)) pendingFlags[k] = inflight.flags[k]; });
        inflight = null;
        persist();
        setSave("failed");
        showBanner("Couldn't save (" + ui.errorMessage(err) + "). Your answers are kept on this device; retrying automatically.");
        if (ExamApp.telemetry) ExamApp.telemetry.event("save-failed", { code: err && err.code });
        clearTimeout(retryTimer);
        retryTimer = setTimeout(save, cfg.retryMaxMs);
      });
    return inflightPromise;
  }

  /* Wait until everything is acknowledged (or a conflict / closure stops it). */
  function flush(deadlineMs) {
    var end = Date.now() + (deadlineMs || 20000);
    function step() {
      if (closed || passive || ended) return Promise.resolve(false);
      if (Object.keys(conflicts).length) return Promise.resolve(false);
      if (!nPending()) return Promise.resolve(true);
      if (Date.now() > end) return Promise.resolve(false);
      clearTimeout(saveTimer);
      return Promise.resolve(inflight ? inflightPromise : save()).then(function () { return wait(inflight ? 600 : 50); }).then(step);
    }
    return step();
  }

  function showBanner(msg) { offlineEl.hidden = false; offlineEl.textContent = msg; }

  /* ---- session ended mid-exam (E7) -----------------------------------------
     The server refused the session (expired / signed out elsewhere, or the
     account was restricted). Nothing more is sent with it. The student can
     keep answering: every change stays in the on-device outbox. "Sign in
     again" stores the outbox, remembers this page as the return-to, ends the
     session and opens sign-in; after sign-in the student comes back here,
     presses Resume, and the outbox is sent against the server's versions
     (conflicts are shown, never silently overwritten). The timer is the
     server's and keeps running throughout.                                   */

  function sessionEnded(err) {
    var reason = ExamApp.guard ? ExamApp.guard.reasonFor(err) : "expired";
    if (!ended && ExamApp.securityLog) ExamApp.securityLog.record("session.invalid", { env: "student", reason: reason || "expired", code: err && err.code });
    ended = true;
    clearTimeout(saveTimer); clearTimeout(retryTimer); clearInterval(heartbeatTimer);
    persist();
    if (!closed) setSave("signedout");
    offlineEl.hidden = false;
    offlineEl.innerHTML = "";
    if (reason === "restricted") {
      offlineEl.appendChild(document.createTextNode("Your account is currently restricted, so answers can't be sent. They are kept on this device. Please contact the appropriate administrator."));
      announce("Your account is restricted. Your answers are kept on this device.");
      return;
    }
    offlineEl.appendChild(document.createTextNode(closed
      ? "Time is up, and your session has ended, so the final submission couldn't be confirmed from this page. The server closes the attempt with the answers it received. Sign in again to check. "
      : "Your session has ended. Your answers are kept on this device and you can keep working. Sign in again to send them — you'll come back to this examination. The timer keeps running. "));
    var btn = el("button", "btn btn--primary btn--sm exam-offline__action", "Sign in again");
    btn.type = "button";
    btn.addEventListener("click", function () { reauthenticate(btn); });
    offlineEl.appendChild(btn);
    announce("Your session has ended. Your answers are kept on this device. Sign in again to continue.");
  }

  function reauthenticate(btn) {
    ui.setBusy(btn, true, "Keeping your answers");
    var rec = attempt ? { attemptId: attempt.id, answers: answers, flags: flags, versions: versions, pending: pending,
      pendingFlags: pendingFlags, inflight: inflight, submitKey: submitKey, final: false } : null;
    Promise.resolve(rec ? ExamApp.answerStore.put(rec) : null).catch(function () { /* the in-memory/localStorage copy remains */ }).then(function () {
      leaving = true;
      stopSecureMode();
      if (tab) tab.release();
      if (ExamApp.guard) ExamApp.guard.rememberReturn("student");
      ExamApp.auth.signOut();
    });
  }

  var offlineSince = 0;
  window.addEventListener("online", function () {
    // Back after more than a minute offline: recorded as a session
    // interruption (labelled "may be technical" for the instructor).
    if (offlineSince && attempt && !closed && Date.now() - offlineSince > 60000) {
      reportEvent(attempt.id, { kind: "session-interrupted", detail: "Offline " + Math.round((Date.now() - offlineSince) / 1000) + " s" });
    }
    offlineSince = 0;
    if (closed || passive) return;
    if (inflight) { clearTimeout(retryTimer); sendInflight(); } else save();
  });
  window.addEventListener("offline", function () {
    if (closed || passive || !attempt) return;
    if (!offlineSince) offlineSince = Date.now();
    setSave("offline");
    showBanner("Your device is offline. Answers are kept on this device until the connection returns.");
  });
  window.addEventListener("beforeunload", function (e) {
    if (closed || passive || leaving || !attempt) return;
    // In secure mode, closing or reloading always asks first (it also counts as a warning).
    if (nPending() || (lockdown && lockdown.active())) { e.preventDefault(); e.returnValue = ""; }
  });

  function setAnswer(q, v) {
    if (closed || passive) return;
    var empty = isEmpty(q, v);
    if (empty) delete answers[q.id]; else answers[q.id] = v;
    pending[q.id] = true;
    persist();
    updateGrid();
    setSave("pending");
    scheduleSave();
  }

  function toggleFlag() {
    if (closed || passive) return;
    var q = attempt.questions[idx];
    var on = !flags[q.id];
    if (on) flags[q.id] = true; else delete flags[q.id];
    pendingFlags[q.id] = on;
    flagBtn.setAttribute("aria-pressed", String(on));
    flagBtn.textContent = on ? "Marked for review" : "Mark for review";
    persist();
    updateGrid();
    setSave("pending");
    scheduleSave();
  }

  /* ---- conflicts: never silently overwrite a newer answer -------------------- */

  function summarize(q, v) {
    if (v === undefined || v === null || v === "") return "(no answer)";
    if (q.type === "mcq" || q.type === "image") { var o = (q.options || []).filter(function (x) { return x.id === v; })[0]; return o ? o.label : String(v); }
    if (q.type === "tf") return v ? "True" : "False";
    if (q.type === "enumeration") return v.filter(Boolean).join("; ") || "(no answer)";
    if (q.type === "problem") return "Final answer: " + (v.final || "—") + (v.work ? " · work: " + v.work.slice(0, 80) + (v.work.length > 80 ? "…" : "") : "");
    var s = String(v); return s.length > 160 ? s.slice(0, 160) + "…" : s;
  }

  var resolving = false;
  function resolveConflicts() {
    if (resolving) return;
    var ids = Object.keys(conflicts);
    if (!ids.length) return;
    resolving = true;
    var qid = ids[0], c = conflicts[qid];
    var qi = attempt.questions.findIndex(function (q) { return q.id === qid; });
    var q = attempt.questions[qi];
    var d = CUI.makeDialog("exam-conflict-" + Date.now(), "exam-conflict-title");
    d.innerHTML =
      '<div class="cr-dialog__body">' +
        '<div class="cr-dialog__head"><p class="cr-dialog__eyebrow">Question ' + (qi + 1) + '</p>' +
        '<h2 class="cr-dialog__title" id="exam-conflict-title">This answer was changed somewhere else</h2></div>' +
        '<p class="text-muted cr-dialog__lead">A different answer was saved from another tab or device' + (c.serverSavedAt ? " at " + new Date(c.serverSavedAt).toLocaleTimeString() : "") + '. Choose which one to keep.</p>' +
        '<dl class="kv cut-frame"><dt>Saved answer</dt><dd data-server></dd><dt>This device</dt><dd data-local></dd></dl>' +
        '<div class="form-actions cr-dialog__actions">' +
          '<button class="btn btn--ghost" type="button" data-use-server>Use the saved answer</button>' +
          '<button class="btn btn--primary" type="button" data-keep-local>Keep this device’s answer</button>' +
        "</div></div>";
    d.querySelector("[data-server]").textContent = summarize(q, c.serverValue);
    d.querySelector("[data-local]").textContent = summarize(q, answers[qid]);
    d.addEventListener("cancel", function (e) { e.preventDefault(); });   // a choice is required
    function done(keepLocal) {
      delete conflicts[qid];
      versions[qid] = c.serverVersion;
      if (keepLocal) { pending[qid] = true; }
      else {
        if (c.serverValue === null || c.serverValue === undefined) delete answers[qid]; else answers[qid] = c.serverValue;
        delete pending[qid];
      }
      if (ExamApp.telemetry) ExamApp.telemetry.event("conflict-resolved", { outcome: keepLocal ? "local" : "server" });
      d.close(); d.remove();
      resolving = false;
      persist();
      if (qi === idx) show(idx, false);
      updateGrid();
      if (Object.keys(conflicts).length) resolveConflicts();
      else { setSave(nPending() ? "pending" : "saved"); scheduleSave(100); }
    }
    d.querySelector("[data-use-server]").addEventListener("click", function () { done(false); });
    d.querySelector("[data-keep-local]").addEventListener("click", function () { done(true); });
    if (ExamApp.telemetry) ExamApp.telemetry.event("conflict", {});
    CUI.openDialog(d, document.activeElement);
    d.querySelector("[data-keep-local]").focus();
  }

  /* ---- single active tab ------------------------------------------------------ */

  function goPassive() {
    if (closed) return;
    passive = true;
    clearTimeout(saveTimer); clearTimeout(retryTimer);
    if (inflight && !inflightPromise) sendInflight();               // finish what was already sent
    examRoot.classList.add("is-locked", "is-passive");
    examRoot.querySelectorAll(".exam-q input, .exam-q textarea, .exam-q button, [data-flag], [data-submit]").forEach(function (n) { n.disabled = true; });
    setSave("passive");
    offlineEl.hidden = false;
    offlineEl.innerHTML = "";
    offlineEl.appendChild(document.createTextNode("This examination is now open in another tab. Answers are being saved from that tab. "));
    var b = el("button", "link-btn", "Continue in this tab");
    b.type = "button";
    b.addEventListener("click", takeOver);
    offlineEl.appendChild(b);
    if (ExamApp.telemetry) ExamApp.telemetry.event("tab-passive", {});
    if (attempt) reportEvent(attempt.id, { kind: "session-interrupted", detail: "Opened in another tab" });
  }

  function takeOver() {
    tab.takeOver();
    offlineEl.hidden = true;
    // Reload from the server + this browser's outbox so no answer is lost.
    C.getAttempt(token, attempt.id).then(function (att) {
      if (att.status !== "in-progress") { closeOut({ details: { submittedAt: att.submittedAt, reason: att.reason } }); return; }
      answers = att.answers || {}; flags = att.flags || {}; versions = att.versions || {};
      pending = {}; pendingFlags = {}; baseOverride = {}; conflicts = {}; inflight = null;
      attempt.endsAt = att.endsAt;
      return ExamApp.answerStore.get(att.id).then(function (rec) {
        restoreOutbox(rec);
        passive = false;
        examRoot.classList.remove("is-locked", "is-passive");
        examRoot.querySelectorAll(".exam-q input, .exam-q textarea, .exam-q button, [data-flag], [data-submit]").forEach(function (n) { n.disabled = false; });
        show(idx, true);
        setSave(nPending() ? "pending" : "saved");
        if (nPending()) scheduleSave(100);
      });
    }).catch(function (err) { showBanner("Couldn't take over (" + ui.errorMessage(err) + "). Reload the page to continue."); });
  }

  /* ---- server heartbeat: extensions, closure by another device ------------ */

  function applyEndsAt(iso) {
    if (!iso || !attempt) return;
    var n = Date.parse(iso), o = Date.parse(attempt.endsAt);
    if (n === o) return;
    attempt.endsAt = iso;
    if (n > o) {
      var mins = Math.round((n - o) / 60000);
      announce("Your time was extended" + (mins ? " by " + mins + " minute" + (mins === 1 ? "" : "s") : "") + ".");
      showBanner("Your examination time was extended" + (mins ? " by " + mins + " minute" + (mins === 1 ? "" : "s") : "") + " by the examination office.");
      warned = {};
    }
  }

  function heartbeat() {
    if (closed || passive || ended || document.visibilityState === "hidden") return;
    C.getAttemptStatus(token, attempt.id).then(function (s) {
      skew = Date.parse(s.serverNow) - Date.now();
      if (s.status !== "in-progress") { closeOut({ details: s }); return; }
      applyEndsAt(s.endsAt);
    }).catch(function (err) {
      if (ExamApp.auth.isAuthError(err)) sessionEnded(err);
      /* other failures: the save path reports connection problems */
    });
  }

  /* ---- timer ------------------------------------------------------------------- */

  function tick() {
    var left = Date.parse(attempt.endsAt) - serverNow();
    clock.textContent = fmtClock(left);
    timerBox.classList.toggle("is-warning", left <= cfg.warnAtSeconds[0] * 1000);
    timerBox.classList.toggle("is-critical", left <= cfg.warnAtSeconds[1] * 1000);
    cfg.warnAtSeconds.forEach(function (s) {
      if (left <= s * 1000 && left > 0 && !warned[s]) {
        warned[s] = true;
        announce(s >= 60 ? Math.round(s / 60) + (s === 60 ? " minute" : " minutes") + " left." : s + " seconds left.");
      }
    });
    if (left <= 0) timeUp();
  }

  function stopTimers() {
    clearInterval(tickTimer); clearTimeout(saveTimer); clearTimeout(retryTimer); clearInterval(heartbeatTimer);
  }

  function lock() {
    closed = true;
    examRoot.classList.add("is-locked");
    examRoot.querySelectorAll(".exam-q input, .exam-q textarea, .exam-q button, [data-flag], [data-submit]").forEach(function (n) { n.disabled = true; });
  }

  /* Time is up (server clock). The server closes the attempt with what it
     has; the page sends its last unsent answers within the grace window and
     then reports exactly which ones (if any) did not arrive. It never
     declares the attempt submitted on its own. */
  function timeUp() {
    if (closed) return;
    lock();
    clock.textContent = "0:00";
    announce("Time is up. Submitting your answers.");
    setSave("saving");
    saveText.textContent = "Time is up — submitting…";
    finalSubmit("timeout");
  }

  function unsentIds() {
    var ids = {};
    Object.keys(pending).forEach(function (k) { ids[k] = true; });
    if (inflight) Object.keys(inflight.answers).forEach(function (k) { ids[k] = true; });
    return Object.keys(ids);
  }

  function closeOut(err) {
    lock();
    var d = err.details || {};
    var nr = unsentIds();
    if (nr.length) keepFinal(); else ExamApp.answerStore.remove(attempt.id);
    renderDone({ submittedAt: d.submittedAt || new Date().toISOString(), reason: d.reason || "timeout", notReceived: nr });
  }

  function keepFinal() {
    ExamApp.answerStore.put({ attemptId: attempt.id, answers: answers, flags: flags, versions: versions, pending: pending,
      pendingFlags: pendingFlags, inflight: inflight, submitKey: submitKey, final: true });
  }

  /* ---- submit -------------------------------------------------------------------
     One idempotency key per submission (persisted, so a reload reuses it).
     After a timeout or network error the page CHECKS the attempt status
     before retrying, and never assumes the server did not process it.      */

  function finalSubmit(reason, dialogBtn, dialogAlert) {
    if (submitting) return;
    submitting = true;
    clearTimeout(saveTimer); clearTimeout(retryTimer);
    if (dialogBtn) ui.setBusy(dialogBtn, true, reason === "manual" ? "Saving last answers" : "Submitting");

    var ready = reason === "manual" ? flush(15000) : Promise.resolve(true);
    ready.then(function (flushed) {
      if (reason === "manual" && Object.keys(conflicts).length) {
        submitting = false;
        if (dialogBtn) ui.setBusy(dialogBtn, false);
        if (submitDialog && submitDialog.open) submitDialog.close();
        resolveConflicts();
        return;
      }
      if (dialogBtn) { ui.setBusy(dialogBtn, false); ui.setBusy(dialogBtn, true, "Submitting"); }
      if (!submitKey) { submitKey = C.idempotencyKey("submit"); persist(); }
      var payload = { idempotencyKey: submitKey, answers: buildBatch(), flags: flags, reason: reason };
      if (inflight) Object.keys(inflight.answers).forEach(function (k) { if (!payload.answers[k]) payload.answers[k] = inflight.answers[k]; });
      if (!flushed && reason === "manual" && navigator.onLine === false) throw { code: "NETWORK", message: "You are offline." };
      var onRetry = reason === "timeout" ? function () {
        showBanner("Time is up. We couldn't confirm the final submission with the server yet — retrying. The server closes the attempt with the answers it already received; nothing is lost from this device.");
        saveText.textContent = "Time is up — confirming submission…";
      } : null;
      return submitWithStatusCheck(payload, reason, 0, dialogAlert, onRetry);
    }).then(function (r) {
      if (!r) return;
      closed = true;
      stopTimers();
      var nr = (r.notReceived || []).slice();
      if (nr.length) keepFinal(); else ExamApp.answerStore.remove(attempt.id);
      if (submitDialog && submitDialog.open) submitDialog.close();
      if (ExamApp.telemetry) ExamApp.telemetry.event("submit-ok", { reason: reason, count: nr.length });
      renderDone({ submittedAt: r.submittedAt, reason: r.reason, notReceived: nr });
    }).catch(function (err) {
      submitting = false;
      if (dialogBtn && dialogBtn.isConnected) ui.setBusy(dialogBtn, false);
      if (err && err.code === "ATTEMPT_CLOSED") { closeOut(err); return; }
      if (err && err.code === "ANSWER_CONFLICT") {
        (err.details.conflicts || []).forEach(function (c) { conflicts[c.questionId] = c; pending[c.questionId] = true; });
        if (submitDialog && submitDialog.open) submitDialog.close();
        setSave("conflict");
        resolveConflicts();
        return;
      }
      if (ExamApp.telemetry) ExamApp.telemetry.event("submit-unconfirmed", { reason: reason, code: err && err.code });
      if (ExamApp.auth.isAuthError(err)) {
        // Not submitted from here: say so plainly and offer sign-in (E7).
        if (submitDialog && submitDialog.open) submitDialog.close();
        if (reason === "timeout") saveText.textContent = "Not confirmed — sign in again to check";
        sessionEnded(err);
        return;
      }
      if (reason === "timeout") {
        // Do not claim it was submitted; the server closes it with what it has.
        offlineEl.hidden = false;
        offlineEl.innerHTML = "";
        offlineEl.appendChild(document.createTextNode("Time is up. We couldn't confirm the final submission with the server yet; the server closes the attempt with the answers it already received. "));
        var retry = el("button", "link-btn", "Check again");
        retry.type = "button";
        retry.addEventListener("click", function () { finalSubmit("timeout"); });
        offlineEl.appendChild(retry);
        saveText.textContent = "Not confirmed yet — answers kept on this device";
        return;
      }
      if (!closed) { tickTimer = tickTimer || setInterval(tick, 500); }
      if (dialogAlert) ui.showAlert(dialogAlert, { title: "Not confirmed yet", message: ui.errorMessage(err) + " Your answers are kept on this device. Press Submit again — it will not create a second submission." });
    });
  }

  function submitWithStatusCheck(payload, reason, tries, dialogAlert, onRetry) {
    return C.submitAttempt(token, attempt.id, payload).catch(function (err) {
      if (!C.isRetryable(err)) throw err;
      if (onRetry) onRetry(tries);
      if (dialogAlert) ui.showAlert(dialogAlert, { tone: "info", title: "Checking your submission…", message: "The server didn't answer yet. Checking whether your submission was received.", focus: false });
      // Outcome unknown: check the attempt status before retrying.
      return wait(backoff(tries + 1)).then(function () { return C.getAttemptStatus(token, attempt.id); }).then(function (s) {
        if (s.status === "submitted") {
          // Processed (by our request or by the server at the end time). Retry the
          // SAME key once more to learn notReceived; fall back to local knowledge.
          return C.submitAttempt(token, attempt.id, payload).catch(function () {
            return { submittedAt: s.submittedAt, reason: s.reason, notReceived: unsentIds() };
          });
        }
        if (tries >= 3) throw err;
        return submitWithStatusCheck(payload, reason, tries + 1, dialogAlert, onRetry);
      }, function (statusErr) {
        if (tries >= 3) throw statusErr;
        return submitWithStatusCheck(payload, reason, tries + 1, dialogAlert, onRetry);
      });
    });
  }

  var submitDialog = null;
  function openSubmit(trigger) {
    if (closed || passive) return;
    if (ended) {   // can't submit with an ended session: point to the sign-in button
      var again = offlineEl.querySelector(".exam-offline__action");
      if (again) again.focus();
      announce("Your session has ended. Sign in again before submitting. Your answers are kept on this device.");
      return;
    }
    if (!submitDialog) {
      submitDialog = CUI.makeDialog("exam-submit-dialog", "exam-submit-title");
      CUI.wireReturnFocus(submitDialog);
    }
    var d = submitDialog;
    var qs = attempt.questions;
    var unanswered = qs.filter(function (q) { return !answered(q); });
    var flagged = qs.filter(function (q) { return flags[q.id]; });
    d.innerHTML =
      '<div class="cr-dialog__body">' +
        '<div class="cr-dialog__head"><p class="cr-dialog__eyebrow">Final step</p><h2 class="cr-dialog__title" id="exam-submit-title">Submit your examination?</h2></div>' +
        '<div class="alert cut-frame" role="alert" tabindex="-1" hidden data-alert></div>' +
        '<ul class="exam-submit__stats"></ul>' +
        '<div data-lists></div>' +
        '<p class="text-muted cr-dialog__lead">Your last answers are saved first. You can’t change your answers after submitting.</p>' +
        '<div class="form-actions cr-dialog__actions">' +
          '<button class="btn btn--ghost" type="button" data-cancel>Keep working</button>' +
          '<button class="btn btn--primary" type="button" data-confirm>Submit examination</button>' +
        "</div>" +
      "</div>";
    var stats = d.querySelector(".exam-submit__stats");
    [["Answered", qs.length - unanswered.length + " of " + qs.length], ["Not answered", String(unanswered.length)], ["Marked for review", String(flagged.length)]]
      .forEach(function (s) { var li = el("li"); li.appendChild(el("span", "exam-submit__num", s[1])); li.appendChild(el("span", null, s[0])); stats.appendChild(li); });
    var lists = d.querySelector("[data-lists]");
    [["Not answered", unanswered], ["Marked for review", flagged]].forEach(function (g) {
      if (!g[1].length) return;
      var p = el("p", "exam-submit__list");
      p.appendChild(el("strong", null, g[0] + ": "));
      g[1].forEach(function (q) {
        var i = qs.indexOf(q);
        var b = el("button", "link-btn", "Q" + (i + 1));
        b.type = "button";
        b.setAttribute("aria-label", "Go to question " + (i + 1));
        b.addEventListener("click", function () { d.close(); show(i, true); });
        p.appendChild(b);
        p.appendChild(document.createTextNode(" "));
      });
      lists.appendChild(p);
    });
    d.querySelector("[data-cancel]").addEventListener("click", function () { d.close(); });
    var confirmBtn = d.querySelector("[data-confirm]");
    confirmBtn.addEventListener("click", function () { finalSubmit("manual", confirmBtn, d.querySelector("[data-alert]")); });
    CUI.openDialog(d, trigger);
    d.querySelector("[data-cancel]").focus();
  }

  submitBtn.addEventListener("click", function () { openSubmit(submitBtn); });

  /* ---- navigator ------------------------------------------------------------------ */

  function buildGrid() {
    grid.innerHTML = "";
    attempt.questions.forEach(function (q, i) {
      var li = el("li");
      var b = el("button", "exam-nav__q", String(i + 1));
      b.type = "button";
      b.addEventListener("click", function () { show(i, true); closeNav(); });
      li.appendChild(b);
      grid.appendChild(li);
    });
    updateGrid();
  }

  function updateGrid() {
    var qs = attempt.questions, done = 0, fl = 0;
    Array.prototype.forEach.call(grid.querySelectorAll(".exam-nav__q"), function (b, i) {
      var q = qs[i], a = answered(q), f = !!flags[q.id];
      if (a) done++;
      if (f) fl++;
      b.classList.toggle("is-answered", a);
      b.classList.toggle("is-flagged", f);
      if (i === idx) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
      b.setAttribute("aria-label", "Question " + (i + 1) + ", " + (a ? "answered" : "not answered") + (f ? ", marked for review" : ""));
    });
    summary.textContent = done + " of " + qs.length + " answered" + (fl ? " · " + fl + " for review" : "");
  }

  function openNav() { examRoot.classList.add("is-nav-open"); navToggle.setAttribute("aria-expanded", "true"); var c = grid.querySelector('[aria-current="step"]'); if (c) c.focus(); }
  function closeNav() { if (!examRoot.classList.contains("is-nav-open")) return; examRoot.classList.remove("is-nav-open"); navToggle.setAttribute("aria-expanded", "false"); }
  navToggle.addEventListener("click", function () { if (examRoot.classList.contains("is-nav-open")) closeNav(); else openNav(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeNav(); });

  prevBtn.addEventListener("click", function () { if (idx > 0) show(idx - 1, true); });
  nextBtn.addEventListener("click", function () {
    if (idx < attempt.questions.length - 1) show(idx + 1, true); else openSubmit(nextBtn);
  });
  flagBtn.addEventListener("click", toggleFlag);

  document.querySelector("[data-exit]").addEventListener("click", function (e) {
    e.preventDefault();
    var href = e.currentTarget.getAttribute("href");
    CUI.confirm({ title: "Leave the examination?", text: "Your answers are saved first. The timer keeps running while you are away, and the attempt is submitted automatically when time ends.", confirmLabel: "Save and leave" }, e.currentTarget)
      .then(function (yes) {
        if (!yes) return;
        flush(8000).then(function () { closed = true; leaving = true; stopSecureMode(); window.location.href = href; });
      });
  });

  /* ---- question rendering ---------------------------------------------------------- */

  function show(i, focus) {
    idx = i;
    var qs = attempt.questions, q = qs[i];
    qBox.innerHTML = "";
    var head = el("header", "exam-q__head");
    var h = el("h2", "exam-q__num", "Question " + (i + 1) + " of " + qs.length);
    h.tabIndex = -1;
    head.appendChild(h);
    var meta = el("p", "exam-q__meta");
    if (q.section) meta.appendChild(el("span", "exam-q__part", q.section));
    meta.appendChild(el("span", "exam-q__type", C.QUESTION_TYPES[q.type] || q.type));
    meta.appendChild(el("span", null, q.points + (q.points === 1 ? " point" : " points")));
    head.appendChild(meta);
    qBox.appendChild(head);

    var promptId = "q-prompt-" + q.id;
    var prompt = CUI.renderBlocks(q.prompt);
    prompt.id = promptId;
    prompt.classList.add("exam-q__prompt");
    qBox.appendChild(prompt);
    qBox.appendChild(RENDER[q.type](q, promptId));

    prevBtn.disabled = i === 0;
    nextBtn.textContent = i === qs.length - 1 ? "Review & submit" : "Next";
    flagBtn.setAttribute("aria-pressed", String(!!flags[q.id]));
    flagBtn.textContent = flags[q.id] ? "Marked for review" : "Mark for review";
    if (closed) lock();
    updateGrid();
    if (focus) h.focus();
  }

  function choiceList(q, promptId, options) {
    var fs = el("fieldset", "exam-choices");
    fs.setAttribute("aria-describedby", promptId);
    fs.appendChild(el("legend", "visually-hidden", "Choose one answer"));
    options.forEach(function (o, n) {
      var id = "q-" + q.id + "-" + n;
      var lab = el("label", "exam-choice");
      lab.htmlFor = id;
      var r = el("input");
      r.type = "radio"; r.name = "q-" + q.id; r.id = id; r.value = String(o.value);
      r.checked = answers[q.id] === o.value;
      r.addEventListener("change", function () { setAnswer(q, o.value); });
      lab.appendChild(r);
      lab.appendChild(el("span", "exam-choice__key", String.fromCharCode(65 + n)));
      var txt = el("span", "exam-choice__text");
      if (o.math) txt.appendChild(CUI.mathNode(o.math, o.label)); else txt.textContent = o.label;
      lab.appendChild(txt);
      fs.appendChild(lab);
    });
    return fs;
  }

  function textField(id, label, value, opts) {
    opts = opts || {};
    var f = el("div", "field exam-field");
    var l = el("label", "field__label", label);
    l.htmlFor = id;
    f.appendChild(l);
    var input;
    if (opts.multiline) {
      input = el("textarea", "exam-textarea" + (opts.code ? " exam-textarea--code" : ""));
      input.rows = opts.rows || 6;
      input.spellcheck = !opts.code;
    } else {
      var wrap = el("div", "input-frame cut-frame cut-frame--sm");
      input = el("input", "input");
      input.type = "text";
      input.autocomplete = "off";
      input.spellcheck = false;
      wrap.appendChild(input);
      if (opts.suffix) wrap.appendChild(el("span", "exam-field__suffix", opts.suffix));
      f.appendChild(wrap);
    }
    input.id = id;
    input.value = value || "";
    if (opts.maxLength) input.maxLength = opts.maxLength;
    if (opts.describedBy) input.setAttribute("aria-describedby", opts.describedBy);
    if (opts.multiline) f.appendChild(input);
    return { field: f, input: input };
  }

  var SYMBOLS = ["^", "√(", "π", "θ", "∫", "Σ", "Δ", "±", "≤", "≥", "≠", "∞", "°", "(", ")", "/"];
  // Typed answers in math subjects (same set the teacher's editor offers).
  var MATH_SYMBOLS = ["²", "³", "√", "π", "θ", "°", "±", "×", "÷", "≤", "≥", "≠", "∞", "Δ", "Σ", "∫", "^", "/"];
  var mathExam = false;
  function mathText(s) { return String(s || "").normalize("NFC").replace(/\s+/g, ""); }

  function insertAtCaret(input, text) {
    var s = input.selectionStart, e = input.selectionEnd;
    input.value = input.value.slice(0, s) + text + input.value.slice(e);
    input.setSelectionRange(s + text.length, s + text.length);
    input.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  /* Linear notation preview: x^2 → x², x_1 → x₁ (as sup/sub), sqrt( → √( */
  function equationPreview(target, src) {
    target.innerHTML = "";
    var s = String(src || "").replace(/sqrt\(/g, "√(").replace(/\*/g, "·");
    var i = 0, buf = "";
    function flush() { if (buf) { target.appendChild(document.createTextNode(buf)); buf = ""; } }
    while (i < s.length) {
      var c = s[i];
      if ((c === "^" || c === "_") && i + 1 < s.length) {
        flush();
        var part = "", j = i + 1;
        if (s[j] === "(") { var depth = 0; for (; j < s.length; j++) { if (s[j] === "(") depth++; if (s[j] === ")") { depth--; if (!depth) { j++; break; } } } part = s.slice(i + 2, j - 1); }
        else { var m = s.slice(j).match(/^[A-Za-z0-9.]+/); part = m ? m[0] : s[j]; j += part.length; }
        target.appendChild(el(c === "^" ? "sup" : "sub", null, part));
        i = j;
        continue;
      }
      buf += c; i++;
    }
    flush();
    if (!target.childNodes.length) target.appendChild(el("span", "text-muted", "Your answer appears here."));
  }

  var RENDER = {
    mcq: function (q, pid) { return choiceList(q, pid, q.options.map(function (o) { return { value: o.id, label: o.label, math: o.math }; })); },
    image: function (q, pid) { return RENDER.mcq(q, pid); },
    tf: function (q, pid) { return choiceList(q, pid, [{ value: true, label: "True" }, { value: false, label: "False" }]); },

    identification: function (q, pid) {
      if (!mathExam) {
        var t = textField("q-" + q.id + "-a", "Your answer", answers[q.id], { maxLength: 500, describedBy: pid });
        t.input.addEventListener("input", function () { setAnswer(q, t.input.value); });
        return t.field;
      }
      // Math subject: a typed answer with symbol buttons. Spaces don't count
      // ("x + 1" = "x+1"), the same way the teacher's answer key is saved.
      var wrap = el("div", "exam-eq");
      var m = textField("q-" + q.id + "-a", "Type your answer", answers[q.id], { maxLength: 500, describedBy: pid + " q-" + q.id + "-help" });
      var help = el("p", "field__hint", "Use the buttons for symbols such as √ or ². Spaces don't matter.");
      help.id = "q-" + q.id + "-help";
      var pal = el("div", "exam-eq__palette");
      pal.setAttribute("role", "group");
      pal.setAttribute("aria-label", "Insert symbol");
      MATH_SYMBOLS.forEach(function (s) {
        var b = el("button", "exam-eq__sym", s);
        b.type = "button";
        b.setAttribute("aria-label", "Insert " + s);
        b.addEventListener("mousedown", function (e) { e.preventDefault(); });
        b.addEventListener("click", function () { insertAtCaret(m.input, s); });
        pal.appendChild(b);
      });
      m.input.addEventListener("input", function () { setAnswer(q, mathText(m.input.value)); });
      wrap.appendChild(m.field);
      wrap.appendChild(pal);
      wrap.appendChild(help);
      return wrap;
    },

    enumeration: function (q, pid) {
      var wrap = el("fieldset", "exam-enum");
      wrap.setAttribute("aria-describedby", pid);
      wrap.appendChild(el("legend", "field__label", "Give " + q.count + " answers (any order)"));
      var cur = Array.isArray(answers[q.id]) ? answers[q.id].slice() : [];
      var inputs = [];
      for (var n = 0; n < q.count; n++) {
        var t = textField("q-" + q.id + "-" + n, "Answer " + (n + 1), cur[n] || "", { maxLength: 200 });
        inputs.push(t.input);
        t.input.addEventListener("input", function () { setAnswer(q, inputs.map(function (x) { return x.value; })); });
        wrap.appendChild(t.field);
      }
      return wrap;
    },

    problem: function (q, pid) {
      var v = answers[q.id] || {};
      var wrap = el("div", "exam-problem");
      var work = textField("q-" + q.id + "-work", "Solution (show your work)", v.work, { multiline: true, rows: 7, maxLength: 10000, describedBy: pid });
      var fin = textField("q-" + q.id + "-final", "Final answer", v.final, { maxLength: 100, suffix: q.answerUnit });
      function emit() { setAnswer(q, { work: work.input.value, final: fin.input.value }); }
      work.input.addEventListener("input", emit);
      fin.input.addEventListener("input", emit);
      wrap.appendChild(work.field);
      wrap.appendChild(fin.field);
      wrap.appendChild(el("p", "field__hint", "Numbers and fractions like 8/3 are accepted in the final answer. Use the calculator if it is allowed in this examination."));
      return wrap;
    },

    essay: function (q, pid) {
      var t = textField("q-" + q.id + "-a", "Your answer", answers[q.id], { multiline: true, rows: 10, maxLength: 10000, describedBy: pid + " q-" + q.id + "-count" });
      var count = el("p", "field__hint exam-count");
      count.id = "q-" + q.id + "-count";
      function upd() { var w = (t.input.value.trim().match(/\S+/g) || []).length; count.textContent = w + (w === 1 ? " word" : " words") + " · " + t.input.value.length + " / 10000 characters"; }
      t.input.addEventListener("input", function () { upd(); setAnswer(q, t.input.value); });
      upd();
      t.field.appendChild(count);
      return t.field;
    },

    equation: function (q, pid) {
      var wrap = el("div", "exam-eq");
      var t = textField("q-" + q.id + "-a", "Your equation", answers[q.id], { maxLength: 500, describedBy: pid + " q-" + q.id + "-help" });
      var help = el("p", "field__hint");
      help.id = "q-" + q.id + "-help";
      help.textContent = "Type with ^ for powers (x^2), _ for subscripts, sqrt( ) for roots. Use the symbol buttons for special characters." +
        (q.answerUnit ? " Give your answer in " + q.answerUnit + "." : "");
      var pal = el("div", "exam-eq__palette");
      pal.setAttribute("role", "group");
      pal.setAttribute("aria-label", "Insert symbol");
      SYMBOLS.forEach(function (s) {
        var b = el("button", "exam-eq__sym", s);
        b.type = "button";
        b.setAttribute("aria-label", "Insert " + s);
        b.addEventListener("click", function () { insertAtCaret(t.input, s); });
        pal.appendChild(b);
      });
      var prev = el("div", "exam-eq__preview");
      prev.setAttribute("aria-hidden", "true");
      t.input.addEventListener("input", function () { equationPreview(prev, t.input.value); setAnswer(q, t.input.value); });
      equationPreview(prev, t.input.value);
      wrap.appendChild(t.field);
      wrap.appendChild(pal);
      wrap.appendChild(el("p", "exam-eq__label", "Preview"));
      wrap.appendChild(prev);
      wrap.appendChild(help);
      return wrap;
    },

    programming: function (q, pid) {
      var val = answers[q.id] !== undefined ? answers[q.id] : (q.starter || "");
      var t = textField("q-" + q.id + "-a", "Your code (" + (q.language || "code") + ")", val, { multiline: true, code: true, rows: 12, maxLength: 20000, describedBy: pid + " q-" + q.id + "-kbd" });
      var hint = el("p", "field__hint");
      hint.id = "q-" + q.id + "-kbd";
      hint.textContent = "Tab inserts 4 spaces. Press Esc, then Tab, to move to the next control. Code is reviewed by your instructor; it is not run in this preview.";
      var escaped = false;
      t.input.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { escaped = true; return; }
        if (e.key === "Tab" && !e.shiftKey && !escaped) { e.preventDefault(); insertAtCaret(t.input, "    "); }
        if (e.key !== "Tab") escaped = false;
      });
      t.input.addEventListener("input", function () { setAnswer(q, t.input.value); });
      t.field.appendChild(hint);
      return t.field;
    },
  };

  /* ---- tools (only those the server allows) --------------------------------------- */

  function setupTools(att) {
    var panel = document.querySelector("[data-tools-panel]");
    var title = document.getElementById("tools-title");
    var mounted = {};
    var NAMES = { calculator: "Scientific calculator", formulas: "Formula reference" };
    var calc = null;
    function open(name, btn) {
      var already = !panel.hidden && btn.getAttribute("aria-pressed") === "true";
      document.querySelectorAll("[data-tool]").forEach(function (b) { b.setAttribute("aria-pressed", "false"); });
      document.querySelectorAll("[data-tool-body]").forEach(function (b) { b.hidden = true; });
      if (already) { panel.hidden = true; examRoot.classList.remove("has-tools"); btn.focus(); return; }
      var body = document.querySelector('[data-tool-body="' + name + '"]');
      if (!mounted[name]) {
        if (name === "calculator") calc = ExamApp.examTools.mountCalculator(body);
        if (name === "formulas") ExamApp.examTools.mountFormulas(body, att.formulas);
        mounted[name] = true;
      }
      body.hidden = false;
      title.textContent = NAMES[name];
      panel.hidden = false;
      examRoot.classList.add("has-tools");
      btn.setAttribute("aria-pressed", "true");
      if (name === "calculator" && calc) calc.focus();
    }
    document.querySelectorAll("[data-tool]").forEach(function (b) {
      var allowed = att.tools.indexOf(b.dataset.tool) !== -1;
      b.hidden = !allowed;
      if (allowed) b.addEventListener("click", function () { open(b.dataset.tool, b); });
    });
    document.querySelector("[data-tools-close]").addEventListener("click", function () {
      var on = document.querySelector('[data-tool][aria-pressed="true"]');
      panel.hidden = true;
      examRoot.classList.remove("has-tools");
      document.querySelectorAll("[data-tool]").forEach(function (b) { b.setAttribute("aria-pressed", "false"); });
      if (on) on.focus();
    });
  }

  /* ---- start ------------------------------------------------------------------------ */

  function load() {
    if (!examId) {
      gateState({ tone: "info", title: "No examination selected", text: "Choose an examination from the Examination Center." }, [link("Go to Examinations", routes.exams, true)]);
      return;
    }
    gateState({ tone: "busy", title: "Loading examination", text: "Checking eligibility…" });
    C.getExam(token, examId).then(function (x) {
      exam = x;
      // Resume straight away if an attempt is already running.
      if (x.status === "in-progress") {
        return startWithRetry().then(enter);
      }
      renderIntro(x);
    }).catch(function (err) {
      var code = err && err.code;
      if (code === "NO_CLASS_ACCESS") reportDenied("not-enrolled");    // its own message below stays as it is
      if (code === "NOT_ENROLLED" || code === "EXAM_NOT_FOUND" || code === "CLASS_NOT_FOUND") {
        if (ExamApp.securityLog) ExamApp.securityLog.record("permission.denied", { env: "student", reason: code === "NOT_ENROLLED" ? "class" : "resource", code: code });
        reportDenied("not-enrolled");
        gateState({ tone: "warning", title: code === "NOT_ENROLLED" ? "Not available to you" : "Examination not found", text: err.message },
          [link("Go to Examinations", routes.exams, true), link("My Classes", routes.classes)]);
        return;
      }
      var retry = el("button", "btn btn--primary btn--sm", "Try again");
      retry.type = "button";
      retry.addEventListener("click", load);
      gateState({ tone: "error", title: "Unable to load the examination", text: ui.errorMessage(err) }, [retry, link("Go to Examinations", routes.exams)]);
    });
  }

  ExamApp.shell.init("exam", { chrome: "none" }).then(function (ctx) {
    session = ctx.session; token = session.token; load();
  }).catch(function (err) {
    session = ExamApp.auth.getSession();
    if (!session) return;
    token = session.token;
    ui.showAlert(gateAlert, { title: "Profile unavailable", message: ui.errorMessage(err), focus: false });
    load();
  });
})(window.ExamApp);
