/* Math core: symbol catalog, topic recommendations, answer format, checking.
   Run: node --test tests/math/                                            */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPage } = require("../security/harness");

const FILES = ["js/math/symbol-catalog.js", "js/math/topic-symbols.js", "js/math/math-answer.js", "js/math/math-check.js"];
function load() { return loadPage({ files: FILES }).ExamApp; }

/* ---------------- catalog ---------------- */

test("catalog: unique ids, required fields, basic always on", () => {
  const { mathCatalog: C } = load();
  const groupIds = new Set();
  for (const g of C.groups) {
    assert.ok(!groupIds.has(g.id), "duplicate group " + g.id);
    groupIds.add(g.id);
    const ids = new Set();
    for (const s of g.symbols) {
      assert.ok(!ids.has(s.id), `duplicate symbol ${g.id}:${s.id}`);
      ids.add(s.id);
      for (const f of ["latex", "label", "name"]) assert.ok(typeof s[f] === "string" && s[f].length, `${g.id}:${s.id} missing ${f}`);
    }
  }
  assert.deepEqual([...C.normalizeGroups([])], ["basic"]);
  assert.deepEqual([...C.normalizeGroups(["trig", "nope", "basic", "algebra"])], ["basic", "algebra", "trig"]);
});

test("catalog: every rule group exists in the catalog", () => {
  const { mathCatalog: C, mathTopics: T } = load();
  for (const r of T.rules) for (const g of r.groups) assert.ok(C.group(g), `${r.id} → unknown group ${g}`);
});

test("catalog: search stays inside the allowed groups", () => {
  const { mathCatalog: C } = load();
  const all = C.search(["basic", "trig"], "");
  assert.ok(all.every(s => s.group === "basic" || s.group === "trig"));
  assert.ok(C.search(["basic", "trig"], "integral").length === 0, "integral must not leak into a trig-only set");
  assert.ok(C.search(["basic", "integrals"], "integral").length >= 2);
  assert.equal(C.search(["basic", "trig"], "SINE")[0].id, "sin");
});

test("catalog: shortcuts only for enabled groups", () => {
  const { mathCatalog: C } = load();
  const basic = C.shortcutsFor([]);
  assert.equal(basic.sqrt, "\\sqrt{}");
  assert.equal(basic.pi, undefined, "pi needs the Greek group");
  assert.equal(C.shortcutsFor(["greek"]).pi, "\\pi");
  assert.equal(C.shortcutsFor(["integrals"]).int, "\\int \\,d");
});

/* ---------------- topic recommendations ---------------- */

test("topics: calculus subject recommends derivatives, limits and integrals, not matrices", () => {
  const { mathTopics: T } = load();
  const r = T.recommend({ subject: "Calculus 1", topics: ["Derivatives", "Limits"] });
  for (const g of ["basic", "derivatives", "limits", "integrals"]) assert.ok(r.groups.includes(g), "missing " + g);
  assert.ok(!r.groups.includes("matrices"));
  assert.ok(!r.groups.includes("electrical"));
  assert.ok(r.reasons.derivatives.some(x => /Derivatives|derivative/i.test(x)));
});

test("topics: deterministic and order-independent", () => {
  const { mathTopics: T } = load();
  const a = T.recommend({ subject: "Electrical Circuits 1", topics: ["Phasors", "Impedance"], description: "AC analysis" });
  const b = T.recommend({ subject: "Electrical Circuits 1", topics: ["Impedance", "Phasors"], description: "AC analysis" });
  assert.deepEqual([...a.groups], [...b.groups]);
  assert.ok(a.groups.includes("electrical") && a.groups.includes("trig") && a.groups.includes("greek"));
});

test("topics: weak words only count in subject/topics, not in free text", () => {
  const { mathTopics: T } = load();
  const free = T.recommend({ description: "What does the current mean for your work?" });
  assert.deepEqual([...free.groups], ["basic"], "ordinary sentence must not switch on electrical/statistics");
  const strong = T.recommend({ topics: ["Mean and median"] });
  assert.ok(strong.groups.includes("statistics"));
});

test("topics: word boundaries (sine ≠ business, ode ≠ code)", () => {
  const { mathTopics: T } = load();
  assert.deepEqual([...T.recommend({ description: "A business code review" }).groups], ["basic"]);
});

test("topics: question text can add groups; resolve() refines per question", () => {
  const { mathTopics: T } = load();
  const r = T.recommend({ subject: "Physics for Engineers", questions: ["Find the determinant of the matrix A."] });
  assert.ok(r.groups.includes("matrices"));
  const q = T.resolve(["basic", "physics", "greek"], { add: ["integrals"], remove: ["greek", "basic"] });
  assert.deepEqual([...q], ["basic", "integrals", "physics"], "basic can't be removed; greek removed; integrals added");
});

