/* ==========================================================================
   Math solution answer: the stored format and its validation.

   The SAME rules run in the editor (so the student is told early) and in the
   mock server (so nothing malformed is stored). A real backend must apply
   them again server-side.

   Stored value (version 1) — editable LaTeX, never images:
     {
       v: 1,
       lines: [ { k: "m", v: "F=ma" },            // math line (LaTeX)
                { k: "t", v: "Using Newton's…" } ], // explanation (plain text)
       final: { latex: "24.5", unit: "N" }          // final answer (optional)
     }
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var LIMITS = Object.freeze({
    lines: 60,          // solution lines
    mathLine: 2000,     // characters of LaTeX per math line
    textLine: 4000,     // characters per explanation line
    total: 20000,       // all lines together
    finalLatex: 500,
    unit: 40
  });

  var UNIT_RE = /^[A-Za-z0-9°Ωμµ\/·*^\s.()\-]*$/;

  function str(v) { return typeof v === "string" ? v : ""; }

  /* Bring anything into the v1 shape (drops unknown fields). Never throws. */
  function normalize(value) {
    var v = value && typeof value === "object" ? value : {};
    var lines = Array.isArray(v.lines) ? v.lines : [];
    var out = {
      v: 1,
      lines: lines.filter(function (l) { return l && (l.k === "m" || l.k === "t"); })
        .map(function (l) { return { k: l.k, v: str(l.v) }; }),
      final: { latex: str(v.final && v.final.latex), unit: str(v.final && v.final.unit).trim() }
    };
    return out;
  }

  function isBlankLatex(s) {
    return !String(s || "").replace(/\\placeholder\{[^}]*\}|\\[,;:! ]|\\quad|\\qquad|[\s{}]/g, "").length;
  }

  function hasSolution(value) {
    return normalize(value).lines.some(function (l) { return l.k === "t" ? l.v.trim() !== "" : !isBlankLatex(l.v); });
  }

  function hasFinal(value) { return !isBlankLatex(normalize(value).final.latex); }

  /* opts.solution / opts.final: "required" | "optional" | "off" */
  function isEmpty(value, opts) {
    opts = opts || {};
    var sol = opts.solution !== "off" && hasSolution(value);
    var fin = opts.final !== "off" && hasFinal(value);
    return !sol && !fin;
  }

  /* Structural validation (size, shape). Returns { ok, errors: [{code, line?, message}] }.
     Command-level checks against the allowed symbol groups are warnings, see warnings(). */
  function validate(value) {
    var errors = [];
    if (!value || typeof value !== "object" || value.v !== 1 || !Array.isArray(value.lines)) {
      return { ok: false, errors: [{ code: "SHAPE", message: "The answer could not be read." }] };
    }
    if (value.lines.length > LIMITS.lines) errors.push({ code: "TOO_MANY_LINES", message: "A solution can have at most " + LIMITS.lines + " lines." });
    var total = 0;
    value.lines.forEach(function (l, i) {
      if (!l || (l.k !== "m" && l.k !== "t") || typeof l.v !== "string") {
        errors.push({ code: "LINE_SHAPE", line: i, message: "Line " + (i + 1) + " could not be read." });
        return;
      }
      var max = l.k === "m" ? LIMITS.mathLine : LIMITS.textLine;
      if (l.v.length > max) errors.push({ code: "LINE_TOO_LONG", line: i, message: "Line " + (i + 1) + " is too long (max " + max + " characters)." });
      total += l.v.length;
    });
    if (total > LIMITS.total) errors.push({ code: "TOO_LONG", message: "The solution is too long (max " + LIMITS.total + " characters)." });
    var f = value.final;
    if (f != null) {
      if (typeof f !== "object" || typeof f.latex !== "string" || typeof f.unit !== "string") errors.push({ code: "FINAL_SHAPE", message: "The final answer could not be read." });
      else {
        if (f.latex.length > LIMITS.finalLatex) errors.push({ code: "FINAL_TOO_LONG", message: "The final answer is too long." });
        if (f.unit.length > LIMITS.unit || !UNIT_RE.test(f.unit)) errors.push({ code: "UNIT", message: "The unit can only use letters, numbers and ° Ω μ / · ^ ( ) -." });
      }
    }
    return { ok: !errors.length, errors: errors };
  }

  /* Symbols used outside the question's allowed groups. These are warnings
     for the teacher/student, never a reason to drop the student's work. */
  function outsideCommands(value, groups) {
    var cat = ExamApp.mathCatalog;
    if (!cat) return [];
    var allowed = cat.commandsFor(groups);
    var seen = {};
    var v = normalize(value);
    v.lines.filter(function (l) { return l.k === "m"; }).map(function (l) { return l.v; }).concat([v.final.latex])
      .forEach(function (latex) {
        cat.commandsOf(latex).forEach(function (c) {
          if (!allowed[c] && !/^(begin|end)$/.test(c)) seen[c] = true;
        });
      });
    return Object.keys(seen);
  }

  /* Readable plain text (search, fallbacks, exports). */
  function toPlainText(value) {
    var v = normalize(value);
    var parts = v.lines.map(function (l) { return l.v; });
    if (!isBlankLatex(v.final.latex)) parts.push("Final answer: " + v.final.latex + (v.final.unit ? " " + v.final.unit : ""));
    return parts.join("\n");
  }

  ExamApp.mathAnswer = Object.freeze({
    LIMITS: LIMITS,
    normalize: normalize,
    validate: validate,
    isEmpty: isEmpty,
    hasSolution: hasSolution,
    hasFinal: hasFinal,
    isBlankLatex: isBlankLatex,
    outsideCommands: outsideCommands,
    toPlainText: toPlainText
  });
})(window.ExamApp = window.ExamApp || {});
