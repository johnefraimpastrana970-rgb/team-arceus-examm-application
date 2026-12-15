/* ==========================================================================
   Read-only math display, shared by the editor preview and (later) the
   teacher's submission viewer.

   LaTeX → MathML with MathLive's converter, then rebuilt through the same
   tag/attribute allow-list the classroom uses for prompt MathML
   (classroom-ui.js sanitizeMath), so nothing from a student's answer can
   become live markup. Display is the browser's own MathML — one rendering
   path for the whole app (no KaTeX).

   Depends on: js/vendor/mathlive/mathlive.min.js (optional — without it,
   math lines are shown as their LaTeX text).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var MATH_TAGS = ["math", "mi", "mn", "mo", "ms", "mtext", "mspace", "mrow", "mfrac", "msqrt", "mroot", "msup", "msub",
    "msubsup", "munder", "mover", "munderover", "mtable", "mtr", "mtd", "mstyle", "mpadded", "mphantom", "menclose", "semantics", "annotation"];
  var MATH_ATTRS = ["mathvariant", "display", "stretchy", "fence", "separator", "lspace", "rspace", "width", "linethickness", "notation",
    "accent", "columnalign", "form", "movablelimits", "accentunder", "rowspacing", "columnspacing", "scriptlevel", "displaystyle"];
  var NS = "http://www.w3.org/1998/Math/MathML";

  function ML() { return window.MathLive || null; }
  function available() { var m = ML(); return !!(m && typeof m.convertLatexToMathMl === "function"); }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function sanitize(markup) {
    var doc = new DOMParser().parseFromString("<root xmlns=\"" + NS + "\">" + String(markup || "") + "</root>", "application/xml");
    if (doc.getElementsByTagName("parsererror").length) return null;
    function copy(node) {
      if (node.nodeType === 3) return document.createTextNode(node.nodeValue);
      if (node.nodeType !== 1) return null;
      var tag = node.localName;
      if (MATH_TAGS.indexOf(tag) === -1) {
        /* unknown wrapper: keep its children, drop the element */
        var frag = document.createDocumentFragment();
        for (var c0 = node.firstChild; c0; c0 = c0.nextSibling) { var k0 = copy(c0); if (k0) frag.appendChild(k0); }
        return frag.childNodes.length ? frag : null;
      }
      var out = document.createElementNS(NS, tag);
      for (var i = 0; i < node.attributes.length; i++) {
        var a = node.attributes[i];
        if (MATH_ATTRS.indexOf(a.localName) !== -1 && /^[\w.\s%-]*$/.test(a.value)) out.setAttribute(a.localName, a.value);
      }
      for (var c = node.firstChild; c; c = c.nextSibling) { var k = copy(c); if (k) out.appendChild(k); }
      return out;
    }
    var frag2 = document.createDocumentFragment();
    for (var n = doc.documentElement.firstChild; n; n = n.nextSibling) { var k2 = copy(n); if (k2) frag2.appendChild(k2); }
    return frag2;
  }

  var MESSAGES = {
    "unknown-command": "uses a command that isn't recognised",
    "invalid-command": "uses a command that isn't allowed",
    "unbalanced-braces": "has a bracket that isn't closed",
    "unexpected-closing-brace": "has an extra closing bracket",
    "missing-close-brace": "has a bracket that isn't closed",
    "expected-argument": "is missing part of an expression",
    "missing-argument": "is missing part of an expression",
    "unbalanced-environment": "has an unfinished matrix",
    "unknown-environment": "uses an unknown matrix type",
    "unexpected-delimiter": "has a bracket in the wrong place",
    "missing-delimiter": "has a bracket that isn't closed",
    "unexpected-end-of-string": "is unfinished"
  };

  /* { } balance, ignoring escaped \{ \} (MathLive's validator is lenient here) */
  function braceProblem(src) {
    var depth = 0;
    for (var i = 0; i < src.length; i++) {
      var c = src[i];
      if (c === "\\") { i++; continue; }
      if (c === "{") depth++;
      else if (c === "}") { depth--; if (depth < 0) return "has an extra closing bracket"; }
    }
    return depth > 0 ? "has a bracket that isn't closed" : "";
  }

  /* Problems that stop a line from being displayed. [] when fine. */
  function problems(latex) {
    var src = String(latex || "");
    if (!src.trim()) return [];
    var out = [];
    var b = braceProblem(src);
    if (b) out.push(b);
    var m = ML();
    if (m && typeof m.validateLatex === "function") {
      try { (m.validateLatex(src) || []).forEach(function (e) { out.push(MESSAGES[e.code] || "can't be displayed"); }); }
      catch (e) { out.push("can't be displayed"); }
    }
    var seen = {};
    return out.filter(function (t) { if (seen[t]) return false; seen[t] = true; return true; });
  }

  /* One math expression → <span class="mx-math"> with MathML (or text). */
  function math(latex, opts) {
    opts = opts || {};
    var span = el("span", "mx-math" + (opts.display ? " mx-math--block" : ""));
    var src = String(latex || "");
    var m = ML();
    if (src.trim() && m && available()) {
      try {
        var ml = m.convertLatexToMathMl(src);
        if (!/^\s*<math[\s>]/.test(ml)) ml = "<math" + (opts.display ? " display=\"block\"" : "") + ">" + ml + "</math>";
        ml = ml.replace(/<math(?![^>]*xmlns)/g, "<math xmlns=\"" + NS + "\"");
        var frag = sanitize(ml);
        if (frag && frag.childNodes.length) {
          span.appendChild(frag);
          if (typeof m.convertLatexToSpeakableText === "function") {
            try { var spoken = m.convertLatexToSpeakableText(src); if (spoken) span.setAttribute("aria-label", spoken); } catch (e) { /* MathML is still read */ }
          }
          return span;
        }
      } catch (e) { /* fall through to text */ }
    }
    span.classList.add("mx-math--raw");
    span.textContent = src;
    return span;
  }

  /* A whole stored answer (see math-answer.js) → read-only block. */
  function solution(value, opts) {
    opts = opts || {};
    var v = ExamApp.mathAnswer ? ExamApp.mathAnswer.normalize(value) : (value || { lines: [], final: { latex: "", unit: "" } });
    var wrap = el("div", "mx-view");
    var lines = el("ol", "mx-view__lines");
    lines.setAttribute("aria-label", opts.label || "Solution");
    v.lines.forEach(function (l, i) {
      if (!l.v.trim()) return;
      var li = el("li", "mx-view__line mx-view__line--" + (l.k === "m" ? "math" : "text"));
      li.setAttribute("value", String(i + 1));
      if (l.k === "m") {
        li.appendChild(math(l.v, { display: true }));
        var p = problems(l.v);
        if (p.length) li.appendChild(el("p", "mx-view__problem", "This line " + p.join(" and ") + "."));
        if (/\\placeholder/.test(l.v)) li.appendChild(el("p", "mx-view__problem", "This line has an empty box."));
      } else {
        li.appendChild(el("p", "mx-view__text", l.v));
      }
      lines.appendChild(li);
    });
    if (lines.childNodes.length) wrap.appendChild(lines);
    else if (opts.emptyText !== false) wrap.appendChild(el("p", "mx-view__empty", opts.emptyText || "No solution written yet."));
    if (opts.final !== false && v.final && String(v.final.latex || "").replace(/\\placeholder\{[^}]*\}|\s/g, "")) {
      var fin = el("div", "mx-view__final");
      fin.appendChild(el("span", "mx-view__final-label", "Final answer"));
      var val = el("span", "mx-view__final-value");
      val.appendChild(math(v.final.latex));
      if (v.final.unit) val.appendChild(el("span", "mx-view__unit", v.final.unit));
      fin.appendChild(val);
      wrap.appendChild(fin);
    }
    return wrap;
  }

  ExamApp.mathRender = Object.freeze({
    available: available,
    sanitize: sanitize,
    problems: problems,
    math: math,
    solution: solution
  });
})(window.ExamApp = window.ExamApp || {});
