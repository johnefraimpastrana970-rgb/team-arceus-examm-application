/* ==========================================================================
   Mathematical symbol catalog — the ONLY source of symbols a student can be
   offered. Groups are switched on per assessment (teacher-approved) and
   refined per question; nothing outside this file is ever shown.

   Symbol fields
     id        unique within the catalog
     latex     what is inserted into a math line (MathLive template:
               #0 = current selection, #? = empty box to fill in)
     label     button face (plain text)
     name      accessible name / tooltip title
     desc      one-line explanation for less familiar symbols
     text      character inserted into an explanation (text) line; omit when
               the symbol only makes sense as math (fractions, matrices…)
     shortcut  optional typed shortcut (e.g. "pi" → π) — only active when the
               symbol's group is available
     kw        extra search words

   Adding a symbol: add it here, run `node --test tests/math/`. The tests
   check that ids are unique and that every LaTeX command is known to the
   answer validator (ALWAYS_COMMANDS + the group's own commands).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  function s(id, latex, label, name, desc, extra) {
    var o = { id: id, latex: latex, label: label, name: name, desc: desc || "" };
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }

  var GROUPS = [
    { id: "basic", label: "Basics", desc: "Operations, fractions, powers and roots. Always available.", always: true, symbols: [
      s("plus", "+", "+", "Plus", "", { text: "+" }),
      s("minus", "-", "−", "Minus", "", { text: "−" }),
      s("times", "\\times", "×", "Multiply (times)", "", { text: "×", kw: "multiply" }),
      s("cdot", "\\cdot", "·", "Multiply (dot)", "Centre dot for multiplication.", { text: "·", kw: "multiply" }),
      s("div", "\\div", "÷", "Divide", "", { text: "÷" }),
      s("eq", "=", "=", "Equals", "", { text: "=" }),
      s("paren", "\\left(#0\\right)", "( )", "Parentheses", "Group part of an expression.", { text: "()" }),
      s("frac", "\\frac{#0}{#?}", "a⁄b", "Fraction", "Numerator over denominator.", { kw: "divide over ratio" }),
      s("pow", "#0^{#?}", "xⁿ", "Power (exponent)", "Raise to a power. Shortcut: type ^.", { kw: "exponent squared superscript" }),
      s("sq", "#0^2", "x²", "Squared", "", { text: "²" }),
      s("sub", "#0_{#?}", "xₙ", "Subscript", "Label a variable, e.g. x₁. Shortcut: type _.", { kw: "index" }),
      s("sqrt", "\\sqrt{#0}", "√", "Square root", "", { text: "√", shortcut: "sqrt" }),
      s("sci", "\\times10^{#?}", "×10ⁿ", "Scientific notation", "Multiply by a power of ten.", { kw: "exponent e notation" })
    ] },

    { id: "algebra", label: "Algebra", desc: "Roots, absolute value, inequalities and brackets.", symbols: [
      s("nroot", "\\sqrt[#?]{#0}", "ⁿ√", "n-th root", "Root of any index, e.g. cube root.", { kw: "cube radical" }),
      s("abs", "\\left|#0\\right|", "|x|", "Absolute value", "Distance from zero; always non-negative.", { kw: "modulus" }),
      s("pm", "\\pm", "±", "Plus or minus", "Both the sum and the difference.", { text: "±", shortcut: "+-" }),
      s("lt", "<", "<", "Less than", "", { text: "<" }),
      s("gt", ">", ">", "Greater than", "", { text: ">" }),
      s("le", "\\le", "≤", "Less than or equal to", "", { text: "≤", shortcut: "<=" }),
      s("ge", "\\ge", "≥", "Greater than or equal to", "", { text: "≥", shortcut: ">=" }),
      s("ne", "\\ne", "≠", "Not equal to", "", { text: "≠", shortcut: "!=" }),
      s("approx", "\\approx", "≈", "Approximately equal", "Rounded or estimated value.", { text: "≈" }),
      s("brack", "\\left[#0\\right]", "[ ]", "Square brackets", "", { text: "[]" }),
      s("brace", "\\left\\lbrace#0\\right\\rbrace", "{ }", "Braces", "Sets or grouping.", { text: "{}" }),
      s("therefore", "\\therefore", "∴", "Therefore", "Introduces a conclusion.", { text: "∴" })
    ] },

    { id: "greek", label: "Greek letters", desc: "Letters used for angles, constants and quantities.", symbols: [
      s("alpha", "\\alpha", "α", "alpha", "Often an angle or coefficient.", { text: "α", shortcut: "alpha" }),
      s("beta", "\\beta", "β", "beta", "", { text: "β", shortcut: "beta" }),
      s("gamma", "\\gamma", "γ", "gamma", "", { text: "γ", shortcut: "gamma" }),
      s("delta", "\\delta", "δ", "delta (small)", "A small change.", { text: "δ", shortcut: "delta" }),
      s("Delta", "\\Delta", "Δ", "Delta (capital)", "Change in a quantity, e.g. Δx.", { text: "Δ", kw: "change", shortcut: "Delta" }),
      s("epsilon", "\\varepsilon", "ε", "epsilon", "Strain, permittivity, small quantity.", { text: "ε", shortcut: "epsilon" }),
      s("theta", "\\theta", "θ", "theta", "Usually an angle.", { text: "θ", shortcut: "theta", kw: "angle" }),
      s("lambda", "\\lambda", "λ", "lambda", "Wavelength or eigenvalue.", { text: "λ", shortcut: "lambda" }),
      s("mu", "\\mu", "μ", "mu", "Mean, friction coefficient, or micro- (10⁻⁶).", { text: "μ", shortcut: "mu" }),
      s("pi", "\\pi", "π", "pi", "≈ 3.14159, ratio of circumference to diameter.", { text: "π", shortcut: "pi" }),
      s("rho", "\\rho", "ρ", "rho", "Density or resistivity.", { text: "ρ", shortcut: "rho" }),
      s("sigma", "\\sigma", "σ", "sigma (small)", "Standard deviation or normal stress.", { text: "σ", shortcut: "sigma" }),
      s("tau", "\\tau", "τ", "tau", "Shear stress, torque or time constant.", { text: "τ", shortcut: "tau" }),
      s("phi", "\\phi", "φ", "phi", "Angle, phase, or flux.", { text: "φ", shortcut: "phi" }),
      s("omega", "\\omega", "ω", "omega (small)", "Angular velocity or frequency.", { text: "ω", shortcut: "omega" }),
      s("Omega", "\\Omega", "Ω", "Omega (capital)", "Ohm, the unit of resistance.", { text: "Ω", kw: "ohm" })
    ] },

    { id: "trig", label: "Trigonometry", desc: "Trigonometric and inverse functions, angle units.", symbols: [
      s("sin", "\\sin\\left(#0\\right)", "sin", "Sine", "", { shortcut: "sin" }),
      s("cos", "\\cos\\left(#0\\right)", "cos", "Cosine", "", { shortcut: "cos" }),
      s("tan", "\\tan\\left(#0\\right)", "tan", "Tangent", "", { shortcut: "tan" }),
      s("csc", "\\csc\\left(#0\\right)", "csc", "Cosecant", "1 / sin", { shortcut: "csc" }),
      s("sec", "\\sec\\left(#0\\right)", "sec", "Secant", "1 / cos", { shortcut: "sec" }),
      s("cot", "\\cot\\left(#0\\right)", "cot", "Cotangent", "1 / tan", { shortcut: "cot" }),
      s("asin", "\\sin^{-1}\\left(#0\\right)", "sin⁻¹", "Inverse sine (arcsin)", "The angle whose sine is the value.", { kw: "arcsin" }),
      s("acos", "\\cos^{-1}\\left(#0\\right)", "cos⁻¹", "Inverse cosine (arccos)", "", { kw: "arccos" }),
      s("atan", "\\tan^{-1}\\left(#0\\right)", "tan⁻¹", "Inverse tangent (arctan)", "", { kw: "arctan" }),
      s("deg", "\\degree", "°", "Degrees", "Angle in degrees.", { text: "°", kw: "degree angle" }),
      s("rad", "\\,\\mathrm{rad}", "rad", "Radians", "Angle in radians (π rad = 180°).", { text: "rad" })
    ] },

    { id: "logexp", label: "Logarithms & exponentials", desc: "log, ln and powers of e.", symbols: [
      s("log", "\\log\\left(#0\\right)", "log", "Logarithm (base 10)", "", { shortcut: "log" }),
      s("logb", "\\log_{#?}\\left(#0\\right)", "logₐ", "Logarithm, any base", "", { kw: "base" }),
      s("ln", "\\ln\\left(#0\\right)", "ln", "Natural logarithm", "Logarithm base e.", { shortcut: "ln" }),
      s("exp", "e^{#0}", "eˣ", "e to a power", "e ≈ 2.71828.", { kw: "exponential euler" })
    ] },

    { id: "limits", label: "Limits", desc: "Limits, approach and infinity.", symbols: [
      s("lim", "\\lim_{#?\\to#?}#0", "lim", "Limit", "Value approached as the variable approaches a point.", { shortcut: "lim" }),
      s("to", "\\to", "→", "Approaches", "", { text: "→", shortcut: "->" }),
      s("infty", "\\infty", "∞", "Infinity", "", { text: "∞", shortcut: "oo" }),
      s("liminf", "\\lim_{#?\\to\\infty}#0", "lim→∞", "Limit at infinity", "")
    ] },

    { id: "derivatives", label: "Derivatives", desc: "Derivative notation, including partial derivatives.", symbols: [
      s("ddx", "\\frac{d}{dx}\\left(#0\\right)", "d/dx", "Derivative with respect to x", ""),
      s("dydx", "\\frac{dy}{dx}", "dy/dx", "dy/dx", "Rate of change of y with respect to x."),
      s("d2", "\\frac{d^2#?}{d#?^2}", "d²/dx²", "Second derivative", ""),
      s("prime", "#0^{\\prime}", "f′", "Prime (first derivative)", "f′(x) is the derivative of f.", { text: "′" }),
      s("dprime", "#0^{\\prime\\prime}", "f″", "Double prime (second derivative)", "", { text: "″" }),
      s("partial", "\\frac{\\partial #?}{\\partial #?}", "∂/∂x", "Partial derivative", "Derivative holding the other variables constant.", { kw: "partial" }),
      s("del", "\\partial", "∂", "Partial symbol", "", { text: "∂" })
    ] },

    { id: "integrals", label: "Integrals", desc: "Indefinite and definite integrals.", symbols: [
      s("int", "\\int #0\\,d#?", "∫", "Integral (indefinite)", "Antiderivative; remember + C.", { shortcut: "int" }),
      s("defint", "\\int_{#?}^{#?}#0\\,d#?", "∫ₐᵇ", "Definite integral", "Integral from a lower to an upper limit."),
      s("iint", "\\iint #0\\,dA", "∬", "Double integral", ""),
      s("evalbar", "\\left.#0\\right|_{#?}^{#?}", "|ₐᵇ", "Evaluate between limits", "F(b) − F(a)."),
      s("plusC", "+C", "+C", "Constant of integration", "", { text: "+ C" })
    ] },

    { id: "sums", label: "Sums & products", desc: "Sigma notation, products and factorials.", symbols: [
      s("sum", "\\sum_{#?=#?}^{#?}#0", "Σ", "Summation", "Add the terms from the lower to the upper index.", { shortcut: "sum", kw: "sigma series" }),
      s("prod", "\\prod_{#?=#?}^{#?}#0", "Π", "Product", "Multiply the terms."),
      s("fact", "#0!", "n!", "Factorial", "n! = n × (n−1) × … × 1.", { text: "!" }),
      s("binom", "\\binom{#?}{#?}", "(ⁿₖ)", "Combination (n choose k)", "Number of ways to choose k of n.", { kw: "nCr choose" }),
      s("dots", "\\ldots", "…", "Ellipsis", "And so on.", { text: "…" })
    ] },

    { id: "geometry", label: "Geometry", desc: "Angles, lines, triangles and congruence.", symbols: [
      s("angle", "\\angle", "∠", "Angle", "∠ABC is the angle at B.", { text: "∠" }),
      s("gdeg", "\\degree", "°", "Degrees", "", { text: "°" }),
      s("perp", "\\perp", "⊥", "Perpendicular", "Lines meeting at 90°.", { text: "⊥" }),
      s("parallel", "\\parallel", "∥", "Parallel", "Lines that never meet.", { text: "∥" }),
      s("triangle", "\\triangle", "△", "Triangle", "△ABC.", { text: "△" }),
      s("cong", "\\cong", "≅", "Congruent", "Same shape and size.", { text: "≅" }),
      s("sim", "\\sim", "∼", "Similar", "Same shape, different size.", { text: "∼" }),
      s("segment", "\\overline{#0}", "AB̅", "Line segment", "Segment between two points.")
    ] },

    { id: "vectors", label: "Vectors", desc: "Vector notation, unit vectors and products.", symbols: [
      s("vec", "\\vec{#0}", "v⃗", "Vector", ""),
      s("hat", "\\hat{#0}", "â", "Unit vector", "Vector of length 1."),
      s("ihat", "\\hat{i}", "î", "Unit vector i", "x-direction."),
      s("jhat", "\\hat{j}", "ĵ", "Unit vector j", "y-direction."),
      s("khat", "\\hat{k}", "k̂", "Unit vector k", "z-direction."),
      s("dot", "\\cdot", "·", "Dot product", "Scalar product of two vectors.", { text: "·" }),
      s("cross", "\\times", "×", "Cross product", "Vector product of two vectors.", { text: "×" }),
      s("norm", "\\left\\Vert#0\\right\\Vert", "‖v‖", "Magnitude", "Length of a vector.", { kw: "length norm" })
    ] },

    { id: "matrices", label: "Matrices", desc: "Matrices, determinants, transpose and inverse.", symbols: [
      s("m22", "\\begin{bmatrix}#?&#?\\\\#?&#?\\end{bmatrix}", "[2×2]", "2 × 2 matrix", ""),
      s("m33", "\\begin{bmatrix}#?&#?&#?\\\\#?&#?&#?\\\\#?&#?&#?\\end{bmatrix}", "[3×3]", "3 × 3 matrix", ""),
      s("colvec", "\\begin{bmatrix}#?\\\\#?\\\\#?\\end{bmatrix}", "[col]", "Column vector", "3 × 1 matrix."),
      s("det22", "\\begin{vmatrix}#?&#?\\\\#?&#?\\end{vmatrix}", "|2×2|", "2 × 2 determinant", ""),
      s("det33", "\\begin{vmatrix}#?&#?&#?\\\\#?&#?&#?\\\\#?&#?&#?\\end{vmatrix}", "|3×3|", "3 × 3 determinant", ""),
      s("det", "\\det\\left(#0\\right)", "det", "Determinant of", ""),
      s("transpose", "#0^{T}", "Aᵀ", "Transpose", "Rows become columns."),
      s("inverse", "#0^{-1}", "A⁻¹", "Inverse", "")
    ] },

    { id: "statistics", label: "Statistics & probability", desc: "Mean, deviation, probability and combinations.", symbols: [
      s("xbar", "\\overline{x}", "x̄", "Sample mean", "Average of the sample."),
      s("smu", "\\mu", "μ", "Population mean", "", { text: "μ" }),
      s("ssigma", "\\sigma", "σ", "Standard deviation", "", { text: "σ" }),
      s("var", "\\sigma^2", "σ²", "Variance", "Square of the standard deviation.", { text: "σ²" }),
      s("prob", "P\\left(#0\\right)", "P( )", "Probability", ""),
      s("cond", "P\\left(#?\\mid#?\\right)", "P(A|B)", "Conditional probability", "Probability of A given B."),
      s("ssum", "\\sum_{i=1}^{n}#0", "Σᵢ", "Sum over the data", ""),
      s("sbinom", "\\binom{#?}{#?}", "(ⁿₖ)", "Combination", "n choose k.")
    ] },

    { id: "physics", label: "Physics & units", desc: "Change, rates and SI units.", symbols: [
      s("pDelta", "\\Delta", "Δ", "Change in", "Δv = final − initial.", { text: "Δ" }),
      s("pvec", "\\vec{#0}", "F⃗", "Vector quantity", ""),
      s("pomega", "\\omega", "ω", "Angular velocity", "", { text: "ω" }),
      s("u_m", "\\,\\mathrm{m}", "m", "metre", "", { text: "m" }),
      s("u_s", "\\,\\mathrm{s}", "s", "second", "", { text: "s" }),
      s("u_kg", "\\,\\mathrm{kg}", "kg", "kilogram", "", { text: "kg" }),
      s("u_N", "\\,\\mathrm{N}", "N", "newton", "Force: kg·m/s².", { text: "N" }),
      s("u_J", "\\,\\mathrm{J}", "J", "joule", "Energy: N·m.", { text: "J" }),
      s("u_W", "\\,\\mathrm{W}", "W", "watt", "Power: J/s.", { text: "W" }),
      s("u_Pa", "\\,\\mathrm{Pa}", "Pa", "pascal", "Pressure: N/m².", { text: "Pa" }),
      s("u_ms", "\\,\\mathrm{m/s}", "m/s", "metres per second", "", { text: "m/s" }),
      s("u_ms2", "\\,\\mathrm{m/s^2}", "m/s²", "metres per second squared", "", { text: "m/s²" }),
      s("u_degC", "\\,\\degree\\mathrm{C}", "°C", "degrees Celsius", "", { text: "°C" })
    ] },

    { id: "electrical", label: "Electrical", desc: "Circuit quantities, phasors and units.", symbols: [
      s("eOmega", "\\Omega", "Ω", "ohm", "Unit of resistance and impedance.", { text: "Ω" }),
      s("ej", "j", "j", "Imaginary unit j", "j² = −1 (engineering notation)."),
      s("phasor", "#?\\angle#?\\degree", "r∠θ", "Phasor (polar form)", "Magnitude at an angle."),
      s("XL", "X_{L}", "X_L", "Inductive reactance", "X_L = 2πfL."),
      s("XC", "X_{C}", "X_C", "Capacitive reactance", "X_C = 1 / (2πfC)."),
      s("eomega", "\\omega", "ω", "Angular frequency", "ω = 2πf.", { text: "ω" }),
      s("parres", "#?\\parallel#?", "R∥R", "In parallel", "Resistors in parallel.", { text: "∥" }),
      s("u_V", "\\,\\mathrm{V}", "V", "volt", "", { text: "V" }),
      s("u_A", "\\,\\mathrm{A}", "A", "ampere", "", { text: "A" }),
      s("u_Hz", "\\,\\mathrm{Hz}", "Hz", "hertz", "", { text: "Hz" }),
      s("u_F", "\\,\\mathrm{F}", "F", "farad", "Capacitance.", { text: "F" }),
      s("u_H", "\\,\\mathrm{H}", "H", "henry", "Inductance.", { text: "H" })
    ] },

    { id: "diffeq", label: "Differential equations", desc: "Derivatives of y, operators and initial conditions.", symbols: [
      s("yp", "y^{\\prime}", "y′", "y prime", "First derivative of y."),
      s("ypp", "y^{\\prime\\prime}", "y″", "y double prime", "Second derivative of y."),
      s("dydx2", "\\frac{d^2y}{dx^2}", "d²y/dx²", "Second derivative of y", ""),
      s("Dop", "D", "D", "Differential operator", "D = d/dx."),
      s("ic", "y\\left(#?\\right)=#?", "y(0)=", "Initial condition", ""),
      s("ert", "e^{#?t}", "eʳᵗ", "Exponential solution", "Trial solution e^{rt}.")
    ] }
  ];

  /* LaTeX commands that may appear in any answer, whatever groups are on:
     structure, spacing, and what MathLive itself emits for plain typing.  */
  var ALWAYS_COMMANDS = ["frac", "dfrac", "tfrac", "sqrt", "left", "right", "times", "cdot", "div", "mathrm", "text", "textrm",
    "operatorname", "placeholder", ",", ";", ":", "!", " ", "quad", "qquad", "lbrack", "rbrack", "lbrace", "rbrace", "vert",
    "lvert", "rvert", "lparen", "rparen", "mleft", "mright", "exponentialE", "mathit", "mathbf", "ldots", "cdots"];

  var byGroup = {};
  var bySymbol = {};
  GROUPS.forEach(function (g) {
    byGroup[g.id] = g;
    g.symbols.forEach(function (sym) { sym.group = g.id; bySymbol[g.id + ":" + sym.id] = sym; });
  });

  function commandsOf(latex) {
    var out = [];
    String(latex || "").replace(/\\([A-Za-z]+|[^A-Za-z])/g, function (m, c) { out.push(c); return m; });
    return out;
  }

  /* Normalise a list of group ids: known ids only, catalog order, "basic" first. */
  function normalizeGroups(ids) {
    var want = {};
    (ids || []).forEach(function (id) { if (byGroup[id]) want[id] = true; });
    GROUPS.forEach(function (g) { if (g.always) want[g.id] = true; });
    return GROUPS.filter(function (g) { return want[g.id]; }).map(function (g) { return g.id; });
  }

  /* LaTeX commands allowed for a set of groups. */
  function commandsFor(ids) {
    var set = {};
    ALWAYS_COMMANDS.forEach(function (c) { set[c] = true; });
    normalizeGroups(ids).forEach(function (id) {
      byGroup[id].symbols.forEach(function (sym) { commandsOf(sym.latex).forEach(function (c) { set[c] = true; }); });
    });
    return set;
  }

  /* Symbols in the given groups whose name / description / keywords match. */
  function search(ids, query) {
    var q = String(query || "").trim().toLowerCase();
    var out = [];
    normalizeGroups(ids).forEach(function (id) {
      byGroup[id].symbols.forEach(function (sym) {
        var hay = (sym.name + " " + sym.desc + " " + sym.label + " " + (sym.kw || "") + " " + (sym.shortcut || "")).toLowerCase();
        if (!q || hay.indexOf(q) !== -1) out.push(sym);
      });
    });
    return out;
  }

  /* Typed shortcuts for the given groups ({ "pi": "\\pi", ... }). */
  function shortcutsFor(ids) {
    var map = {};
    normalizeGroups(ids).forEach(function (id) {
      byGroup[id].symbols.forEach(function (sym) {
        if (sym.shortcut && !map[sym.shortcut]) map[sym.shortcut] = sym.latex.replace(/#0|#\?/g, "");
      });
    });
    return map;
  }

  ExamApp.mathCatalog = Object.freeze({
    groups: GROUPS,
    group: function (id) { return byGroup[id] || null; },
    symbol: function (groupId, id) { return bySymbol[groupId + ":" + id] || null; },
    ALWAYS_COMMANDS: ALWAYS_COMMANDS,
    commandsOf: commandsOf,
    commandsFor: commandsFor,
    normalizeGroups: normalizeGroups,
    search: search,
    shortcutsFor: shortcutsFor
  });
})(window.ExamApp = window.ExamApp || {});
