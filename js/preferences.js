/* ==========================================================================
   Display preferences — load in <head> (before CSS paints) on every page.
   Per-device conveniences stored in localStorage; nothing here is sensitive.
     motion:   "system" | "reduce"
     textSize: "default" | "large"
   Applied as <html data-motion data-text-size> (styles in tokens.css).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var KEY = "icct-exam.prefs";
  var DEFAULTS = { motion: "system", textSize: "default" };
  var ALLOWED = { motion: ["system", "reduce"], textSize: ["default", "large"] };

  function read() {
    var out = { motion: DEFAULTS.motion, textSize: DEFAULTS.textSize };
    try {
      var saved = JSON.parse(localStorage.getItem(KEY) || "{}");
      Object.keys(ALLOWED).forEach(function (k) {
        if (ALLOWED[k].indexOf(saved[k]) !== -1) out[k] = saved[k];
      });
    } catch (e) { /* storage blocked → defaults */ }
    return out;
  }

  function apply(p) {
    var html = document.documentElement;
    html.setAttribute("data-motion", p.motion);
    html.setAttribute("data-text-size", p.textSize);
  }

  function set(key, value) {
    if (!ALLOWED[key] || ALLOWED[key].indexOf(value) === -1) return read();
    var p = read();
    p[key] = value;
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) { /* applies for this page only */ }
    apply(p);
    return p;
  }

  function reset() {
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    apply(DEFAULTS);
    return read();
  }

  apply(read());
  ExamApp.prefs = Object.freeze({ get: read, set: set, reset: reset });
})((window.ExamApp = window.ExamApp || {}));