test("topics: empty input gives basics only", () => {
  const { mathTopics: T } = load();
  assert.deepEqual([...T.recommend({}).groups], ["basic"]);
});

/* ---------------- answer format ---------------- */

test("answer: normalize, emptiness and validation", () => {
  const { mathAnswer: A } = load();
  const v = A.normalize({ lines: [{ k: "m", v: "F=ma" }, { k: "x", v: "drop" }, { k: "t", v: "so" }], final: { latex: "24.5", unit: " N " }, extra: 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(v)), { v: 1, lines: [{ k: "m", v: "F=ma" }, { k: "t", v: "so" }], final: { latex: "24.5", unit: "N" } });
  assert.equal(A.validate(v).ok, true);
  assert.equal(A.isEmpty({ v: 1, lines: [{ k: "m", v: "\\placeholder{}" }], final: { latex: " ", unit: "" } }), true);
  assert.equal(A.isEmpty({ v: 1, lines: [], final: { latex: "3", unit: "" } }, { final: "off" }), true, "final ignored when off");
  assert.equal(A.validate({ v: 2, lines: [] }).ok, false);
  assert.equal(A.validate({ v: 1, lines: Array(61).fill({ k: "m", v: "x" }) }).errors[0].code, "TOO_MANY_LINES");
  assert.equal(A.validate({ v: 1, lines: [], final: { latex: "1", unit: "<script>" } }).ok, false);
});

test("answer: commands outside the allowed groups are reported, not removed", () => {
  const { mathAnswer: A } = load();
  const v = { v: 1, lines: [{ k: "m", v: "\\int x\\,dx" }, { k: "m", v: "\\sin\\left(x\\right)" }], final: { latex: "\\frac{1}{2}", unit: "" } };
  assert.deepEqual([...A.outsideCommands(v, ["trig"])], ["int"]);
  assert.deepEqual([...A.outsideCommands(v, ["trig", "integrals"])], []);
});

/* ---------------- checking ---------------- */

test("check: evaluation of the LaTeX subset", () => {
  const { mathCheck: M } = load();
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  near(M.evaluate("\\frac{8}{3}"), 8 / 3);
  near(M.evaluate("\\frac12"), 0.5);
  near(M.evaluate("2\\cdot3+4"), 10);
  near(M.evaluate("2^{10}"), 1024);
  near(M.evaluate("x^23", { x: 2 }), 12, "x^23 means x^2·3 in LaTeX");
  near(M.evaluate("\\sqrt{16}+\\sqrt[3]{27}"), 7);
  near(M.evaluate("\\sin\\left(\\frac{\\pi}{2}\\right)"), 1);
  near(M.evaluate("\\sin 30\\degree"), 0.5);
  near(M.evaluate("\\sin^{-1}\\left(1\\right)"), Math.PI / 2);
  near(M.evaluate("\\ln\\left(e^{2}\\right)"), 2);
  near(M.evaluate("\\log_{2}\\left(8\\right)"), 3);
  near(M.evaluate("\\left|-3\\right|+|-2|"), 5);
  near(M.evaluate("5!"), 120);
  near(M.evaluate("\\binom{5}{2}"), 10);
  near(M.evaluate("2\\pi r", { r: 1 }), 2 * Math.PI);
  near(M.evaluate("x_1+x_{2}", { x_1: 1, x_2: 2 }), 3);
  near(M.evaluate("3.2\\times10^{3}"), 3200);
  near(M.evaluate("F=ma=24.5"), 24.5);
  assert.ok(Number.isNaN(M.evaluate("\\frac{1}{0}")));
  assert.ok(Number.isNaN(M.evaluate("\\placeholder{}+1")));
});

test("check: equivalence is mathematical, not textual", () => {
  const { mathCheck: M } = load();
  const eq = (a, b) => M.equivalent(a, b).equal;
  assert.ok(eq("2x+2", "2\\left(x+1\\right)"));
  assert.ok(eq("\\frac{x^2-1}{x-1}", "x+1"));
  assert.ok(eq("\\sin^2x+\\cos^2x", "1"), "sin²x means (sin x)²");
  assert.ok(eq("\\left(\\sin x\\right)^2+\\left(\\cos x\\right)^2", "1"));
  const lnx = M.equivalent("e^{\\ln x}", "x");
  assert.ok(lnx.equal && lnx.domainDiffers, "e^(ln x) = x only for x > 0 → flagged for the teacher");
  assert.ok(!eq("2x+3", "2x+2"));
  assert.ok(!eq("x^2", "\\left|x\\right|^3"));
  assert.ok(!eq("\\sqrt{x^2}", "x"), "√(x²) = |x|, not x");
  assert.ok(eq("\\sqrt{x^2}", "\\left|x\\right|"));
  assert.ok(eq("0.5", "\\frac{1}{2}"));
  /* same inputs → same verdict (fixed seed) */
  assert.deepEqual(JSON.stringify(M.equivalent("x^3-x", "x(x-1)(x+1)")), JSON.stringify(M.equivalent("x^3-x", "x(x-1)(x+1)")));
});

