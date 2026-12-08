/* ==========================================================================
   Examination tools — scientific calculator and formula reference.

   The exam page mounts ONLY the tools the server lists for that exam
   (attempt.tools). The calculator uses its own parser (no eval/Function):
   numbers, + − × ÷ ^ ( ), unary minus, %, factorial (!), constants π and e,
   functions sin cos tan asin acos atan sqrt cbrt ln log abs exp.

   ExamApp.examTools.evaluate("2^3 + sqrt(16)", { deg: true }) -> 12
   ExamApp.examTools.mountCalculator(container)
   ExamApp.examTools.mountFormulas(container, formulas)
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var CUI = ExamApp.classroomUI;
  var el = CUI.el;

  /* ---- safe expression evaluator ----------------------------------------- */

  var FUNCS = {
    sin: 1, cos: 1, tan: 1, asin: 1, acos: 1, atan: 1, sqrt: 1, cbrt: 1, ln: 1, log: 1, abs: 1, exp: 1,
  };

  function tokenize(src) {
    var s = String(src).replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/π/g, "pi").replace(/√/g, "sqrt");
    var out = [], i = 0;
    while (i < s.length) {
      var c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      var num = s.slice(i).match(/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i);
      if (num) { out.push({ t: "num", v: parseFloat(num[0]) }); i += num[0].length; continue; }
      var id = s.slice(i).match(/^[a-z]+/i);
      if (id) {
        var w = id[0].toLowerCase();
        if (w === "pi") out.push({ t: "num", v: Math.PI });
        else if (w === "e") out.push({ t: "num", v: Math.E });
        else if (w === "ans") out.push({ t: "ans" });
        else if (FUNCS[w]) out.push({ t: "fn", v: w });
        else throw new Error("Unknown name “" + id[0] + "”");
        i += id[0].length; continue;
      }
      if ("+-*/^()!%".indexOf(c) !== -1) { out.push({ t: "op", v: c }); i++; continue; }
      throw new Error("Unexpected “" + c + "”");
    }
    return out;
  }

  /* Recursive descent: expr = term (('+'|'-') term)* ; term = unary (('*'|'/') unary | implicit)* ;
     unary = ('-'|'+') unary | power ; power = postfix ('^' unary)? ; postfix = primary ('!'|'%')* */
  function evaluate(src, opts) {
    opts = opts || {};
    var toks = tokenize(src), p = 0;
    if (!toks.length) throw new Error("Enter an expression");
    var deg = !!opts.deg;
    var ang = function (x) { return deg ? x * Math.PI / 180 : x; };
    var inv = function (x) { return deg ? x * 180 / Math.PI : x; };
    function peek() { return toks[p]; }
    function isOp(v) { var t = peek(); return t && t.t === "op" && t.v === v; }
    function expect(v) { if (!isOp(v)) throw new Error("Missing “" + v + "”"); p++; }

    function expr() {
      var v = term();
      while (isOp("+") || isOp("-")) { var o = toks[p++].v; var r = term(); v = o === "+" ? v + r : v - r; }
      return v;
    }
    function term() {
      var v = unary();
      for (;;) {
        if (isOp("*") || isOp("/")) {
          var o = toks[p++].v; var r = unary();
          if (o === "/" && r === 0) throw new Error("Division by zero");
          v = o === "*" ? v * r : v / r;
        } else if (peek() && (peek().t === "num" || peek().t === "fn" || peek().t === "ans" || isOp("("))) {
          v = v * unary();                         // implicit multiplication: 2pi, 3(4)
        } else break;
      }
      return v;
    }
    function unary() {
      if (isOp("-")) { p++; return -unary(); }
      if (isOp("+")) { p++; return unary(); }
      return power();
    }
    function power() {
      var b = postfix();
      if (isOp("^")) { p++; return Math.pow(b, unary()); }
      return b;
    }
    function postfix() {
      var v = primary();
      for (;;) {
        if (isOp("!")) { p++; v = fact(v); }
        else if (isOp("%")) { p++; v = v / 100; }
        else break;
      }
      return v;
    }
    function primary() {
      var t = toks[p++];
      if (!t) throw new Error("Incomplete expression");
      if (t.t === "num") return t.v;
      if (t.t === "ans") { if (typeof opts.ans !== "number") throw new Error("No previous answer"); return opts.ans; }
      if (t.t === "op" && t.v === "(") { var v = expr(); expect(")"); return v; }
      if (t.t === "fn") {
        var a;
        if (isOp("(")) { p++; a = expr(); expect(")"); } else a = power();
        switch (t.v) {
          case "sin": return Math.sin(ang(a));
          case "cos": return Math.cos(ang(a));
          case "tan": return Math.tan(ang(a));
          case "asin": return inv(Math.asin(a));
          case "acos": return inv(Math.acos(a));
          case "atan": return inv(Math.atan(a));
          case "sqrt": if (a < 0) throw new Error("Square root of a negative number"); return Math.sqrt(a);
          case "cbrt": return Math.cbrt(a);
          case "ln": if (a <= 0) throw new Error("ln needs a positive number"); return Math.log(a);
          case "log": if (a <= 0) throw new Error("log needs a positive number"); return Math.log10(a);
          case "abs": return Math.abs(a);
          case "exp": return Math.exp(a);
        }
      }
      throw new Error("Unexpected “" + (t.v || "?") + "”");
    }
    function fact(n) {
      if (n < 0 || Math.floor(n) !== n) throw new Error("Factorial needs a whole number");
      if (n > 170) throw new Error("Number too large");
      var r = 1; for (var i = 2; i <= n; i++) r *= i; return r;
    }

    var v = expr();
    if (p < toks.length) throw new Error("Unexpected “" + (toks[p].v || "") + "”");
    if (!isFinite(v)) throw new Error("Result is not a finite number");
    return v;
  }

  function fmt(v) {
    if (Math.abs(v) < 1e-12) return "0";
    var s = Math.abs(v) >= 1e12 || Math.abs(v) < 1e-6 ? v.toExponential(8) : String(parseFloat(v.toPrecision(12)));
    return s.replace("e+", "e");
  }

  /* ---- calculator UI ------------------------------------------------------- */

  var KEYS = [
    ["sin(", "cos(", "tan(", "π", "e"],
    ["asin(", "acos(", "atan(", "^", "√("],
    ["ln(", "log(", "(", ")", "!"],
    ["7", "8", "9", "÷", "DEL"],
    ["4", "5", "6", "×", "AC"],
    ["1", "2", "3", "−", "Ans"],
    ["0", ".", "%", "+", "="],
  ];

  function mountCalculator(container) {
    var deg = true, ans = null;
    var root = el("div", "calc");
    root.innerHTML =
      '<div class="calc__screen">' +
        '<label class="visually-hidden" for="calc-input">Calculator expression</label>' +
        '<input class="calc__input" id="calc-input" type="text" inputmode="text" autocomplete="off" spellcheck="false" placeholder="e.g. 3*sin(30)">' +
        '<output class="calc__result" for="calc-input" aria-live="polite"></output>' +
      "</div>" +
      '<div class="calc__mode" role="group" aria-label="Angle unit">' +
        '<button type="button" class="calc__mode-btn" data-mode="deg" aria-pressed="true">DEG</button>' +
        '<button type="button" class="calc__mode-btn" data-mode="rad" aria-pressed="false">RAD</button>' +
      "</div>" +
      '<div class="calc__keys"></div>' +
      '<ol class="calc__history" aria-label="Calculation history"></ol>';
    var input = root.querySelector(".calc__input");
    var out = root.querySelector(".calc__result");
    var keys = root.querySelector(".calc__keys");
    var hist = root.querySelector(".calc__history");

    KEYS.forEach(function (rowKeys) {
      rowKeys.forEach(function (k) {
        var b = el("button", "calc__key" + (k === "=" ? " calc__key--eq" : /^[0-9.]$/.test(k) ? " calc__key--num" : ""), k);
        b.type = "button";
        if (k === "DEL") b.setAttribute("aria-label", "Delete last character");
        if (k === "AC") b.setAttribute("aria-label", "Clear all");
        if (k === "√(") b.setAttribute("aria-label", "Square root");
        b.addEventListener("click", function () { press(k); });
        keys.appendChild(b);
      });
    });

    function insert(text) {
      var s = input.selectionStart == null ? input.value.length : input.selectionStart;
      var e = input.selectionEnd == null ? s : input.selectionEnd;
      input.value = input.value.slice(0, s) + text + input.value.slice(e);
      input.setSelectionRange(s + text.length, s + text.length);
      input.focus();
    }

    function compute() {
      try {
        var v = evaluate(input.value, { deg: deg, ans: ans });
        ans = v;
        out.textContent = "= " + fmt(v);
        out.classList.remove("is-error");
        var li = el("li");
        var b = el("button", "calc__hist-btn", input.value + " = " + fmt(v));
        b.type = "button";
        b.title = "Use this result";
        b.addEventListener("click", function () { insert(fmt(v)); });
        li.appendChild(b);
        hist.insertBefore(li, hist.firstChild);
        while (hist.children.length > 5) hist.removeChild(hist.lastChild);
      } catch (err) {
        out.textContent = err.message;
        out.classList.add("is-error");
      }
    }

    function press(k) {
      if (k === "=") return compute();
      if (k === "AC") { input.value = ""; out.textContent = ""; input.focus(); return; }
      if (k === "DEL") {
        var s = input.selectionStart || input.value.length;
        input.value = input.value.slice(0, Math.max(0, s - 1)) + input.value.slice(s);
        input.setSelectionRange(Math.max(0, s - 1), Math.max(0, s - 1));
        input.focus();
        return;
      }
      if (k === "Ans") return insert("Ans");
      insert(k);
    }

    input.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); compute(); } });
    root.querySelectorAll("[data-mode]").forEach(function (b) {
      b.addEventListener("click", function () {
        deg = b.dataset.mode === "deg";
        root.querySelectorAll("[data-mode]").forEach(function (o) { o.setAttribute("aria-pressed", String(o === b)); });
      });
    });

    container.appendChild(root);
    return { focus: function () { input.focus(); } };
  }

  /* ---- formula reference --------------------------------------------------- */

  function mountFormulas(container, formulas) {
    if (!formulas || !formulas.length) {
      container.appendChild(el("p", "text-muted", "No formula sheet was provided for this examination."));
      return;
    }
    var dl = el("dl", "formula-list");
    formulas.forEach(function (f) {
      dl.appendChild(el("dt", null, f.name));
      var dd = el("dd");
      dd.appendChild(CUI.mathNode(f.math, f.name));
      dl.appendChild(dd);
    });
    container.appendChild(dl);
  }

  ExamApp.examTools = Object.freeze({ evaluate: evaluate, format: fmt, mountCalculator: mountCalculator, mountFormulas: mountFormulas });
})(window.ExamApp);
