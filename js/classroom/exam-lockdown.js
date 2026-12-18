/* ==========================================================================
   Examination lockdown — secure mode for exam-take.html.

   What a web page CAN enforce, it enforces:
     • Full screen for the whole attempt (no browser tabs or address bar to
       hover, no split screen: snapping or resizing the window ends full
       screen, which locks the examination).
     • Keyboard Lock (Chrome / Edge on a computer): in full screen the page
       receives Alt+Tab, the Windows key, Ctrl+W/T/N and similar shortcuts
       instead of the system, and blocks them. Esc must be HELD to leave
       full screen.
     • Copy, cut, paste, drag-and-drop, right-click menus, printing and
       developer-tool shortcuts are blocked inside the examination.
     • One display only: a second (extended) monitor is refused at the start
       and counted if it appears later.

   What a web page CANNOT stop (the operating system owns it) it DETECTS and
   answers by hiding the questions until the student returns:
     • leaving the window (Alt+Tab where Keyboard Lock is unavailable,
       another app, a notification), the tab being hidden, the mouse leaving
       the examination screen, Print Screen / snipping shortcuts.
   Every such event is a "security warning": counted on this device, shown
   to the student, and reported through opts.report (the server log).
   A camera pointed at the screen can never be stopped by any web page; the
   watermark with the student's name and ID discourages sharing photos.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var STORE = "icct-exam.lockdown.";

  var KIND_TEXT = {
    "fullscreen-exit": "You left full screen.",
    "tab-hidden": "You switched to another tab or window.",
    "window-blur": "You switched to another window or app.",
    "pointer-left": "The mouse left the examination screen.",
    "split-screen": "The window was resized or split.",
    "second-display": "A second display was connected.",
    "screenshot": "A screenshot key was pressed.",
    "print": "Printing was attempted.",
    "page-left": "The examination page was closed or reloaded.",
  };

  var BLOCK_TEXT = {
    copy: "Copying is turned off during the examination.",
    cut: "Cutting text is turned off during the examination.",
    paste: "Pasting is turned off during the examination.",
    drop: "Dragging text in is turned off during the examination.",
    menu: "The right-click menu is turned off during the examination.",
    shortcut: "That shortcut is turned off during the examination.",
  };

  /* ---- pure key rules (tested in tests/student/exam-lockdown.test.js) -----
     Returns null (allowed) or { action: "block"|"violation", kind }.
     Typing stays untouched: letters, AltGr characters (Ñ on Spanish
     layouts), Alt+numpad codes (Alt+0209 = Ñ), Ctrl+Z/Y/A, arrows, Tab and
     Escape (closes dialogs; HOLDING it leaves full screen, which counts). */
  function classifyKey(e) {
    var key = String(e.key || ""), k = key.length === 1 ? key.toLowerCase() : key;
    var ctrl = !!(e.ctrlKey || e.metaKey), shift = !!e.shiftKey, alt = !!e.altKey;
    var agMod = typeof e.getModifierState === "function" ? e.getModifierState("AltGraph") : !!e.altGraph;
    var altGr = !!(agMod || (e.ctrlKey && alt && key.length === 1 && !e.metaKey));

    if (key === "PrintScreen" || key === "Snapshot") return { action: "violation", kind: "screenshot" };
    if (key === "Tab" && (alt || e.metaKey)) return { action: "block", kind: "shortcut" };          // Alt+Tab, Ctrl+Alt+Tab, Win+Tab
    if (key === "Escape" && (ctrl || alt)) return { action: "block", kind: "shortcut" };           // Ctrl+Esc (Start), Ctrl+Shift+Esc (Task Manager)
    if (key === "Meta" || key === "OS" || key === "Super" || key === "Hyper") return { action: "block", kind: "shortcut" };
    if (e.metaKey && shift && (k === "s" || k === "3" || k === "4" || k === "5")) return { action: "violation", kind: "screenshot" };
    if (e.metaKey && !altGr) return { action: "block", kind: "shortcut" };          // Win+anything / Cmd+anything

    if (alt && !ctrl) {
      if (key === "Tab" || key === "Escape" || key === " " || key === "F4" ||
          key === "ArrowLeft" || key === "ArrowRight" || key === "Home") return { action: "block", kind: "shortcut" };
      return null;                                                                  // Alt+numpad codes keep working
    }
    if (altGr) return null;

    if (ctrl && !alt) {
      if (k === "c" || key === "Insert") return { action: "block", kind: "copy" };
      if (k === "x") return { action: "block", kind: "cut" };
      if (k === "v") return { action: "block", kind: "paste" };
      if (k === "p") return { action: "block", kind: "print" };
      if (shift && (k === "i" || k === "j" || k === "c" || k === "k" || k === "s")) return { action: "block", kind: "shortcut" };
      // save, new tab, view source, new window, close, reload, quit, find, history,
      // bookmark, open, address bar, search, downloads, find next
      if (k.length === 1 && "stunwrqfhdolekjg".indexOf(k) !== -1) return { action: "block", kind: "shortcut" };
      if (key === "Tab" || key === "PageUp" || key === "PageDown" || key === "F4" || key === "F5") return { action: "block", kind: "shortcut" };
      if (/^[1-9]$/.test(k)) return { action: "block", kind: "shortcut" };            // Ctrl+1..9 switch tabs
    }
    if (shift && !ctrl && !alt && (key === "Insert" || key === "Delete")) return { action: "block", kind: key === "Insert" ? "paste" : "cut" };
    if (key === "F12" || key === "F11" || key === "F5" || key === "F3" || key === "BrowserBack" || key === "BrowserForward" ||
        key === "BrowserRefresh" || key === "ContextMenu" || key === "F1" || key === "F6" || key === "F7" || key === "F10") {
      return { action: "block", kind: key === "ContextMenu" ? "menu" : "shortcut" };
    }
    return null;
  }

  /* A short, safe name for a blocked shortcut (shown to the instructor),
     e.g. "Ctrl+T", "Alt+Tab", "F12". Letters and digits only. */
  function keyLabel(e) {
    var key = String(e.key || ""), name = key.length === 1 ? key.toUpperCase() : key;
    if (name === " ") name = "Space";
    var parts = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Win");
    if (["Control", "Alt", "Shift", "Meta", "OS", "AltGraph"].indexOf(key) === -1) parts.push(name);
    return parts.join("+").replace(/[^A-Za-z0-9+ ]/g, "").slice(0, 30);
  }

  /* Blocked action -> recorded type (see student_report_exam_integrity). */
  var BLOCK_RECORD = { copy: "copy", cut: "cut", paste: "paste", drop: "drop", menu: "right-click", shortcut: "shortcut", print: "shortcut" };

  /* ---- environment -------------------------------------------------------- */

  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function canFullscreen() {
    var d = document.documentElement;
    return !!((d.requestFullscreen || d.webkitRequestFullscreen) && (document.fullscreenEnabled !== false || document.webkitFullscreenEnabled));
  }
  function extended() { return window.screen && typeof window.screen.isExtended === "boolean" ? window.screen.isExtended : null; }

  /* Problems that stop an examination from starting on this device. */
  function preflight() {
    var p = [];
    if (!canFullscreen()) p.push("This browser cannot show the examination in full screen. Use Chrome or Edge on a computer, or Chrome on Android.");
    if (extended() === true) p.push("More than one display is connected. Disconnect the extra monitor (or set it to Duplicate) before you start.");
    return p;
  }

  function supportsKeyboardLock() { return !!(navigator.keyboard && typeof navigator.keyboard.lock === "function"); }

  /* Must be called inside a click handler (browsers only allow full screen
     from a user action). Resolves when full screen is on. */
  function enterFullscreen() {
    var d = document.documentElement;
    if (fsElement()) return lockKeys().then(function () { return true; });
    var req = d.requestFullscreen || d.webkitRequestFullscreen;
    if (!req) return Promise.reject(new ExamApp.ApiError("FULLSCREEN_UNAVAILABLE", preflight()[0] || "Full screen is not available in this browser."));
    var r;
    try { r = req.call(d, { navigationUI: "hide" }); } catch (e) { return Promise.reject(new ExamApp.ApiError("FULLSCREEN_REFUSED", "Full screen was refused. Allow full screen for this site and try again.")); }
    return Promise.resolve(r).then(function () {
      if (!fsElement()) throw new ExamApp.ApiError("FULLSCREEN_REFUSED", "Full screen was refused. Allow full screen for this site and try again.");
      return lockKeys();
    }, function () {
      throw new ExamApp.ApiError("FULLSCREEN_REFUSED", "Full screen was refused. Allow full screen for this site and try again.");
    }).then(function () { return true; });
  }

  function lockKeys() {
    if (!supportsKeyboardLock()) return Promise.resolve(false);
    return navigator.keyboard.lock().then(function () { return true; }, function () { return false; });
  }

  function exitFullscreen() {
    try { if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock(); } catch (e) { /* nothing to unlock */ }
    var ex = document.exitFullscreen || document.webkitExitFullscreen;
    if (fsElement() && ex) { try { var r = ex.call(document); if (r && r.catch) r.catch(function () {}); } catch (e) { /* already out */ } }
  }

  /* ---- counted warnings (per attempt, on this device) --------------------- */

  function readCount(attemptId) {
    try { var n = parseInt(localStorage.getItem(STORE + attemptId) || "0", 10); return n > 0 ? n : 0; } catch (e) { return 0; }
  }
  function writeCount(attemptId, n) { try { localStorage.setItem(STORE + attemptId, String(n)); } catch (e) { /* storage blocked */ } }
  function markOpen(attemptId, on) {
    try { if (on) sessionStorage.setItem(STORE + "open." + attemptId, "1"); else sessionStorage.removeItem(STORE + "open." + attemptId); } catch (e) { /* ignore */ }
  }
  function wasOpen(attemptId) { try { return sessionStorage.getItem(STORE + "open." + attemptId) === "1"; } catch (e) { return false; } }

  /* ---- the session -----------------------------------------------------------
     start({ root, attemptId, watermark, report(kind, count), onChange(count),
             reportBlocked(kind, repeat, detail) })
     returns { stop(), count(), active() }
     reportBlocked: a blocked copy / paste / right-click / shortcut. These are
     not security warnings on this device (no lock, no count), but each is
     recorded for the instructor; the same action repeated within 3 seconds
     becomes one record with a repeat count.                                   */

  var current = null;

  function start(opts) {
    if (current) current.stop();
    var root = opts.root;
    var attemptId = String(opts.attemptId || "");
    var count = readCount(attemptId);
    var shielded = false, stopped = false, lastKind = null, lastAt = 0;
    var off = [];
    var toastTimer = null, poll = null;

    function on(target, type, fn, capture) {
      target.addEventListener(type, fn, capture === undefined ? true : capture);
      off.push(function () { target.removeEventListener(type, fn, capture === undefined ? true : capture); });
    }

    /* Watermark: the student's own name and ID across the questions. */
    var mark = null;
    if (opts.watermark) {
      mark = document.createElement("div");
      mark.className = "exam-watermark";
      mark.setAttribute("aria-hidden", "true");
      for (var i = 0; i < 40; i++) {
        var s = document.createElement("span");
        s.textContent = opts.watermark;
        mark.appendChild(s);
      }
      root.appendChild(mark);
    }

    /* Toast for blocked actions (no warning counted). */
    var toast = document.createElement("p");
    toast.className = "exam-lock-toast";
    toast.setAttribute("role", "status");
    toast.hidden = true;
    document.body.appendChild(toast);
    function say(msg) {
      toast.textContent = msg;
      toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { toast.hidden = true; }, 2600);
    }

    /* Shield: a modal dialog (top layer, above any other dialog) that hides
       the questions until the student returns to full screen. */
    var shield = document.createElement("dialog");
    shield.className = "exam-shield";
    shield.setAttribute("aria-labelledby", "exam-shield-title");
    shield.innerHTML =
      '<div class="exam-shield__body">' +
        '<p class="exam-shield__eyebrow">Examination locked</p>' +
        '<h2 class="exam-shield__title" id="exam-shield-title"></h2>' +
        '<p class="exam-shield__text" data-why></p>' +
        '<p class="exam-shield__count" data-count></p>' +
        '<p class="exam-shield__text">Your timer keeps running. Your answers are kept.</p>' +
        '<p class="field__error" data-err hidden></p>' +
        '<button class="btn btn--primary" type="button" data-back>Return to the examination</button>' +
      "</div>";
    document.body.appendChild(shield);
    var backBtn = shield.querySelector("[data-back]");
    var errEl = shield.querySelector("[data-err]");
    shield.addEventListener("cancel", function (e) { e.preventDefault(); });

    function countText() {
      return count ? "Security warnings for this attempt: " + count + ". Your instructor can see them." : "";
    }

    function showShield(title, why) {
      shield.querySelector("#exam-shield-title").textContent = title;
      shield.querySelector("[data-why]").textContent = why || "";
      shield.querySelector("[data-count]").textContent = countText();
      errEl.hidden = true;
      if (!shielded) {
        shielded = true;
        root.classList.add("is-shielded");
        try { root.inert = true; } catch (e) { /* older browser */ }
        try { if (!shield.open) shield.showModal(); } catch (e) { shield.setAttribute("open", ""); }
      }
      backBtn.focus();
    }

    function hideShield() {
      shielded = false;
      root.classList.remove("is-shielded");
      try { root.inert = false; } catch (e) { /* older browser */ }
      if (shield.open) { try { shield.close(); } catch (e) { shield.removeAttribute("open"); } }
    }

    function healthy() {
      return !!fsElement() && document.visibilityState !== "hidden" && document.hasFocus() && extended() !== true;
    }

    backBtn.addEventListener("click", function () {
      if (extended() === true) {
        errEl.textContent = "Disconnect the extra display (or set it to Duplicate) first.";
        errEl.hidden = false;
        return;
      }
      enterFullscreen().then(function () {
        if (stopped) return;
        hideShield();
        if (opts.onReturn) opts.onReturn();
      }, function (err) {
        errEl.textContent = (err && err.message) || "Full screen was refused. Try again.";
        errEl.hidden = false;
      });
    });

    function violation(kind) {
      if (stopped) return;
      if (opts.isActive && !opts.isActive()) return;
      var now = Date.now();
      // One incident often fires several events (blur + hidden + fullscreen exit):
      // count it once.
      var sameIncident = shielded || (now - lastAt < 1500);
      lastAt = now;
      if (!sameIncident) {
        count++;
        lastKind = kind;
        writeCount(attemptId, count);
        if (opts.report) { try { opts.report(kind, count); } catch (e) { /* never break the exam */ } }
        if (opts.onChange) opts.onChange(count);
        if (ExamApp.telemetry) ExamApp.telemetry.event("integrity", { kind: kind, count: count });
      }
      showShield(kind === "screenshot" ? "Screenshots are not allowed" : "Return to the examination",
        KIND_TEXT[kind || lastKind] || "The examination was interrupted.");
      if (kind === "screenshot") scrubClipboard();
    }

    function scrubClipboard() {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText && document.hasFocus()) {
          navigator.clipboard.writeText("Screenshots of the examination are not allowed.").catch(function () {});
        }
      } catch (e) { /* not allowed */ }
    }

    /* Blocked actions waiting to be recorded (grouped for 3 seconds). */
    var blockedQueue = {}, blockedTimer = null;
    function noteBlocked(kind, detail) {
      if (stopped || !opts.reportBlocked) return;
      if (opts.isActive && !opts.isActive()) return;
      var type = BLOCK_RECORD[kind] || "shortcut", id = type + "|" + (detail || "");
      var q = blockedQueue[id] || (blockedQueue[id] = { kind: type, detail: detail || "", n: 0 });
      q.n++;
      if (!blockedTimer) blockedTimer = setTimeout(flushBlocked, 3000);
    }
    function flushBlocked() {
      clearTimeout(blockedTimer);
      blockedTimer = null;
      var q = blockedQueue;
      blockedQueue = {};
      Object.keys(q).forEach(function (id) {
        try { opts.reportBlocked(q[id].kind, q[id].n, q[id].detail); } catch (e) { /* never break the exam */ }
      });
    }

    /* ---- listeners ---------------------------------------------------------- */

    function blockEvent(kind) {
      return function (e) {
        if (stopped) return;
        e.preventDefault();
        e.stopPropagation();
        say(BLOCK_TEXT[kind]);
        noteBlocked(kind, "");
      };
    }
    on(window, "copy", blockEvent("copy"));
    on(window, "cut", blockEvent("cut"));
    on(window, "paste", blockEvent("paste"));
    on(window, "drop", blockEvent("drop"));
    on(window, "dragstart", function (e) { if (!stopped) e.preventDefault(); });
    on(window, "dragover", function (e) { if (!stopped) e.preventDefault(); });
    on(window, "contextmenu", blockEvent("menu"));
    on(window, "beforeinput", function (e) {
      if (stopped) return;
      var t = e.inputType || "";
      if (t === "insertFromPaste" || t === "insertFromPasteAsQuotation" || t === "insertFromDrop" || t === "insertFromYank" || t === "deleteByCut") {
        e.preventDefault();
        var bk = t === "deleteByCut" ? "cut" : t === "insertFromDrop" ? "drop" : "paste";
        say(BLOCK_TEXT[bk]);
        noteBlocked(bk, "");
      }
    });
    on(document, "selectstart", function (e) {
      if (stopped) return;
      var t = e.target && e.target.nodeType === 1 ? e.target : e.target && e.target.parentElement;
      if (t && t.closest && t.closest("input, textarea, [contenteditable='true'], math-field")) return;
      e.preventDefault();
    });

    function onKey(e) {
      if (stopped) return;
      var r = classifyKey(e);
      if (!r) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type !== "keydown" && r.action !== "violation") return;
      if (r.action === "violation") {
        // Print Screen usually reports only key-up on Windows; count once.
        if (e.type === "keyup" || e.key !== "PrintScreen") violation(r.kind);
      } else {
        say(BLOCK_TEXT[r.kind] || BLOCK_TEXT.shortcut);
        noteBlocked(r.kind, keyLabel(e));
      }
    }
    on(window, "keydown", onKey);
    on(window, "keyup", onKey);

    on(document, "fullscreenchange", function () { if (!fsElement()) violation("fullscreen-exit"); }, false);
    on(document, "webkitfullscreenchange", function () { if (!fsElement()) violation("fullscreen-exit"); }, false);
    on(document, "visibilitychange", function () { if (document.visibilityState === "hidden") violation("tab-hidden"); }, false);
    on(window, "blur", function () { violation("window-blur"); }, false);
    on(window, "beforeprint", function () { violation("print"); }, false);
    on(document.documentElement, "mouseleave", function (e) {
      // relatedTarget null = the pointer left the page (other monitor, browser
      // or system UI), not just moved between elements.
      if (!e.relatedTarget) violation("pointer-left");
    }, false);
    on(window, "resize", function () {
      if (!fsElement()) violation("split-screen");
    }, false);
    if (window.screen && window.screen.addEventListener) {
      on(window.screen, "change", function () { if (extended() === true) violation("second-display"); }, false);
    }

    /* Safety net: some exits fire no event (e.g. focus moved to another app
       while a dialog was open). Checked twice a second. */
    poll = setInterval(function () {
      if (stopped || shielded) return;
      if (opts.isActive && !opts.isActive()) return;
      if (!fsElement()) violation("fullscreen-exit");
      else if (document.visibilityState === "hidden") violation("tab-hidden");
      else if (!document.hasFocus()) violation("window-blur");
      else if (extended() === true) violation("second-display");
    }, 500);

    /* A reload or closed tab during the attempt is a warning too. */
    if (wasOpen(attemptId)) {
      violation("page-left");
    }
    markOpen(attemptId, true);
    if (!healthy() && !shielded) {
      showShield("Full screen is required", "Press the button to continue the examination in full screen.");
    }
    if (opts.onChange) opts.onChange(count);

    var api = {
      stop: function (opt) {
        if (stopped) return;
        flushBlocked();                       // what was blocked just before is still recorded
        stopped = true;
        clearInterval(poll);
        clearTimeout(toastTimer);
        off.forEach(function (f) { f(); });
        hideShield();
        shield.remove();
        toast.remove();
        if (mark) mark.remove();
        markOpen(attemptId, false);
        if (!opt || opt.exitFullscreen !== false) exitFullscreen();
        if (current === api) current = null;
      },
      /* Leaving on purpose (Save and leave, sign in again): not a warning. */
      release: function () { markOpen(attemptId, false); api.stop(); },
      count: function () { return count; },
      active: function () { return !stopped; },
      shielded: function () { return shielded; },
    };
    current = api;
    return api;
  }

  ExamApp.examLockdown = Object.freeze({
    classifyKey: classifyKey,
    keyLabel: keyLabel,
    BLOCK_RECORD: BLOCK_RECORD,
    preflight: preflight,
    enterFullscreen: enterFullscreen,
    exitFullscreen: exitFullscreen,
    supportsKeyboardLock: supportsKeyboardLock,
    start: start,
    count: readCount,
    KIND_TEXT: KIND_TEXT,
  });
})(window.ExamApp = window.ExamApp || {});
