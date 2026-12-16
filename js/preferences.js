/* ==========================================================================
   Display preferences — load in <head> (before CSS paints) on every page.
   Per-device conveniences stored in localStorage; nothing here is sensitive.
     theme:    "dark" | "light"
     motion:   "system" | "reduce"
     textSize: "default" | "large"
     font:     "default" | "clear" | "wide" | "serif"
               default = the engineering style (Orbitron headings, Rajdhani
               text); the others are plain fonts already on the device, for
               anyone who finds the default hard to read.
   Applied as <html data-theme data-motion data-text-size data-font>
   (styles in tokens.css). Shared by every portal on this device.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var KEY = "icct-exam.prefs";
  var DEFAULTS = { theme: "dark", motion: "system", textSize: "default", font: "default" };
  var ALLOWED = { theme: ["dark", "light"], motion: ["system", "reduce"], textSize: ["default", "large"],
                  font: ["default", "clear", "wide", "serif"] };
  var THEME_COLOR = { dark: "#0b0b0d", light: "#f3f0ea" };

  /* Labels and samples for the Settings controls. */
  var FONTS = Object.freeze([
    Object.freeze({ id: "default", label: "Engineering (default)", hint: "The app's original style." }),
    Object.freeze({ id: "clear", label: "Clear", hint: "A plain, everyday font. Easiest for most people." }),
    Object.freeze({ id: "wide", label: "Wide and spaced", hint: "Wider letters with more space between them. Helps if letters run together." }),
    Object.freeze({ id: "serif", label: "Book", hint: "A classic book-style font." }),
  ]);

  function read() {
    var out = { theme: DEFAULTS.theme, motion: DEFAULTS.motion, textSize: DEFAULTS.textSize, font: DEFAULTS.font };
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
    html.setAttribute("data-theme", p.theme);
    html.setAttribute("data-motion", p.motion);
    html.setAttribute("data-text-size", p.textSize);
    html.setAttribute("data-font", p.font);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_COLOR[p.theme]);
    meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute("content", p.theme);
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
  // Keep other open tabs in step when Settings changes a preference.
  window.addEventListener("storage", function (e) { if (e.key === KEY || e.key === null) apply(read()); });
  ExamApp.prefs = Object.freeze({ get: read, set: set, reset: reset, FONTS: FONTS });
})((window.ExamApp = window.ExamApp || {}));
