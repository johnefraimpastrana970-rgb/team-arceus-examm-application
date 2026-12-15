/* ==========================================================================
   Math answer checking — explainable SUGGESTIONS for the teacher, never a
   final grade on its own.

   - parse(latex)                 LaTeX subset → expression tree (no eval)
   - evaluate(latex, vars)        number (NaN when undefined)
   - equivalent(a, b, opts)       are two expressions equal? (numeric
                                  sampling with a fixed seed, so the same
                                  inputs always give the same verdict)
   - parseUnit / convertUnit      SI + common engineering units
   - checkFinal(final, key)       compare a student's final answer with the
                                  teacher's accepted answers, unit and
                                  tolerance; returns a status + reasons

   What it does NOT do: symbolic algebra, complex numbers, ± answers,
   inequalities or sets. Those come back as status "review" so a teacher
   decides — they are never silently marked wrong.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  /* ---------------------------------------------------------------------
     Tokenizer
     --------------------------------------------------------------------- */
  var UNICODE = { "−": "-", "–": "-", "×": "\\times ", "·": "\\cdot ", "⋅": "\\cdot ", "÷": "\\div ", "π": "\\pi ", "θ": "\\theta ",
    "√": "\\sqrt ", "∞": "\\infty ", "°": "\\degree " };

  var GREEK = ["alpha", "beta", "gamma", "delta", "Delta", "epsilon", "varepsilon", "theta", "vartheta", "lambda", "mu", "rho", "sigma",
    "tau", "phi", "varphi", "omega", "Omega", "Gamma", "Theta", "Lambda", "Sigma", "Phi", "Psi", "psi", "chi", "eta", "zeta", "kappa", "nu", "xi"];

  var FUNCS = { sin: "sin", cos: "cos", tan: "tan", csc: "csc", sec: "sec", cot: "cot", arcsin: "asin", arccos: "acos", arctan: "atan",
    sinh: "sinh", cosh: "cosh", tanh: "tanh", ln: "ln", log: "log", exp: "exp", det: null, lim: null };

  function CheckError(code, message) { this.code = code; this.message = message; }
  CheckError.prototype = Object.create(Error.prototype);
  CheckError.prototype.constructor = CheckError;
  CheckError.prototype.name = "CheckError";

  function tokenize(src) {
    var s = String(src || "");
    s = s.replace(/[−–×·⋅÷πθ√∞°]/g, function (c) { return UNICODE[c] || c; });
    var out = [], i = 0;
    while (i < s.length) {
      var c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/[0-9.]/.test(c)) {
        var m = s.slice(i).match(/^(\d+\.?\d*|\.\d+)/);
        if (!m) throw new CheckError("SYNTAX", "Unexpected “" + c + "”.");
        out.push({ t: "num", v: m[1] });
        i += m[1].length;
        continue;
      }
      if (/[A-Za-z]/.test(c)) { out.push({ t: "id", v: c }); i++; continue; }
      if (c === "\\") {
        var cm = s.slice(i + 1).match(/^([A-Za-z]+|.)/);
        if (!cm) throw new CheckError("SYNTAX", "Stray backslash.");
        i += 1 + cm[1].length;
        var name = cm[1];
        if (/^[,;:! ]$/.test(name) || name === "quad" || name === "qquad" || name === "mleft" || name === "mright") {
          if (name === "mleft") out.push({ t: "cmd", v: "left" });
          else if (name === "mright") out.push({ t: "cmd", v: "right" });
          continue;
        }
        if (name === "{" || name === "}") { out.push({ t: "op", v: name === "{" ? "(" : ")" }); continue; }
        if (name === "%") { out.push({ t: "op", v: "%" }); continue; }
        out.push({ t: "cmd", v: name });
        /* \left. \right| \left( : the delimiter right after is one token */
        if ((name === "left" || name === "right") && i < s.length && s[i] !== "\\") {
          while (/\s/.test(s[i] || "")) i++;
          out.push({ t: "op", v: s[i] });
          i++;
        }
        continue;
      }
      if ("+-*/^_=!|()[]{},'<>%".indexOf(c) !== -1) { out.push({ t: "op", v: c }); i++; continue; }
      throw new CheckError("SYNTAX", "Unexpected “" + c + "”.");
    }
    return out;
  }

  /* ---------------------------------------------------------------------
     Parser (recursive descent) → tree
       {n:"num",v} {n:"var",name} {n:"const",name} {n:"bin",op,a,b}
       {n:"neg",a} {n:"fn",f,a} {n:"pow",a,b} {n:"fact",a} {n:"abs",a}
       {n:"root",a,k} {n:"binom",a,b}
     --------------------------------------------------------------------- */
  function Parser(tokens) { this.tk = tokens; this.i = 0; this.absDepth = 0; }
  Parser.prototype.peek = function () { return this.tk[this.i]; };
  Parser.prototype.next = function () { return this.tk[this.i++]; };
  Parser.prototype.isOp = function (v) { var t = this.peek(); return !!t && t.t === "op" && t.v === v; };
  Parser.prototype.isCmd = function (v) { var t = this.peek(); return !!t && t.t === "cmd" && t.v === v; };
  Parser.prototype.expectOp = function (v) {
    if (!this.isOp(v)) throw new CheckError("SYNTAX", "Expected “" + v + "”.");
    this.i++;
  };

  Parser.prototype.parseAll = function () {
    var e = this.expr();
    if (this.i < this.tk.length) {
      var t = this.peek();
      if (t.t === "op" && t.v === "=") throw new CheckError("RELATION", "Contains “=”.");
      if (t.t === "op" && (t.v === "<" || t.v === ">")) throw new CheckError("UNSUPPORTED", "Inequalities are checked by the teacher.");
      if (t.t === "cmd" && /^(le|ge|leq|geq|ne|neq|lt|gt)$/.test(t.v)) throw new CheckError("UNSUPPORTED", "Inequalities are checked by the teacher.");
      if (t.t === "cmd" && t.v === "pm") throw new CheckError("UNSUPPORTED", "± answers are checked by the teacher.");
      throw new CheckError("SYNTAX", "Couldn't read the part after “" + (this.tk[this.i - 1] ? this.tk[this.i - 1].v : "") + "”.");
    }
    return e;
  };

  Parser.prototype.expr = function () {
    var a = this.term();
    while (this.isOp("+") || this.isOp("-")) {
      var op = this.next().v;
      a = { n: "bin", op: op, a: a, b: this.term() };
    }
    return a;
  };

  Parser.prototype.startsFactor = function () {
    var t = this.peek();
    if (!t) return false;
    if (t.t === "num" || t.t === "id") return true;
    if (t.t === "op") return t.v === "(" || t.v === "[" || t.v === "{" || (t.v === "|" && this.absDepth === 0);
    if (t.t === "cmd") return t.v !== "right" && t.v !== "cdot" && t.v !== "times" && t.v !== "div" && t.v !== "pm" &&
      !/^(le|ge|leq|geq|ne|neq|to|approx)$/.test(t.v);
    return false;
  };

  Parser.prototype.term = function () {
    var a = this.unary();
    for (;;) {
      if (this.isOp("*") || this.isCmd("cdot") || this.isCmd("times")) { this.i++; a = { n: "bin", op: "*", a: a, b: this.unary() }; continue; }
      if (this.isOp("/") || this.isCmd("div")) { this.i++; a = { n: "bin", op: "/", a: a, b: this.unary() }; continue; }
      if (this.startsFactor()) { a = { n: "bin", op: "*", a: a, b: this.postfix() }; continue; }
      return a;
    }
  };

  Parser.prototype.unary = function () {
    if (this.isOp("-")) { this.i++; return { n: "neg", a: this.unary() }; }
    if (this.isOp("+")) { this.i++; return this.unary(); }
    return this.postfix();
  };

  /* argument of ^, _, \frac: {group} or a single token */
  Parser.prototype.arg = function () {
    if (this.isOp("{") || this.isOp("(")) {
      var close = this.isOp("{") ? "}" : ")";
      this.i++;
      var saved = this.absDepth; this.absDepth = 0;
      var e = this.expr();
      this.absDepth = saved;
      if (close === "}" && this.isOp(")")) this.i++; /* "\{" tokenized as "(" */
      else this.expectOp(close);
      return e;
    }
    var t = this.next();
    if (!t) throw new CheckError("SYNTAX", "Something is missing at the end.");
    if (t.t === "num") {
      /* \frac12 = \frac{1}{2}: a bare argument is ONE character */
      if (t.v.length > 1) { var first = t.v.charAt(0); t.v = t.v.slice(1); this.i--; return { n: "num", v: parseFloat(first) }; }
      return { n: "num", v: parseFloat(t.v) };
    }
    if (t.t === "id") return { n: "var", name: t.v };
    if (t.t === "cmd") { this.i--; return this.primary(); }
    if (t.t === "op" && t.v === "-") return { n: "neg", a: this.arg() };
    throw new CheckError("SYNTAX", "Something is missing after “^” or “_”.");
  };

  Parser.prototype.postfix = function () {
    var a = this.primary();
    for (;;) {
      if (this.isOp("^")) {
        this.i++;
        var b = this.argSplitNumber();
        a = { n: "pow", a: a, b: b };
        continue;
      }
      if (this.isOp("!")) { this.i++; a = { n: "fact", a: a }; continue; }
      if (this.isOp("%")) { this.i++; a = { n: "bin", op: "*", a: a, b: { n: "num", v: 0.01 } }; continue; }
      if (this.isCmd("degree") || this.isCmd("circ")) { this.i++; a = { n: "bin", op: "*", a: a, b: { n: "const", name: "deg" } }; continue; }
      if (this.isOp("'") || this.isCmd("prime")) throw new CheckError("UNSUPPORTED", "Derivative notation is checked by the teacher.");
      return a;
    }
  };

  /* x^23 without braces means x^2 · 3 in LaTeX: keep only the first digit. */
  Parser.prototype.argSplitNumber = function () {
    var t = this.peek();
    if (t && t.t === "num" && t.v.length > 1) {
      var first = t.v.charAt(0), rest = t.v.slice(1);
      t.v = rest;
      return { n: "num", v: parseFloat(first) };
    }
    return this.arg();
  };

  Parser.prototype.subscriptName = function () {
    /* x_1, x_{12}, v_{max}: part of the variable name */
    this.i++;
    var name = "";
    if (this.isOp("{")) {
      this.i++;
      while (this.peek() && !this.isOp("}")) { var t = this.next(); name += t.t === "cmd" ? t.v : t.v; }
      this.expectOp("}");
    } else {
      var t2 = this.next();
      if (!t2) throw new CheckError("SYNTAX", "Something is missing after “_”.");
      name = t2.v;
      if (t2.t === "num" && t2.v.length > 1) { name = t2.v.charAt(0); this.tk.splice(this.i, 0, { t: "num", v: t2.v.slice(1) }); }
    }
    return name;
  };

  Parser.prototype.primary = function () {
    var t = this.next();
    if (!t) throw new CheckError("SYNTAX", "Something is missing at the end.");
    if (t.t === "num") {
      if (t.v === ".") throw new CheckError("SYNTAX", "A lone decimal point.");
      return { n: "num", v: parseFloat(t.v), raw: t.v };
    }
    if (t.t === "id") {
      var name = t.v;
      if (this.isOp("_")) name += "_" + this.subscriptName();
      if (name === "e") return { n: "const", name: "e" };
      return { n: "var", name: name };
    }
    if (t.t === "op") {
      if (t.v === "(" || t.v === "[" || t.v === "{") {
        var close = t.v === "(" ? ")" : t.v === "[" ? "]" : "}";
        var saved = this.absDepth; this.absDepth = 0;
        var e = this.expr();
        this.absDepth = saved;
        if (this.isOp(close) || (close === "}" && this.isOp(")"))) this.i++;
        else throw new CheckError("SYNTAX", "A bracket isn't closed.");
        return e;
      }
      if (t.v === "|") {
        this.absDepth++;
        var inner = this.expr();
        this.absDepth--;
        this.expectOp("|");
        return { n: "abs", a: inner };
      }
      throw new CheckError("SYNTAX", "Unexpected “" + t.v + "”.");
    }
    /* commands */
    var c = t.v;
    if (c === "left") return this.leftGroup();
    if (c === "frac" || c === "dfrac" || c === "tfrac") { var num = this.arg(); var den = this.arg(); return { n: "bin", op: "/", a: num, b: den }; }
    if (c === "binom") { var bn = this.arg(); var bk = this.arg(); return { n: "binom", a: bn, b: bk }; }
    if (c === "sqrt") {
      var k = null;
      if (this.isOp("[")) { this.i++; k = this.expr(); this.expectOp("]"); }
      return { n: "root", a: this.arg(), k: k };
    }
    if (c === "pi") return { n: "const", name: "pi" };
    if (c === "exponentialE") return { n: "const", name: "e" };
    if (c === "infty") throw new CheckError("UNSUPPORTED", "Infinity is checked by the teacher.");
    if (c === "placeholder") { if (this.isOp("[")) { while (this.peek() && !this.isOp("]")) this.i++; this.i++; } this.arg(); throw new CheckError("EMPTY_BOX", "There is an empty box to fill in."); }
    if (c === "mathrm" || c === "text" || c === "textrm" || c === "operatorname") {
      var word = this.rawGroup();
      if (c === "operatorname" && FUNCS[word] !== undefined && FUNCS[word]) return this.func(FUNCS[word]);
      throw new CheckError("UNIT_IN_VALUE", "Text “" + word + "” inside the value.");
    }
    if (GREEK.indexOf(c) !== -1) {
      var g = c;
      if (this.isOp("_")) g += "_" + this.subscriptName();
      return { n: "var", name: g };
    }
    if (Object.prototype.hasOwnProperty.call(FUNCS, c) && FUNCS[c]) return this.func(FUNCS[c]);
    throw new CheckError("UNSUPPORTED", "\\" + c + " can't be checked automatically.");
  };

  Parser.prototype.rawGroup = function () {
    if (!this.isOp("{")) { var t = this.next(); return t ? t.v : ""; }
    this.i++;
    var s = "";
    while (this.peek() && !this.isOp("}")) s += this.next().v;
    this.expectOp("}");
    return s;
  };

  Parser.prototype.leftGroup = function () {
    var open = this.next();
    var kind = !open ? "" : open.t === "op" ? open.v : open.v; /* "(", "[", "|", "lbrace", "vert", "lvert", "." */
    var saved = this.absDepth; this.absDepth = 0;
    var e = this.expr();
    this.absDepth = saved;
    if (!this.isCmd("right")) throw new CheckError("SYNTAX", "A bracket isn't closed.");
    this.i++;
    var close = this.next();
    if (!close) throw new CheckError("SYNTAX", "A bracket isn't closed.");
    if (kind === "|" || kind === "vert" || kind === "lvert") return { n: "abs", a: e };
    if (kind === "." ) {
      if (this.isOp("_")) throw new CheckError("UNSUPPORTED", "Evaluation bars are checked by the teacher.");
    }
    return e;
  };

  Parser.prototype.func = function (f) {
    var power = null;
    if (this.isOp("^")) { this.i++; power = this.arg(); }
    var base = null;
    if (f === "log" && this.isOp("_")) { this.i++; base = this.arg(); }
    var a;
    if (this.isOp("(") || this.isCmd("left") || this.isOp("{")) a = this.postfix();
    else {
      /* \sin 2x → sin(2x): implicit product of factors, no explicit operators */
      a = this.postfix();
      while (this.startsFactor() && !(this.peek().t === "cmd" && FUNCS[this.peek().v])) a = { n: "bin", op: "*", a: a, b: this.postfix() };
    }
    var node = { n: "fn", f: f, a: a, base: base };
    if (power) {
      if (power.n === "neg" && power.a.n === "num" && power.a.v === 1 && /^(sin|cos|tan)$/.test(f)) node.f = "a" + f;
      else node = { n: "pow", a: node, b: power };
    }
    return node;
  };

  function parse(latex) {
    var tokens = tokenize(latex);
    if (!tokens.length) throw new CheckError("EMPTY", "Nothing to check.");
    return new Parser(tokens).parseAll();
  }

  /* ---------------------------------------------------------------------
     Evaluation
     --------------------------------------------------------------------- */
  function factorial(n) {
    if (n < 0 || Math.floor(n) !== n || n > 170) return NaN;
    var r = 1;
    for (var i = 2; i <= n; i++) r *= i;
    return r;
  }

  function ev(node, env) {
    switch (node.n) {
      case "num": return node.v;
      case "const": return node.name === "pi" ? Math.PI : node.name === "e" ? Math.E : node.name === "deg" ? Math.PI / 180 : NaN;
      case "var": return Object.prototype.hasOwnProperty.call(env, node.name) ? env[node.name] : NaN;
      case "neg": return -ev(node.a, env);
      case "abs": return Math.abs(ev(node.a, env));
      case "fact": return factorial(ev(node.a, env));
      case "pow": {
        var b = ev(node.a, env), x = ev(node.b, env);
        if (b < 0 && Math.floor(x) !== x) return NaN;
        return Math.pow(b, x);
      }
      case "root": {
        var v = ev(node.a, env), k = node.k ? ev(node.k, env) : 2;
        if (v < 0) return (Math.floor(k) === k && k % 2 === 1) ? -Math.pow(-v, 1 / k) : NaN;
        return Math.pow(v, 1 / k);
      }
      case "binom": {
        var n = ev(node.a, env), r = ev(node.b, env);
        return factorial(n) / (factorial(r) * factorial(n - r));
      }
      case "bin": {
        var l = ev(node.a, env), rr = ev(node.b, env);
        if (node.op === "+") return l + rr;
        if (node.op === "-") return l - rr;
        if (node.op === "*") return l * rr;
        if (node.op === "/") return rr === 0 ? NaN : l / rr;
        return NaN;
      }
      case "fn": {
        var a = ev(node.a, env);
        switch (node.f) {
          case "sin": return Math.sin(a);
          case "cos": return Math.cos(a);
          case "tan": return Math.abs(Math.cos(a)) < 1e-12 ? NaN : Math.tan(a);
          case "csc": return 1 / Math.sin(a);
          case "sec": return 1 / Math.cos(a);
          case "cot": return 1 / Math.tan(a);
          case "asin": return Math.asin(a);
          case "acos": return Math.acos(a);
          case "atan": return Math.atan(a);
          case "sinh": return Math.sinh(a);
          case "cosh": return Math.cosh(a);
          case "tanh": return Math.tanh(a);
          case "ln": return a > 0 ? Math.log(a) : NaN;
          case "exp": return Math.exp(a);
          case "log": {
            if (!(a > 0)) return NaN;
            if (!node.base) return Math.log10(a);
            var bs = ev(node.base, env);
            return bs > 0 && bs !== 1 ? Math.log(a) / Math.log(bs) : NaN;
          }
        }
        return NaN;
      }
    }
    return NaN;
  }

  function varsOf(node, out) {
    out = out || {};
    if (!node || typeof node !== "object") return out;
    if (node.n === "var") out[node.name] = true;
    ["a", "b", "k", "base"].forEach(function (k) { if (node[k]) varsOf(node[k], out); });
    return out;
  }

  function evaluate(latex, vars) {
    try { return ev(parse(stripAssignment(latex).latex), vars || {}); } catch (e) { return NaN; }
  }

  /* "F = 24.5" / "x = 2 + 1 = 3" → the last right-hand side (when the
     left-hand side is a single variable name or the chain is a computation). */
  function stripAssignment(latex) {
    var s = String(latex || "");
    var depth = 0, cuts = [];
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (c === "{" || c === "(" || c === "[") depth++;
      else if (c === "}" || c === ")" || c === "]") depth--;
      else if (c === "=" && depth === 0) cuts.push(i);
    }
    if (!cuts.length) return { latex: s, lhs: "" };
    var last = cuts[cuts.length - 1];
    var lhs = s.slice(0, cuts[0]).trim();
    return { latex: s.slice(last + 1), lhs: lhs };
  }

  /* ---------------------------------------------------------------------
     Equivalence by deterministic sampling
     --------------------------------------------------------------------- */
  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function close(a, b, tol) {
    if (!isFinite(a) || !isFinite(b)) return false;
    var abs = tol && tol.abs != null ? tol.abs : 0;
    var rel = tol && tol.rel != null ? tol.rel : 1e-9;
    return Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)), 1e-12);
  }

  /* opts: { tolerance:{abs,rel}, domain:{ x:[min,max] }, samples } */
  function equivalentTrees(ta, tb, opts) {
    opts = opts || {};
    var vars = Object.keys(Object.assign(varsOf(ta), varsOf(tb))).sort();
    if (!vars.length) {
      var x = ev(ta, {}), y = ev(tb, {});
      if (!isFinite(x) || !isFinite(y)) return { equal: false, kind: "undefined", detail: "One of the values is undefined." };
      return { equal: close(x, y, opts.tolerance), kind: "number", a: x, b: y };
    }
    var rnd = mulberry32(20261211);
    var n = opts.samples || 24, agree = 0, domainOnly = 0;
    for (var i = 0; i < n * 3 && agree + domainOnly < n; i++) {
      var env = {};
      vars.forEach(function (v) {
        var d = opts.domain && opts.domain[v];
        var lo = d ? d[0] : -3, hi = d ? d[1] : 3;
        var val = lo + (hi - lo) * rnd();
        if (!d && Math.abs(val) < 0.15) val += 0.37;
        env[v] = val;
      });
      var p = ev(ta, env), q = ev(tb, env);
      var fp = isFinite(p), fq = isFinite(q);
      if (!fp && !fq) continue;
      if (fp !== fq) { domainOnly++; continue; }
      if (!close(p, q, opts.tolerance || { rel: 1e-7 })) {
        return { equal: false, kind: "expression", vars: vars, at: env, a: p, b: q };
      }
      agree++;
    }
    if (agree < 6) return { equal: false, kind: "undetermined", vars: vars, detail: "Too few points where both are defined." };
    if (domainOnly) return { equal: true, kind: "expression", vars: vars, domainDiffers: true };
    return { equal: true, kind: "expression", vars: vars };
  }

  function equivalent(a, b, opts) {
    try {
      return equivalentTrees(parse(stripAssignment(a).latex), parse(stripAssignment(b).latex), opts);
    } catch (e) {
      return { equal: false, kind: "error", code: e.code || "SYNTAX", detail: e.message || String(e) };
    }
  }

  /* ---------------------------------------------------------------------
     Units:  dimension vector [m, kg, s, A, K, mol, cd] + scale (+ offset)
     --------------------------------------------------------------------- */
  function U(dims, f, off) { return { d: dims, f: f, off: off || 0 }; }
  var D = {
    one: [0, 0, 0, 0, 0, 0, 0], m: [1, 0, 0, 0, 0, 0, 0], kg: [0, 1, 0, 0, 0, 0, 0], s: [0, 0, 1, 0, 0, 0, 0], A: [0, 0, 0, 1, 0, 0, 0],
    K: [0, 0, 0, 0, 1, 0, 0], mol: [0, 0, 0, 0, 0, 1, 0], cd: [0, 0, 0, 0, 0, 0, 1]
  };
  function dd() { /* multiply dims: dd([dims, power], ...) */
    var out = [0, 0, 0, 0, 0, 0, 0];
    for (var i = 0; i < arguments.length; i++) {
      var pair = arguments[i];
      for (var j = 0; j < 7; j++) out[j] += pair[0][j] * pair[1];
    }
    return out;
  }
  var N_ = dd([D.kg, 1], [D.m, 1], [D.s, -2]);
  var J_ = dd([N_, 1], [D.m, 1]);
  var W_ = dd([J_, 1], [D.s, -1]);
  var C_ = dd([D.A, 1], [D.s, 1]);
  var V_ = dd([W_, 1], [D.A, -1]);
  var UNITS = {
    m: U(D.m, 1), g: U(D.kg, 1e-3), s: U(D.s, 1), A: U(D.A, 1), K: U(D.K, 1), mol: U(D.mol, 1), cd: U(D.cd, 1),
    N: U(N_, 1), J: U(J_, 1), W: U(W_, 1), Pa: U(dd([N_, 1], [D.m, -2]), 1), Hz: U(dd([D.s, -1]), 1),
    C: U(C_, 1), V: U(V_, 1), "Ω": U(dd([V_, 1], [D.A, -1]), 1), ohm: U(dd([V_, 1], [D.A, -1]), 1),
    F: U(dd([C_, 1], [V_, -1]), 1), H: U(dd([V_, 1], [D.s, 1], [D.A, -1]), 1), S: U(dd([D.A, 1], [V_, -1]), 1),
    Wb: U(dd([V_, 1], [D.s, 1]), 1), T: U(dd([V_, 1], [D.s, 1], [D.m, -2]), 1),
    L: U(dd([D.m, 3]), 1e-3), min: U(D.s, 60), h: U(D.s, 3600), hr: U(D.s, 3600), Wh: U(J_, 3600),
    rad: U(D.one, 1), deg: U(D.one, Math.PI / 180), "°": U(D.one, Math.PI / 180), rpm: U(dd([D.s, -1]), 2 * Math.PI / 60),
    "°C": U(D.K, 1, 273.15), degC: U(D.K, 1, 273.15), "°F": U(D.K, 5 / 9, 459.67 * 5 / 9),
    atm: U(dd([N_, 1], [D.m, -2]), 101325), bar: U(dd([N_, 1], [D.m, -2]), 1e5), psi: U(dd([N_, 1], [D.m, -2]), 6894.757),
    ft: U(D.m, 0.3048), "in": U(D.m, 0.0254), lbf: U(N_, 4.448222), lb: U(D.kg, 0.45359237), cal: U(J_, 4.184), eV: U(J_, 1.602176634e-19)
  };
  var PREFIX = { Y: 1e24, Z: 1e21, E: 1e18, P: 1e15, T: 1e12, G: 1e9, M: 1e6, k: 1e3, h: 1e2, da: 1e1, d: 1e-1, c: 1e-2, m: 1e-3,
    "μ": 1e-6, "µ": 1e-6, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };
  var SUP = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-" };

  function lookupSymbol(name) {
    if (Object.prototype.hasOwnProperty.call(UNITS, name)) return UNITS[name];
    for (var p in PREFIX) {
      if (name.length > p.length && name.indexOf(p) === 0) {
        var base = name.slice(p.length);
        if (Object.prototype.hasOwnProperty.call(UNITS, base) && !UNITS[base].off && base !== "°") {
          return U(UNITS[base].d, UNITS[base].f * PREFIX[p]);
        }
      }
    }
    return null;
  }

  /* "kN·m", "m/s^2", "kg m s⁻²", "N/m²", "kΩ" → {d, f, off} or throws */
  function parseUnit(text) {
    var s = String(text || "").trim();
    if (!s) return null;
    s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, function (m) { return "^" + m.split("").map(function (c) { return SUP[c]; }).join(""); })
      .replace(/\\mathrm\{([^}]*)\}/g, "$1").replace(/\\Omega/g, "Ω").replace(/\\mu/g, "μ").replace(/\\degree/g, "°")
      .replace(/[{}()\\]/g, " ").replace(/[·⋅*]/g, " ").replace(/(\w)\.(?=[A-Za-zΩμ°])/g, "$1 ");
    var whole = Object.prototype.hasOwnProperty.call(UNITS, s.trim()) ? UNITS[s.trim()] : null;
    if (whole && whole.off) return whole; /* °C, °F: only on their own */
    var parts = s.split("/");
    var dims = [0, 0, 0, 0, 0, 0, 0], f = 1;
    parts.forEach(function (part, idx) {
      var sign = idx === 0 ? 1 : -1;
      part.trim().split(/\s+/).filter(Boolean).forEach(function (tok) {
        var m = tok.match(/^(.+?)(?:\^?(-?\d+))?$/);
        var name = m[1], pow = m[2] ? parseInt(m[2], 10) : 1;
        if (/\^$/.test(name)) name = name.slice(0, -1);
        var u = lookupSymbol(name);
        if (!u) throw new CheckError("UNKNOWN_UNIT", "Unknown unit “" + name + "”.");
        if (u.off) throw new CheckError("UNIT_COMPOUND", "°C and °F can't be combined with other units.");
        for (var j = 0; j < 7; j++) dims[j] += u.d[j] * pow * sign;
        f *= Math.pow(u.f, pow * sign);
      });
    });
    return U(dims, f);
  }

  function sameDims(a, b) { for (var i = 0; i < 7; i++) if (a.d[i] !== b.d[i]) return false; return true; }

  /* value in unit `from` → value in unit `to` */
  function convertUnit(value, from, to) {
    var a = parseUnit(from), b = parseUnit(to);
    if (!a || !b) throw new CheckError("UNIT_MISSING", "A unit is missing.");
    if (!sameDims(a, b)) throw new CheckError("UNIT_MISMATCH", "“" + from + "” can't be converted to “" + to + "”.");
    var si = value * a.f + a.off;
    return (si - b.off) / b.f;
  }

  /* ---------------------------------------------------------------------
     Significant figures of a typed number ("0.00450" → 3, "1200" → 2+)
     --------------------------------------------------------------------- */
  function sigFigs(raw) {
    var s = String(raw || "").replace(/^[-+]/, "");
    if (!/^\d*\.?\d*$/.test(s) || !/\d/.test(s)) return null;
    if (s.indexOf(".") !== -1) {
      var digits = s.replace(".", "").replace(/^0+/, "");
      return digits.length || 1;
    }
    var t = s.replace(/^0+/, "");
    return t.replace(/0+$/, "").length || 1;
  }

  /* ---------------------------------------------------------------------
     Final answer check
       final: { latex, unit }
       key:   { answers: [latex, ...],   // expected + accepted variants
                unit: "N",               // expected unit ("" = none)
                unitRequired: true,
                tolerance: { abs, rel }, // rel 0.01 = 1 %
                sigFigs: 3,              // optional, warning only
                domain: { x: [0, 10] } } // optional, for expressions
     → { status: "correct"|"incorrect"|"review"|"blank",
         valueCorrect, unitCorrect, matched, reasons: [..] }
     --------------------------------------------------------------------- */
  function checkFinal(final, key) {
    final = final || {}; key = key || {};
    var reasons = [];
    var latex = String(final.latex || "");
    var unit = String(final.unit || "").trim();
    if (ExamApp.mathAnswer && ExamApp.mathAnswer.isBlankLatex(latex)) return { status: "blank", valueCorrect: false, unitCorrect: false, matched: -1, reasons: ["No final answer was given."] };

    /* a unit typed inside the value: "24.5\,\mathrm{N}" */
    var tail = latex.match(/(?:\\[,;: ]|\s)*((?:\\mathrm\{[^}]*\}|\\degree|\\Omega|\^\{?-?\d\}?|\/|\\cdot)+)\s*$/);
    var angleOnly = tail && /^\\degree$/.test(tail[1].trim()) && !String(key.unit || "").trim();
    if (tail && !angleOnly && /\\mathrm|\\degree|\\Omega/.test(tail[1])) {
      var inside = tail[1].replace(/\\mathrm\{([^}]*)\}/g, "$1").replace(/\\degree/g, "°").replace(/\\Omega/g, "Ω").replace(/\\cdot/g, "·").replace(/[{}]/g, "");
      latex = latex.slice(0, tail.index);
      if (!unit) unit = inside;
      else if (inside !== unit) reasons.push("Two different units were written (“" + inside + "” and “" + unit + "”); the unit field was used.");
    }

    var expectUnit = String(key.unit || "").trim();
    var factorFn = function (v) { return v; };
    var unitCorrect = true;
    if (expectUnit) {
      if (!unit) {
        if (key.unitRequired) { unitCorrect = false; reasons.push("Unit missing (expected " + expectUnit + ")."); }
        else reasons.push("No unit given; " + expectUnit + " was assumed.");
      } else {
        try {
          convertUnit(1, unit, expectUnit);
          if (unit !== expectUnit) reasons.push("Converted from " + unit + " to " + expectUnit + ".");
          factorFn = function (v) { return convertUnit(v, unit, expectUnit); };
        } catch (e) {
          unitCorrect = false;
          reasons.push(e.message || "The unit doesn't match.");
        }
      }
    } else if (unit) {
      reasons.push("A unit (" + unit + ") was given but none is expected.");
    }

    var studentTree;
    var stripped = stripAssignment(latex);
    try { studentTree = parse(stripped.latex); }
    catch (e) {
      reasons.unshift("Couldn't check automatically: " + (e.message || "the answer couldn't be read") + " A teacher will review it.");
      return { status: "review", valueCorrect: null, unitCorrect: unitCorrect, matched: -1, reasons: reasons };
    }

    var answers = (key.answers || []).filter(function (a) { return String(a || "").trim(); });
    if (!answers.length) return { status: "review", valueCorrect: null, unitCorrect: unitCorrect, matched: -1, reasons: ["No expected answer is set; a teacher will review it."].concat(reasons) };

    var studentVars = Object.keys(varsOf(studentTree));
    var tol = key.tolerance || {};
    var anyReview = null;
    for (var i = 0; i < answers.length; i++) {
      var keyTree;
      try { keyTree = parse(stripAssignment(answers[i]).latex); } catch (e) { continue; }
      var keyVars = Object.keys(varsOf(keyTree));
      if (!keyVars.length && !studentVars.length) {
        var sv = ev(studentTree, {}), kv = ev(keyTree, {});
        var converted = sv;
        try { converted = unitCorrect ? factorFn(sv) : sv; } catch (e2) { converted = sv; }
        var ok = close(converted, kv, { abs: tol.abs != null ? tol.abs : 0, rel: tol.rel != null ? tol.rel : 1e-6 });
        if (ok) {
          var why = ["Matches " + (i === 0 ? "the expected answer" : "accepted answer " + (i + 1)) + (tol.rel || tol.abs ? " within the tolerance" : "") + "."];
          if (key.sigFigs) {
            var sf = sigFigs(stripped.latex.trim());
            if (sf != null && sf !== key.sigFigs) why.push("Given to " + sf + " significant figure" + (sf === 1 ? "" : "s") + "; " + key.sigFigs + " expected.");
          }
          return { status: unitCorrect ? "correct" : "incorrect", valueCorrect: true, unitCorrect: unitCorrect, matched: i, value: converted, expected: kv, reasons: why.concat(reasons) };
        }
        continue;
      }
      var r = equivalentTrees(studentTree, keyTree, { tolerance: { rel: 1e-7 }, domain: key.domain });
      if (r.equal) {
        var w = ["Equivalent to " + (i === 0 ? "the expected answer" : "accepted answer " + (i + 1)) + " (checked at sample values of " + r.vars.join(", ") + ")."];
        if (r.domainDiffers) { w.push("They differ where one side is undefined; a teacher should confirm."); anyReview = { matched: i, reasons: w }; continue; }
        return { status: unitCorrect ? "correct" : "incorrect", valueCorrect: true, unitCorrect: unitCorrect, matched: i, reasons: w.concat(reasons) };
      }
      if (r.kind === "undetermined") anyReview = anyReview || { matched: -1, reasons: ["Couldn't decide automatically (the expression is undefined at most sample values)."] };
    }
    if (anyReview) return { status: "review", valueCorrect: null, unitCorrect: unitCorrect, matched: anyReview.matched, reasons: anyReview.reasons.concat(reasons) };
    return { status: "incorrect", valueCorrect: false, unitCorrect: unitCorrect, matched: -1, reasons: ["Doesn't match the expected answer" + (answers.length > 1 ? " or any accepted variant" : "") + "."].concat(reasons) };
  }

  ExamApp.mathCheck = Object.freeze({
    parse: parse,
    evaluate: evaluate,
    equivalent: equivalent,
    parseUnit: parseUnit,
    convertUnit: convertUnit,
    sigFigs: sigFigs,
    checkFinal: checkFinal,
    stripAssignment: stripAssignment
  });
})(window.ExamApp = window.ExamApp || {});
