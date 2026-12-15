/* ==========================================================================
   Topic → symbol-group recommendations (deterministic, no AI).

   The teacher's assessment details are matched against a fixed keyword
   table. Every recommended group carries the reasons it was recommended,
   so the teacher can see WHY before approving or changing the set.
   Nothing here can introduce a symbol: groups come from mathCatalog only.

     ExamApp.mathTopics.recommend({ subject, level, topics, subtopics,
                                    description, about, questions })
       → { groups: ["basic","trig",...],
           reasons: { trig: ['Topics: "trigonometry"'] , ... },
           topics: ["trigonometry", ...] }       // matched topic rules

     ExamApp.mathTopics.resolve(assessmentGroups, { add: [], remove: [] })
       → final groups for one question ("basic" can't be removed)

   Keyword syntax:  "integra*" = word starting with "integra";
                    "~mean"    = weak word: only counts when found in the
                                 subject, topics or subtopics (it is too
                                 common in ordinary sentences).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var RULES = [
    { id: "algebra", label: "Algebra", groups: ["algebra"],
      kw: ["algebra*", "polynomial*", "quadratic*", "factoring", "inequalit*", "radical*", "rational expression*", "system* of equations", "~equation*", "~exponent*"] },
    { id: "logexp", label: "Logarithms and exponentials", groups: ["logexp", "algebra"],
      kw: ["logarithm*", "exponential*", "natural log*", "half-life", "~growth", "~decay"] },
    { id: "trigonometry", label: "Trigonometry", groups: ["trig", "greek"],
      kw: ["trigonometr*", "sine", "cosine", "tangent", "law of sines", "law of cosines", "radian*", "unit circle", "~angle*", "~identit*"] },
    { id: "geometry", label: "Geometry", groups: ["geometry", "greek", "algebra"],
      kw: ["geometr*", "triangle*", "polygon*", "congruen*", "similar triangle*", "perpendicular", "parallel lines", "conic*", "~circle*", "~area", "~perimeter"] },
    { id: "limits", label: "Limits", groups: ["limits"],
      kw: ["limit*", "continuity", "asymptot*", "l'hopital*", "l'hôpital*"] },
    { id: "differential-calculus", label: "Differential calculus", groups: ["derivatives", "limits", "logexp", "trig"],
      kw: ["derivative*", "differentiat*", "rate of change", "related rates", "optimization", "maxima", "minima", "tangent line*", "chain rule", "partial derivative*", "~calculus"] },
    { id: "integral-calculus", label: "Integral calculus", groups: ["integrals", "derivatives", "logexp", "trig"],
      kw: ["integra*", "antideriv*", "area under", "volume of revolution", "volumes of revolution", "riemann", "~calculus"] },
    { id: "series", label: "Sequences and series", groups: ["sums", "limits"],
      kw: ["series", "sequence*", "summation*", "sigma notation", "taylor", "maclaurin"] },
    { id: "differential-equations", label: "Differential equations", groups: ["diffeq", "derivatives", "integrals", "logexp", "trig"],
      kw: ["differential equation*", "ode", "odes", "initial value", "laplace", "homogeneous equation*", "~separable"] },
    { id: "linear-algebra", label: "Linear algebra", groups: ["matrices", "vectors", "greek"],
      kw: ["linear algebra", "matri*", "determinant*", "eigen*", "linear system*", "systems of linear", "gaussian elimination", "cramer*"] },
    { id: "mechanics", label: "Engineering mechanics", groups: ["vectors", "physics", "trig", "greek"],
      kw: ["statics", "dynamics", "mechanics", "free body", "equilibrium", "torque", "moment of inertia", "kinematics", "kinetics", "projectile*", "~force*", "~moment*", "~vector*"] },
    { id: "physics", label: "Physics", groups: ["physics", "greek"],
      kw: ["physics", "velocity", "acceleration", "momentum", "kinetic energy", "potential energy", "thermodynamic*", "fluid*", "heat transfer", "wave*", "~energy", "~pressure", "~motion"] },
    { id: "materials", label: "Strength of materials", groups: ["physics", "greek", "algebra"],
      kw: ["strength of materials", "mechanics of materials", "stress", "strain", "deflection", "shear", "bending", "young's modulus", "~beam*"] },
    { id: "electrical", label: "Electrical engineering", groups: ["electrical", "greek", "trig", "logexp"],
      kw: ["electric*", "circuit*", "voltage", "resistan*", "impedance", "capacit*", "inductan*", "reactance", "kirchhoff*", "ohm's law", "phasor*", "ac circuit*", "dc circuit*", "~current*", "~ohm*"] },
    { id: "statistics", label: "Statistics and probability", groups: ["statistics", "sums"],
      kw: ["statistic*", "probabilit*", "variance", "standard deviation", "distribution*", "regression", "data analysis", "hypothesis", "confidence interval*", "binomial", "~mean", "~median", "~sampling"] },
    { id: "numerical", label: "Numerical methods", groups: ["algebra", "derivatives", "sums"],
      kw: ["numerical method*", "bisection", "newton-raphson", "newton raphson", "secant method", "iteration*", "interpolation"] },
    { id: "economy", label: "Engineering economy", groups: ["logexp", "sums", "algebra"],
      kw: ["engineering economy", "engineering economics", "interest", "annuit*", "depreciation", "present worth", "future worth", "cash flow*"] }
  ];

  /* Where a match counts, strongest first. Weak keywords only count in the
     first three sources. */
  var SOURCES = [
    { key: "subject", label: "Subject", strong: true },
    { key: "topics", label: "Topics", strong: true },
    { key: "subtopics", label: "Subtopics", strong: true },
    { key: "about", label: "What it is about", strong: false },
    { key: "description", label: "Description", strong: false },
    { key: "questions", label: "Question text", strong: false }
  ];

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

  var compiled = RULES.map(function (r) {
    return {
      rule: r,
      kw: r.kw.map(function (k) {
        var weak = k.charAt(0) === "~";
        var word = weak ? k.slice(1) : k;
        var prefix = word.slice(-1) === "*";
        if (prefix) word = word.slice(0, -1);
        var re = new RegExp("(^|[^a-z0-9])" + escapeRe(word).replace(/ /g, "[\\s-]+") + (prefix ? "" : "(?![a-z0-9])"), "i");
        return { word: word, weak: weak, re: re };
      })
    };
  });

  function textOf(v) {
    if (Array.isArray(v)) return v.map(textOf).join(" \n ");
    return String(v == null ? "" : v);
  }

  /* info: { subject, level, topics, subtopics, description, about, questions } */
  function recommend(info) {
    info = info || {};
    var reasons = {};
    var matchedTopics = [];
    var groupOrder = {};
    compiled.forEach(function (c) {
      var hits = [];
      SOURCES.forEach(function (src) {
        var text = textOf(info[src.key]);
        if (!text.trim()) return;
        c.kw.forEach(function (k) {
          if (k.weak && !src.strong) return;
          if (k.re.test(text) && hits.length < 3 && !hits.some(function (h) { return h.word === k.word; })) {
            hits.push({ word: k.word, source: src.label });
          }
        });
      });
      if (!hits.length) return;
      matchedTopics.push(c.rule.id);
      var why = c.rule.label + " — " + hits.map(function (h) { return h.source + ": “" + h.word + "”"; }).join(", ");
      c.rule.groups.forEach(function (g) {
        (reasons[g] = reasons[g] || []).push(why);
        groupOrder[g] = true;
      });
    });
    var groups = ExamApp.mathCatalog.normalizeGroups(Object.keys(groupOrder));
    reasons.basic = ["Always available"];
    return { groups: groups, reasons: reasons, topics: matchedTopics, level: String(info.level || "") };
  }

  /* Question-level refinement of the approved assessment set. */
  function resolve(assessmentGroups, question) {
    var set = {};
    ExamApp.mathCatalog.normalizeGroups(assessmentGroups).forEach(function (g) { set[g] = true; });
    var q = question || {};
    (q.add || []).forEach(function (g) { set[g] = true; });
    (q.remove || []).forEach(function (g) { if (g !== "basic") delete set[g]; });
    return ExamApp.mathCatalog.normalizeGroups(Object.keys(set));
  }

  ExamApp.mathTopics = Object.freeze({
    rules: RULES,
    recommend: recommend,
    resolve: resolve
  });
})(window.ExamApp = window.ExamApp || {});