test("check: domain restrictions", () => {
  const { mathCheck: M } = load();
  const r = M.equivalent("\\ln\\left(x^2\\right)", "2\\ln\\left(x\\right)");
  assert.ok(r.equal && r.domainDiffers, "equal only for x > 0 → flagged");
  const r2 = M.equivalent("\\ln\\left(x^2\\right)", "2\\ln\\left(x\\right)", { domain: { x: [0.1, 10] } });
  assert.ok(r2.equal && !r2.domainDiffers);
});

test("check: units parse and convert", () => {
  const { mathCheck: M } = load();
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
  near(M.convertUnit(1, "kN", "N"), 1000);
  near(M.convertUnit(1, "kg·m/s^2", "N"), 1);
  near(M.convertUnit(1, "kg m s⁻²", "N"), 1);
  near(M.convertUnit(2, "MPa", "N/mm^2"), 2);
  near(M.convertUnit(1500, "mA", "A"), 1.5);
  near(M.convertUnit(4.7, "kΩ", "Ω"), 4700);
  near(M.convertUnit(100, "°C", "K"), 373.15);
  near(M.convertUnit(180, "°", "rad"), Math.PI);
  near(M.convertUnit(1, "h", "min"), 60);
  near(M.convertUnit(36, "km/h", "m/s"), 10);
  assert.throws(() => M.convertUnit(1, "N", "J"), /can't be converted/);
  assert.throws(() => M.convertUnit(1, "blarg", "J"), /Unknown unit/);
});

test("check: significant figures", () => {
  const { mathCheck: M } = load();
  assert.equal(M.sigFigs("0.00450"), 3);
  assert.equal(M.sigFigs("24.5"), 3);
  assert.equal(M.sigFigs("1200"), 2);
  assert.equal(M.sigFigs("1200."), 4);
});

test("checkFinal: numeric with tolerance, variants and units", () => {
  const { mathCheck: M } = load();
  const key = { answers: ["24.5"], unit: "N", unitRequired: true, tolerance: { rel: 0.01 } };
  assert.equal(M.checkFinal({ latex: "24.5", unit: "N" }, key).status, "correct");
  assert.equal(M.checkFinal({ latex: "24.6", unit: "N" }, key).status, "correct", "within 1 %");
  assert.equal(M.checkFinal({ latex: "26", unit: "N" }, key).status, "incorrect");
  assert.equal(M.checkFinal({ latex: "0.0245", unit: "kN" }, key).status, "correct", "unit conversion");
  const noUnit = M.checkFinal({ latex: "24.5", unit: "" }, key);
  assert.equal(noUnit.status, "incorrect");
  assert.equal(noUnit.valueCorrect, true);
  assert.equal(noUnit.unitCorrect, false);
  assert.ok(noUnit.reasons.some(r => /Unit missing/.test(r)));
  assert.equal(M.checkFinal({ latex: "24.5", unit: "J" }, key).unitCorrect, false);
  assert.equal(M.checkFinal({ latex: "24.5\\,\\mathrm{N}", unit: "" }, key).status, "correct", "unit typed inside the value");
  assert.equal(M.checkFinal({ latex: "F=24.5", unit: "N" }, key).status, "correct", "F = … accepted");
  assert.equal(M.checkFinal({ latex: "\\frac{49}{2}", unit: "N" }, key).status, "correct");
  assert.equal(M.checkFinal({ latex: "", unit: "" }, key).status, "blank");
});

test("checkFinal: expressions, accepted variants and review cases", () => {
  const { mathCheck: M } = load();
  const key = { answers: ["\\frac{x^3}{3}+C", "\\frac{1}{3}x^3+C"] };
  assert.equal(M.checkFinal({ latex: "\\frac{1}{3}x^{3}+C" }, key).status, "correct");
  assert.equal(M.checkFinal({ latex: "\\frac{x^3}{3}" }, key).status, "incorrect", "missing + C");
  assert.equal(M.checkFinal({ latex: "x \\le 3" }, { answers: ["3"] }).status, "review", "inequalities → teacher");
  assert.equal(M.checkFinal({ latex: "\\pm 2" }, { answers: ["2"] }).status, "review");
  assert.equal(M.checkFinal({ latex: "3" }, { answers: [] }).status, "review", "no key → teacher");
  const sf = M.checkFinal({ latex: "24.50", unit: "N" }, { answers: ["24.5"], unit: "N", sigFigs: 3 });
  assert.equal(sf.status, "correct");
  assert.ok(sf.reasons.some(r => /significant/.test(r)), "sig-fig warning shown");
  const deg = M.checkFinal({ latex: "30\\degree" }, { answers: ["\\frac{\\pi}{6}"] });
  assert.equal(deg.status, "correct");
});
