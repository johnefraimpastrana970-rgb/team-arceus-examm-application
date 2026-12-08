/* ==========================================================================
   ⚠ DEMO CONTENT — fixed sample data for the classroom MOCK adapter only.

   Stands in for what the classroom backend would own: the demo class,
   its roster, posts, examinations (question banks + ANSWER KEYS), formula
   sheets and academic events. Everything is fictional and labelled DEMO.

   Answer keys (the `key` field) are read ONLY by js/classroom/classroom-mock.js
   when it simulates grading. The mock strips them before anything reaches
   a page. A real backend keeps keys on the server; in mock mode any data
   in the browser can be inspected, which is acceptable only for demos.

   Times are offsets in hours from the START OF TODAY (local time).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  if (ExamApp.config.mode !== "mock") return;

  /* ---- prompt block helpers -------------------------------------------- */
  function T(v) { return { t: "text", v: v }; }
  function M(v) { return { t: "math", v: v }; }
  function CODE(lang, v) { return { t: "code", lang: lang, v: v }; }
  function IMG(svg, alt) { return { t: "image", svg: svg, alt: alt }; }
  function opt(id, label, math) { return math ? { id: id, label: label, math: math } : { id: id, label: label }; }

  var mi = function (x) { return "<mi>" + x + "</mi>"; };
  var mn = function (x) { return "<mn>" + x + "</mn>"; };
  var mo = function (x) { return "<mo>" + x + "</mo>"; };
  var sup = function (b, e) { return "<msup>" + b + e + "</msup>"; };
  var frac = function (a, b) { return "<mfrac>" + a + b + "</mfrac>"; };
  var row = function () { return "<mrow>" + Array.prototype.join.call(arguments, "") + "</mrow>"; };
  var math = function () { return "<math>" + Array.prototype.join.call(arguments, "") + "</math>"; };
  var dx = mi("d") + mi("x");
  var ddx = frac(mi("d"), row(mi("d"), mi("x")));

  /* ---- diagrams (inline SVG → shown as images, never as live markup) ---- */
  var SVG_TRIANGLE =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 180" font-family="Arial, sans-serif" font-size="15">' +
    '<rect width="260" height="180" fill="#ffffff"/>' +
    '<polygon points="40,150 200,150 40,30" fill="#fff4e6" stroke="#1d1d1f" stroke-width="2.5"/>' +
    '<polyline points="40,134 56,134 56,150" fill="none" stroke="#1d1d1f" stroke-width="2"/>' +
    '<text x="108" y="172" fill="#1d1d1f">4 m</text>' +
    '<text x="8" y="96" fill="#1d1d1f">3 m</text>' +
    '<text x="128" y="82" fill="#c94a05" font-weight="bold">c</text>' +
    "</svg>";

  var SVG_PARABOLA =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 220" font-family="Arial, sans-serif" font-size="13">' +
    '<rect width="280" height="220" fill="#ffffff"/>' +
    '<path d="M40 190 L40 190 Q 100 190 160 30 L160 190 Z" fill="#ffd8b0" stroke="none"/>' +
    '<path d="M40 190 Q 100 190 160 30" fill="none" stroke="#c94a05" stroke-width="2.5"/>' +
    '<line x1="30" y1="190" x2="260" y2="190" stroke="#1d1d1f" stroke-width="1.5"/>' +
    '<line x1="40" y1="200" x2="40" y2="15" stroke="#1d1d1f" stroke-width="1.5"/>' +
    '<line x1="160" y1="186" x2="160" y2="194" stroke="#1d1d1f"/>' +
    '<text x="36" y="208" fill="#1d1d1f">0</text><text x="156" y="208" fill="#1d1d1f">2</text>' +
    '<text x="250" y="206" fill="#1d1d1f">x</text><text x="46" y="20" fill="#1d1d1f">y</text>' +
    '<text x="166" y="44" fill="#c94a05">y = x²</text>' +
    "</svg>";

  var SVG_BEAM =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 150" font-family="Arial, sans-serif" font-size="13">' +
    '<rect width="300" height="150" fill="#ffffff"/>' +
    '<rect x="30" y="70" width="240" height="14" fill="#e8e2d6" stroke="#1d1d1f" stroke-width="1.5"/>' +
    '<polygon points="30,84 20,104 40,104" fill="none" stroke="#1d1d1f" stroke-width="1.5"/>' +
    '<polygon points="270,84 260,104 280,104" fill="none" stroke="#1d1d1f" stroke-width="1.5"/>' +
    '<line x1="150" y1="20" x2="150" y2="66" stroke="#c94a05" stroke-width="2.5"/>' +
    '<polygon points="150,70 144,58 156,58" fill="#c94a05"/>' +
    '<text x="158" y="34" fill="#c94a05">P = 10 kN</text>' +
    '<text x="132" y="124" fill="#1d1d1f">L = 6 m</text>' +
    '<text x="20" y="124" fill="#1d1d1f">A</text><text x="272" y="124" fill="#1d1d1f">B</text>' +
    "</svg>";

  /* ---- formula sheets ---------------------------------------------------- */
  var FORMULAS_CALC = [
    { name: "Power rule", math: math(ddx, sup(mi("x"), mi("n")), mo("="), mi("n"), sup(mi("x"), row(mi("n"), mo("−"), mn(1)))) },
    { name: "Chain rule", math: math(ddx, mi("f"), mo("("), mi("g"), mo("("), mi("x"), mo(")"), mo(")"), mo("="), mi("f"), mo("′"), mo("("), mi("g"), mo("("), mi("x"), mo(")"), mo(")"), mo("·"), mi("g"), mo("′"), mo("("), mi("x"), mo(")")) },
    { name: "Product rule", math: math(mo("("), mi("u"), mi("v"), mo(")"), mo("′"), mo("="), mi("u"), mo("′"), mi("v"), mo("+"), mi("u"), mi("v"), mo("′")) },
    { name: "Power rule (integration)", math: math(mo("∫"), sup(mi("x"), mi("n")), dx, mo("="), frac(sup(mi("x"), row(mi("n"), mo("+"), mn(1))), row(mi("n"), mo("+"), mn(1))), mo("+"), mi("C")) },
    { name: "Integration by parts", math: math(mo("∫"), mi("u"), mspace(), mi("d"), mi("v"), mo("="), mi("u"), mi("v"), mo("−"), mo("∫"), mi("v"), mspace(), mi("d"), mi("u")) },
    { name: "Fundamental theorem", math: math("<msubsup><mo>∫</mo>" + mi("a") + mi("b") + "</msubsup>", mi("f"), mo("("), mi("x"), mo(")"), dx, mo("="), mi("F"), mo("("), mi("b"), mo(")"), mo("−"), mi("F"), mo("("), mi("a"), mo(")")) },
  ];
  var FORMULAS_GEOM = [
    { name: "Pythagorean theorem", math: math(sup(mi("c"), mn(2)), mo("="), sup(mi("a"), mn(2)), mo("+"), sup(mi("b"), mn(2))) },
    { name: "Area of a circle", math: math(mi("A"), mo("="), mi("π"), sup(mi("r"), mn(2))) },
  ];
  function mspace() { return '<mspace width="0.2em"/>'; }

  /* ---- class --------------------------------------------------------------- */
  var CLASS_ID = "cls-engmath-101";

  var classes = {};
  classes[CLASS_ID] = {
    id: CLASS_ID,
    code: "ENGMATH101",
    title: "Engineering Mathematics",
    subjectCode: "ENGMATH-101",
    section: "BSCOE - 2A",
    description: "Demonstration classroom for engineering students to explore examination announcements, classwork, and examination access.",
    term: "1st Semester · A.Y. 2026–2027",
    units: 3,
    schedule: "Mon & Wed · 9:00–10:30 AM (online)",
    sessions: [{ dow: 1, start: "09:00", end: "10:30" }, { dow: 3, start: "09:00", end: "10:30" }],
    room: "Virtual Room ENG-V1",
    theme: "orange",
    glyph: "∫",
    demo: true,
    instructor: {
      name: "Demo Instructor",
      role: "Course instructor",
      department: "Department of Mathematics and Physical Sciences (demo)",
      email: "demo.instructor@example.edu",
      officeHours: "Tue & Thu · 1:00–3:00 PM (online consultation)",
    },
  };

  var roster = {};
  roster[CLASS_ID] = [
    "Alvarez, Bianca", "Castillo, Mark", "De Leon, Joanna", "Fernandez, Rafael",
    "Gonzaga, Patricia", "Hernandez, Luis", "Ignacio, Camille", "Lopez, Daniel",
    "Navarro, Erika", "Ocampo, Joshua", "Pascual, Alyssa", "Ramos, Gabriel",
    "Salazar, Nicole", "Torres, Miguel", "Villanueva, Sofia",
  ];

  /* ---- examinations ---------------------------------------------------------
     seed: per-student starting state (applied on a student's first visit)
       { kind: "released", startedH, submittedH, score, feedback }
       { kind: "in-progress", minutesAgo }
     Question `key` shapes:
       mcq/image/tf: option id or boolean · identification/equation: [accepted]
       enumeration: [[accepted variants], …] · problem: { value, tol }
       essay/programming: null (graded by the instructor)                   */
  var exams = [
    {
      id: "exm-em-prelim", classId: CLASS_ID,
      title: "Prelim Examination — Limits and Continuity", type: "Prelim Examination",
      durationMinutes: 90, attemptsAllowed: 1, verificationRequired: true, tools: ["calculator"],
      availableH: -14 * 24 + 8, deadlineH: -12 * 24 + 17,
      /* Special examination for students with an approved request (drives a notification). */
      special: { availableH: 3 * 24 + 13, note: "For students with an approved special-examination request only." },
      seed: { kind: "released", startedH: -13 * 24 + 9, submittedH: -13 * 24 + 10.3, score: 42,
        feedback: "Solid work on one-sided limits. Review removable discontinuities — items 4 and 5 lost the most points." },
      coverage: ["Limits of algebraic functions", "One-sided limits", "Continuity and discontinuities"],
      instructions: ["Answer all items.", "One attempt only. The timer does not stop once started."],
      questions: [
        { id: "q1", type: "mcq", points: 10, prompt: [T("Evaluate the limit."), M(math("<munder><mi>lim</mi>" + row(mi("x"), mo("→"), mn(2)) + "</munder>", row(sup(mi("x"), mn(2)), mo("+"), mn(1))))],
          options: [opt("a", "3"), opt("b", "5"), opt("c", "4"), opt("d", "Does not exist")], key: "b" },
        { id: "q2", type: "tf", points: 10, prompt: [T("A function that is differentiable at a point is also continuous at that point.")], key: true },
        { id: "q3", type: "identification", points: 10, prompt: [T("What do you call a discontinuity that can be removed by redefining the function at one point?")], key: ["removable", "removable discontinuity"] },
        { id: "q4", type: "problem", points: 10, prompt: [T("Find the value of k that makes f(x) = kx + 1 continuous with g(x) = x² at x = 3.")], answerUnit: "", key: { value: 8 / 3, tol: 0.01 } },
        { id: "q5", type: "essay", points: 10, prompt: [T("Explain the difference between a limit existing and a function being continuous.")], key: null },
      ],
    },
    {
      id: "exm-em-quiz1", classId: CLASS_ID,
      title: "Quiz 1 — Derivatives", type: "Quiz",
      durationMinutes: 30, attemptsAllowed: 1, verificationRequired: false, tools: [],
      availableH: -7 * 24 + 8, deadlineH: -5 * 24 + 23.98,
      coverage: ["Power, product and quotient rules", "Chain rule"],
      instructions: ["30 minutes.", "No calculators."],
      questions: [
        { id: "q1", type: "mcq", points: 5, prompt: [T("Differentiate."), M(math(mi("f"), mo("("), mi("x"), mo(")"), mo("="), mn(5), sup(mi("x"), mn(4))))],
          options: [opt("a", "20x³"), opt("b", "5x³"), opt("c", "20x⁴"), opt("d", "x⁵")], key: "a" },
        { id: "q2", type: "tf", points: 5, prompt: [T("The derivative of a constant is zero.")], key: true },
        { id: "q3", type: "equation", points: 5, prompt: [T("Write the derivative of sin(x)."),], key: ["cos(x)", "cosx"] },
        { id: "q4", type: "identification", points: 5, prompt: [T("Which rule differentiates a composition of functions?")], key: ["chain rule", "chain"] },
      ],
    },
    {
      id: "exm-em-practice", classId: CLASS_ID,
      title: "Engineering Tools Practice Test", type: "Practice Test",
      durationMinutes: 20, attemptsAllowed: 3, verificationRequired: false, tools: ["calculator", "formulas"],
      formulas: FORMULAS_CALC.concat(FORMULAS_GEOM),
      availableH: -48, deadlineH: 7 * 24 + 23.98,
      coverage: ["Every question type used in examinations", "Calculator and formula reference"],
      instructions: [
        "Practice only — use it to get familiar with the examination interface.",
        "Up to 3 attempts. Each attempt has a 20-minute timer.",
        "Answers save automatically. Use Mark for review to come back to a question.",
        "The calculator and formula reference are allowed in this test.",
      ],
      questions: [
        { id: "q1", type: "mcq", points: 2, prompt: [T("What is the derivative of"), M(math(mi("f"), mo("("), mi("x"), mo(")"), mo("="), sup(mi("x"), mn(3)))), T("?")],
          options: [opt("a", "3x²", math(mn(3), sup(mi("x"), mn(2)))), opt("b", "x²", math(sup(mi("x"), mn(2)))), opt("c", "3x", math(mn(3), mi("x"))), opt("d", "x⁴/4", math(frac(sup(mi("x"), mn(4)), mn(4))))], key: "a" },
        { id: "q2", type: "tf", points: 1, prompt: [T("The integral of a constant k with respect to x is kx + C.")], key: true },
        { id: "q3", type: "identification", points: 2, prompt: [T("Name the theorem that links differentiation and integration.")], key: ["fundamental theorem of calculus", "ftc", "fundamental theorem"] },
        { id: "q4", type: "enumeration", points: 3, count: 3, prompt: [T("List the three primary trigonometric functions.")],
          key: [["sine", "sin"], ["cosine", "cos"], ["tangent", "tan"]] },
        { id: "q5", type: "equation", points: 2, prompt: [T("Write the indefinite integral."), M(math(mo("∫"), mn(2), mi("x"), mspace(), dx))], key: ["x^2+c", "x²+c"] },
        { id: "q6", type: "problem", points: 3, prompt: [T("Compute the area under the curve between x = 0 and x = 2."), M(math("<msubsup><mo>∫</mo>" + mn(0) + mn(2) + "</msubsup>", mn(3), sup(mi("x"), mn(2)), mspace(), dx))],
          answerUnit: "square units", key: { value: 8, tol: 0.01 } },
        { id: "q7", type: "image", points: 2, prompt: [T("Find the length of the hypotenuse c."), IMG(SVG_TRIANGLE, "Right triangle with legs 3 m and 4 m and hypotenuse c")],
          options: [opt("a", "5 m"), opt("b", "7 m"), opt("c", "6 m"), opt("d", "√7 m")], key: "a" },
        { id: "q8", type: "mcq", points: 2, prompt: [T("What does this Python code print?"), CODE("python", "for i in range(3):\n    print(i * i, end=\" \")")],
          options: [opt("a", "0 1 4"), opt("b", "1 4 9"), opt("c", "0 1 2"), opt("d", "0 2 4")], key: "a" },
        { id: "q9", type: "programming", points: 5, language: "python", prompt: [T("Write a Python function area_circle(r) that returns the area of a circle with radius r. Use math.pi.")],
          starter: "import math\n\ndef area_circle(r):\n    # your code here\n    pass\n", key: null },
        { id: "q10", type: "essay", points: 5, prompt: [T("In 3–5 sentences, explain why limits are needed to define the derivative.")], key: null },
      ],
    },
    {
      id: "exm-em-quiz2", classId: CLASS_ID,
      title: "Quiz 2 — Applications of Derivatives", type: "Quiz",
      durationMinutes: 45, attemptsAllowed: 1, verificationRequired: false, tools: ["calculator"],
      availableH: -24, deadlineH: 2 * 24 - 0.02,
      seed: { kind: "in-progress", minutesAgo: 10 },
      coverage: ["Related rates", "Maxima and minima", "Curve sketching"],
      instructions: ["45 minutes once started.", "Scientific calculator allowed.", "Leaving the exam window does not stop the timer."],
      questions: [
        { id: "q1", type: "mcq", points: 3, prompt: [T("At a local maximum of a differentiable function, the first derivative is:")],
          options: [opt("a", "Positive"), opt("b", "Zero"), opt("c", "Negative"), opt("d", "Undefined")], key: "b" },
        { id: "q2", type: "tf", points: 2, prompt: [T("If f″(x) > 0 on an interval, the graph of f is concave up there.")], key: true },
        { id: "q3", type: "identification", points: 3, prompt: [T("A point where f′(x) = 0 or f′(x) is undefined is called a ______.")], key: ["critical point", "critical number", "stationary point"] },
        { id: "q4", type: "problem", points: 5, prompt: [T("A farmer has 100 m of fencing for a rectangular pen. What is the maximum area that can be enclosed?")], answerUnit: "m²", key: { value: 625, tol: 0.5 } },
        { id: "q5", type: "equation", points: 3, prompt: [T("Write the derivative of"), M(math(mi("x"), mspace(), mi("sin"), mo("("), mi("x"), mo(")")))], key: ["sin(x)+xcos(x)", "xcos(x)+sin(x)", "sinx+xcosx", "xcosx+sinx"] },
      ],
    },
    {
      id: "exm-em-midterm", classId: CLASS_ID,
      title: "Midterm Examination — Integration", type: "Midterm Examination",
      durationMinutes: 120, attemptsAllowed: 1, verificationRequired: true, tools: ["calculator", "formulas"],
      formulas: FORMULAS_CALC,
      availableH: -6, deadlineH: 3 * 24 + 17,
      coverage: ["Indefinite integrals", "Definite integrals and the FTC", "Integration by substitution", "Applications: area and loads"],
      instructions: [
        "2 hours. Make sure your device is charged and online.",
        "A Gmail code confirmation is required before the exam opens.",
        "One attempt only. Answers are saved automatically.",
        "Calculator and formula reference are allowed.",
        "Academic honesty rules of the College of Engineering apply.",
      ],
      questions: [
        { id: "q1", type: "mcq", points: 4, prompt: [T("Evaluate."), M(math(mo("∫"), mi("cos"), mo("("), mi("x"), mo(")"), mspace(), dx))],
          options: [opt("a", "sin(x) + C"), opt("b", "−sin(x) + C"), opt("c", "cos(x) + C"), opt("d", "tan(x) + C")], key: "a" },
        { id: "q2", type: "tf", points: 2, prompt: [T("A definite integral always gives a positive number.")], key: false },
        { id: "q3", type: "identification", points: 3, prompt: [T("What technique rewrites ∫f(g(x))g′(x)dx using u = g(x)?")], key: ["substitution", "u-substitution", "u substitution", "integration by substitution"] },
        { id: "q4", type: "enumeration", points: 4, count: 2, prompt: [T("Name two integration techniques covered in this unit.")],
          key: [["substitution", "u-substitution", "u substitution"], ["integration by parts", "by parts"], ["partial fractions", "partial fraction"], ["trigonometric substitution", "trig substitution"]] },
        { id: "q5", type: "equation", points: 4, prompt: [T("Write the antiderivative."), M(math(mo("∫"), mn(6), sup(mi("x"), mn(2)), mspace(), dx))], key: ["2x^3+c", "2x³+c"] },
        { id: "q6", type: "image", points: 4, prompt: [T("The shaded region is bounded by y = x², the x-axis, x = 0 and x = 2. What is its area?"), IMG(SVG_PARABOLA, "Graph of y equals x squared with the region from x equals 0 to 2 shaded")],
          options: [opt("a", "8/3", math(frac(mn(8), mn(3)))), opt("b", "4"), opt("c", "2"), opt("d", "16/3", math(frac(mn(16), mn(3))))], key: "a" },
        { id: "q7", type: "problem", points: 6, prompt: [T("A simply supported beam of span 6 m carries a point load of 10 kN at midspan. Find the reaction at support A."), IMG(SVG_BEAM, "Simply supported beam AB, 6 m span, 10 kN point load at midspan")],
          answerUnit: "kN", key: { value: 5, tol: 0.01 } },
        { id: "q8", type: "essay", points: 8, prompt: [T("Describe one engineering application of definite integrals and explain how the integral models the physical quantity.")], key: null },
      ],
    },
    {
      id: "exm-em-quiz3", classId: CLASS_ID,
      title: "Quiz 3 — Integration Techniques", type: "Quiz",
      durationMinutes: 40, attemptsAllowed: 1, verificationRequired: false, tools: ["formulas"],
      formulas: FORMULAS_CALC,
      availableH: 5 * 24 + 8, deadlineH: 6 * 24 + 17,
      coverage: ["Integration by parts", "Trigonometric substitution", "Partial fractions"],
      instructions: ["40 minutes.", "Formula reference provided inside the exam."],
      questions: [
        { id: "q1", type: "mcq", points: 5, prompt: [T("Which technique suits ∫x·eˣ dx best?")], options: [opt("a", "Integration by parts"), opt("b", "Partial fractions"), opt("c", "Trig substitution"), opt("d", "None")], key: "a" },
        { id: "q2", type: "equation", points: 5, prompt: [T("Evaluate ∫x·eˣ dx.")], key: ["xe^x-e^x+c", "e^x(x-1)+c"] },
      ],
    },
    {
      id: "exm-em-final", classId: CLASS_ID,
      title: "Final Examination — Comprehensive", type: "Final Examination",
      durationMinutes: 150, attemptsAllowed: 1, verificationRequired: true, tools: [],
      availableH: 18 * 24 + 8, deadlineH: 19 * 24 + 17,
      /* Held face-to-face in a computer laboratory (drives a notification). */
      delivery: { mode: "f2f", venue: "Computer Laboratory 3, Engineering Building" },
      coverage: ["All topics: limits, derivatives, integration and applications"],
      instructions: ["2 hours 30 minutes.", "A Gmail code confirmation is required before the exam opens.", "No calculator or formula reference."],
      questions: [
        { id: "q1", type: "essay", points: 20, prompt: [T("Comprehensive problem set (published when the exam opens).")], key: null },
      ],
    },
  ];

  var posts = [
    { id: "pst-em-1", classId: CLASS_ID, type: "exam", examId: "exm-em-midterm", offsetH: -6,
      title: "Midterm Examination is now open",
      body: "The Midterm Examination on Integration is open until the deadline shown in Classwork. You will confirm your identity with a Gmail code before it starts." },
    { id: "pst-em-8", classId: CLASS_ID, type: "notification", offsetH: -10,
      title: "Schedule change: Quiz 3",
      body: "Quiz 3 now opens one day later than first announced. The new dates are in Classwork and on your calendar." },
    { id: "pst-em-2", classId: CLASS_ID, type: "announcement", offsetH: -20,
      title: "Consultation hours this week",
      body: "Online consultation is open Tuesday and Thursday, 1:00–3:00 PM. Bring your questions on integration by substitution." },
    { id: "pst-em-3", classId: CLASS_ID, type: "exam", examId: "exm-em-quiz2", offsetH: -24,
      title: "Quiz 2 is open for 3 days",
      body: "Quiz 2 covers applications of derivatives. You have 45 minutes once you start." },
    { id: "pst-em-9", classId: CLASS_ID, type: "exam", examId: "exm-em-practice", offsetH: -48,
      title: "Practice test available",
      body: "Try the Engineering Tools Practice Test to get used to the examination interface, calculator and formula reference. Up to 3 attempts." },
    { id: "pst-em-4", classId: CLASS_ID, type: "notification", offsetH: -3 * 24 + 10,
      title: "Prelim results released",
      body: "Prelim Examination scores and feedback are now visible in My Results." },
    { id: "pst-em-5", classId: CLASS_ID, type: "announcement", offsetH: -6 * 24 + 9,
      title: "Reminder: Quiz 1 closes tonight",
      body: "Quiz 1 on derivatives closes at 11:59 PM. Late attempts are not accepted." },
    { id: "pst-em-6", classId: CLASS_ID, type: "exam", examId: "exm-em-final", offsetH: -9 * 24 + 15,
      title: "Final Examination schedule posted",
      body: "The comprehensive Final Examination schedule is now in Classwork. It opens near the end of the term." },
    { id: "pst-em-7", classId: CLASS_ID, type: "announcement", offsetH: -20 * 24 + 8,
      title: "Welcome to Engineering Mathematics",
      body: "This is a DEMO class. Explore the Stream, Classwork, People and About tabs to see how examinations are announced, taken and graded." },
  ];

  /* Institution-wide academic events (days from today). */
  var academicEvents = [
    { id: "acad-midterm-week", title: "Midterm examination period", startD: 1, endD: 5, description: "Midterm examinations run across all engineering programs (demo)." },
    { id: "acad-holiday", title: "Holiday — no classes", startD: 12, endD: 12, description: "No classes or examinations scheduled (demo)." },
    { id: "acad-engweek", title: "Engineering Week", startD: 9, endD: 11, description: "College of Engineering activities and seminars (demo)." },
    { id: "acad-last-day", title: "Last day of regular classes", startD: 24, endD: 24, description: "Final examinations follow (demo)." },
  ];

  ExamApp.mockClassroomData = Object.freeze({
    classes: classes,
    roster: roster,
    exams: exams,
    posts: posts,
    academicEvents: academicEvents,
    demoClassId: CLASS_ID,
  });
})(window.ExamApp);
