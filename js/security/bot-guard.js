/* ==========================================================================
   Bot guard for the sign-in forms (students, teachers, Super Admins).

   In the browser, against scripted form-filling:
     • a hidden trap field: people never see or fill it; form-filling bots do;
     • a minimum time on the page before the form can be sent;
     • a growing wait after repeated failed sign-ins on this device
       (5 failures in 10 minutes → 30 s, then 1, 2, 4… up to 5 minutes).

   This is the first line only. The real limits are on the server and
   cannot be skipped: database rate limits (app_private.api_request_guard),
   sign-in code limits per ID and per network address, wrong-code limits.

   ExamApp.botGuard
     .protect(form)            add the trap field; start the clock
     .check(form, scope)       -> null, or { code, message } to show instead of sending
     .failed(scope)            a sign-in attempt failed
     .passed(scope)            it succeeded (clears the failures)
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var MIN_MS = 1200;                 // faster than any person can fill and send a form
  var WINDOW_MS = 10 * 60 * 1000;
  var FREE_FAILURES = 5;
  var BASE_LOCK_MS = 30 * 1000, MAX_LOCK_MS = 5 * 60 * 1000;
  var KEY = "icct-exam.bot-guard.";
  var started = typeof WeakMap === "function" ? new WeakMap() : null;

  function now() { return Date.now(); }
  function read(scope) {
    try { var v = JSON.parse(localStorage.getItem(KEY + scope) || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; }
  }
  function write(scope, v) { try { localStorage.setItem(KEY + scope, JSON.stringify(v)); } catch (e) { /* storage blocked */ } }

  function protect(form) {
    if (!form || form.querySelector("[data-bot-trap]")) return;
    var wrap = document.createElement("div");
    wrap.className = "bot-trap";
    wrap.setAttribute("aria-hidden", "true");
    wrap.setAttribute("data-bot-trap", "");
    var label = document.createElement("label");
    label.textContent = "Leave this field empty";
    var input = document.createElement("input");
    input.type = "text";
    input.name = "website";
    input.tabIndex = -1;
    input.autocomplete = "off";
    input.setAttribute("data-bot-trap-input", "");
    label.appendChild(input);
    wrap.appendChild(label);
    form.appendChild(wrap);
    if (started) started.set(form, now());
    else form.setAttribute("data-bot-started", String(now()));
  }

  function lockLeft(scope) {
    var s = read(scope);
    return s.lockedUntil && s.lockedUntil > now() ? s.lockedUntil - now() : 0;
  }

  function wait(ms) {
    var sec = Math.ceil(ms / 1000);
    return sec >= 90 ? Math.ceil(sec / 60) + " minutes" : sec + " seconds";
  }

  function check(form, scope) {
    var trap = form && form.querySelector("[data-bot-trap-input]");
    if (trap && typeof trap.value === "string" && trap.value !== "") return { code: "BOT_SUSPECTED", message: "Sign-in could not be started. Reload the page and try again." };
    var t0 = started ? started.get(form) : Number(form && form.getAttribute("data-bot-started"));
    if (t0 && now() - t0 < MIN_MS) return { code: "TOO_FAST", message: "Please wait a moment, then try again." };
    var left = lockLeft(scope || "default");
    if (left) return { code: "RATE_LIMITED", message: "Too many failed attempts on this device. Try again in " + wait(left) + "." };
    return null;
  }

  function failed(scope) {
    scope = scope || "default";
    var s = read(scope), t = now();
    var list = (Array.isArray(s.failures) ? s.failures : []).filter(function (x) { return typeof x === "number" && t - x < WINDOW_MS; });
    list.push(t);
    var over = list.length - FREE_FAILURES;
    s.failures = list.slice(-50);
    if (over >= 0) s.lockedUntil = t + Math.min(MAX_LOCK_MS, BASE_LOCK_MS * Math.pow(2, over));
    write(scope, s);
  }

  function passed(scope) {
    try { localStorage.removeItem(KEY + (scope || "default")); } catch (e) { /* ignore */ }
  }

  ExamApp.botGuard = Object.freeze({ protect: protect, check: check, failed: failed, passed: passed, MIN_MS: MIN_MS });
})((window.ExamApp = window.ExamApp || {}));
