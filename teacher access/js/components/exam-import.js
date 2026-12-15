/* ==========================================================================
   TEACHER ACCESS — examination import: read, check and clean a file
   BEFORE anything is sent to the database.

   ExamApp.examImport
     .fromJson(text)          an "icct-exam" export  -> result
     .fromSheet(rows)         a CSV / XLSX question sheet (rows from
                              ExamApp.adminImportFile)  -> result
     .template()              CSV text of the question-sheet template
     .summary(doc)            { questions, points, byType, sections }

   result = { doc, problems: [{ line?, message }], notes: [string] }
     problems  block the import (the teacher fixes the file)
     notes     things that were changed or left out on purpose

   Security: the file is untrusted. Every field is REBUILT from an allow-list
   with the database's own limits (academic_exam__validate_document), so
   nothing unexpected (extra keys, "__proto__", scripts, huge blobs, SVG or
   remote images) is stored. Dates are never trusted: the teacher sets new
   ones in the import dialog. The database re-checks everything again.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var FORMAT = "icct-exam";
  var TYPES = ["Quiz", "Practice Test", "Prelim Examination", "Midterm Examination", "Final Examination", "Special Examination"];
  var FORMATS = ["mixed", "mcq", "tf", "identification", "enumeration", "essay", "math"];
  var Q_TYPES = ["mcq", "tf", "identification", "enumeration", "essay", "math"];
  var TOOLS = ["calculator", "formulas"];
  var GRADING = ["final", "manual", "partial"];
  var ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
  var KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;                  // never "__proto__", "constructor" is harmless data
  var IMAGE_RE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
  var MAX_IMAGE_CHARS = Math.ceil(500 * 1024 * 4 / 3) + 40;      // the editor's 500 KB image limit, base64
  var LIMITS = { sections: 20, questions: 200, prompt: 4000, option: 500, options: 8, answerText: 200,
    idAnswers: 10, enumCount: 20, enumGroups: 30, enumAlts: 6, title: 160, instructions: 4000, guide: 4000 };

  /* ---- small helpers ------------------------------------------------------ */

  // Control characters out (tabs/newlines kept), Unicode normalized (Ñ = one character).
  function text(v, max) {
    if (v == null) return "";
    var s = String(v).normalize("NFC").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, "");
    return max ? s.slice(0, max) : s;
  }
  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function rid(p, used) {
    var id;
    do { id = p + Math.random().toString(36).slice(2, 9); } while (used[id]);
    used[id] = true;
    return id;
  }
  function points(v) {
    var n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).trim());
    if (!isFinite(n) || n <= 0 || n > 1000) return null;
    return Math.round(n * 100) / 100;
  }
  function int(v, lo, hi) {
    var n = typeof v === "number" ? v : /^\s*\d{1,4}\s*$/.test(String(v == null ? "" : v)) ? parseInt(v, 10) : NaN;
    return isFinite(n) && n >= lo && n <= hi && Math.floor(n) === n ? n : null;
  }
  function bool(v) {
    if (typeof v === "boolean") return v;
    var s = String(v == null ? "" : v).trim().toLowerCase();
    if (["true", "t", "yes", "y", "1", "tama", "totoo"].indexOf(s) !== -1) return true;
    if (["false", "f", "no", "n", "0", "mali"].indexOf(s) !== -1) return false;
    return null;
  }

  /* JSON-only deep copy for the editor's math settings: plain keys, limited
     depth, sizes and string lengths. */
  function plain(v, depth) {
    if (depth > 6) return null;
    if (v === null || typeof v === "boolean") return v;
    if (typeof v === "number") return isFinite(v) ? v : null;
    if (typeof v === "string") return text(v, LIMITS.prompt);
    if (Array.isArray(v)) return v.slice(0, 100).map(function (x) { return plain(x, depth + 1); });
    if (isObj(v)) {
      var o = {};
      Object.keys(v).slice(0, 60).forEach(function (k) { if (KEY_RE.test(k)) o[k] = plain(v[k], depth + 1); });
      return o;
    }
    return null;
  }

  /* ---- one question ------------------------------------------------------------
     -> { q } or { error } ; notes are pushed for dropped parts. */
  function cleanQuestion(raw, used, notes, where) {
    if (!isObj(raw)) return { error: "is not a question." };
    var type = String(raw.type || "");
    if (Q_TYPES.indexOf(type) === -1) return { error: "has an unsupported type (" + text(type, 30) + ")." };
    var prompt = text(raw.prompt, 0).trim();
    if (!prompt) return { error: "has no question text." };
    if (prompt.length > LIMITS.prompt) return { error: "has more than " + LIMITS.prompt + " characters of question text." };
    var pts = points(raw.points);
    if (pts == null) return { error: "needs points between 0.01 and 1000." };
    var id = typeof raw.id === "string" && ID_RE.test(raw.id) && !used[raw.id] ? raw.id : null;
    if (id) used[id] = true; else id = rid("q-", used);
    var q = { id: id, type: type, prompt: prompt, points: pts };

    if (type === "mcq") {
      var opts = Array.isArray(raw.options) ? raw.options : [];
      var seen = {}, list = [];
      for (var i = 0; i < opts.length; i++) {
        var o = opts[i];
        var label = isObj(o) ? text(o.label).trim() : "";
        if (!label) continue;
        if (label.length > LIMITS.option) return { error: "has a choice longer than " + LIMITS.option + " characters." };
        var oid = isObj(o) && typeof o.id === "string" && ID_RE.test(o.id) && !seen[o.id] ? o.id : null;
        if (!oid) { oid = "o" + (list.length + 1); while (seen[oid]) oid += "x"; }
        seen[oid] = true;
        var opt = { id: oid, label: label, _src: isObj(o) ? o.id : null };
        if (isObj(o) && typeof o.math === "string" && o.math.length <= 2000) opt.math = text(o.math);
        list.push(opt);
      }
      if (list.length < 2) return { error: "needs at least two choices." };
      if (list.length > LIMITS.options) return { error: "has more than " + LIMITS.options + " choices." };
      var ans = list.filter(function (x) { return x._src != null && x._src === raw.answer; })[0];
      if (!ans) return { error: "has no correct choice marked." };
      q.options = list.map(function (x) { var c = { id: x.id, label: x.label }; if (x.math) c.math = x.math; return c; });
      q.answer = ans.id;
    } else if (type === "tf") {
      var b = bool(raw.answer);
      if (b == null) return { error: "needs True or False as the answer." };
      q.answer = b;
    } else if (type === "identification") {
      var acc = (Array.isArray(raw.answer) ? raw.answer : [raw.answer]).map(function (s) { return text(s).trim(); }).filter(Boolean);
      if (!acc.length) return { error: "needs at least one accepted answer." };
      if (acc.length > LIMITS.idAnswers) return { error: "has more than " + LIMITS.idAnswers + " accepted answers." };
      if (acc.some(function (s) { return s.length > LIMITS.answerText; })) return { error: "has an accepted answer longer than " + LIMITS.answerText + " characters." };
      q.answer = acc;
    } else if (type === "enumeration") {
      var a = isObj(raw.answer) ? raw.answer : {};
      var groups = (Array.isArray(a.items) ? a.items : []).map(function (g) {
        return (Array.isArray(g) ? g : [g]).map(function (s) { return text(s).trim(); }).filter(Boolean);
      }).filter(function (g) { return g.length; });
      var count = int(a.count, 1, LIMITS.enumCount) || Math.min(groups.length, LIMITS.enumCount);
      if (!groups.length) return { error: "needs the accepted answers." };
      if (groups.length > LIMITS.enumGroups) return { error: "has more than " + LIMITS.enumGroups + " answer groups." };
      if (groups.length < count) return { error: "asks for " + count + " items but lists only " + groups.length + " answers." };
      if (groups.some(function (g) { return g.length > LIMITS.enumAlts || g.some(function (s) { return s.length > LIMITS.answerText; }); })) {
        return { error: "has an answer group that is too long (at most " + LIMITS.enumAlts + " alternatives of " + LIMITS.answerText + " characters)." };
      }
      q.answer = { count: count, items: groups };
    } else if (type === "essay") {
      q.answer = null;
      q.guide = text(raw.guide, LIMITS.guide);
    } else if (type === "math") {
      ["solution", "final"].forEach(function (k) { q[k] = ["required", "optional", "off"].indexOf(raw[k]) !== -1 ? raw[k] : "required"; });
      q.grading = GRADING.indexOf(raw.grading) !== -1 ? raw.grading : "manual";
      q.answer = isObj(raw.answer) ? plain(raw.answer, 1) : { answers: [], unit: "", unitRequired: false, showUnit: false, tolerance: {}, sigFigs: 0 };
      if (!Array.isArray(q.answer.answers)) q.answer.answers = [];
      q.rubric = Array.isArray(raw.rubric) ? plain(raw.rubric.slice(0, 10), 1) : [];
      q.symbols = isObj(raw.symbols) ? plain(raw.symbols, 1) : { add: [], remove: [] };
      q.guide = text(raw.guide, LIMITS.guide);
    }

    if (raw.image != null) {
      var img = raw.image;
      if (isObj(img) && typeof img.dataUrl === "string" && img.dataUrl.length <= MAX_IMAGE_CHARS && IMAGE_RE.test(img.dataUrl)) {
        q.image = { name: text(img.name, 200), dataUrl: img.dataUrl, alt: text(img.alt, 300) };
      } else {
        notes.push(where + ": its picture was left out (only PNG, JPEG, GIF or WebP up to 500 KB are kept).");
      }
    }
    return { q: q };
  }

  function cleanSections(rawSections, problems, notes, lineOf) {
    var used = {}, secUsed = {}, total = 0, out = [];
    if (!Array.isArray(rawSections)) { problems.push({ message: "The file has no question sections." }); return out; }
    if (rawSections.length > LIMITS.sections) problems.push({ message: "An examination can have at most " + LIMITS.sections + " parts; this file has " + rawSections.length + "." });
    rawSections.slice(0, LIMITS.sections).forEach(function (s, si) {
      if (!isObj(s) || !Array.isArray(s.questions)) { problems.push({ message: "Part " + (si + 1) + " has no question list." }); return; }
      var sid = typeof s.id === "string" && ID_RE.test(s.id) && !secUsed[s.id] ? s.id : null;
      if (sid) secUsed[sid] = true; else sid = rid("sec-", secUsed);
      var sec = { id: sid, title: text(s.title, LIMITS.title).trim() || "Part " + (out.length + 1), questions: [] };
      s.questions.forEach(function (rq, qi) {
        total++;
        var where = lineOf ? lineOf(si, qi) : "Part " + (si + 1) + ", question " + (qi + 1);
        if (total > LIMITS.questions) { if (total === LIMITS.questions + 1) problems.push({ message: "An examination can have at most " + LIMITS.questions + " questions." }); return; }
        var r = cleanQuestion(rq, used, notes, where);
        if (r.error) problems.push({ line: rq && rq._line, message: where + " " + r.error });
        else sec.questions.push(r.q);
      });
      if (sec.questions.length) out.push(sec);
    });
    if (!total) problems.push({ message: "The file has no questions." });
    return out;
  }

  function examFields(src, notes) {
    var doc = {
      title: text(src.title, LIMITS.title).trim(),
      type: TYPES.indexOf(src.type) !== -1 ? src.type : "Quiz",
      examType: FORMATS.indexOf(src.examType) !== -1 ? src.examType : "mixed",
      instructions: text(src.instructions, LIMITS.instructions),
      durationMinutes: int(src.durationMinutes, 5, 300) || 60,
      attemptsAllowed: int(src.attemptsAllowed, 1, 5) || 1,
      codeRequired: src.codeRequired === true,
      availableAt: "",
      deadline: "",
    };
    var set = isObj(src.settings) ? src.settings : {};
    doc.settings = {
      shuffleQuestions: set.shuffleQuestions !== false,
      shuffleChoices: set.shuffleChoices !== false,
      tools: (Array.isArray(set.tools) ? set.tools : []).filter(function (t, i, a) { return TOOLS.indexOf(t) !== -1 && a.indexOf(t) === i; }),
    };
    var info = isObj(src.info) ? src.info : {};
    var list = function (v) { return (Array.isArray(v) ? v : []).slice(0, 50).map(function (x) { return text(x, 120).trim(); }).filter(Boolean); };
    doc.info = { about: text(info.about, 2000), description: text(info.description, 4000), objectives: text(info.objectives, 4000),
      level: text(info.level, 60), topics: list(info.topics), subtopics: list(info.subtopics),
      gradingMethod: GRADING.indexOf(info.gradingMethod) !== -1 ? info.gradingMethod : "manual" };
    var m = isObj(src.math) ? src.math : {};
    doc.math = { groups: Array.isArray(m.groups) ? plain(m.groups.slice(0, 50), 1) : [], approved: false };
    if (m.approved === true) notes.push("The math symbol set must be approved again after import.");
    if (src.availableAt || src.deadline) notes.push("The opening and closing times from the file were not copied. Set new ones below.");
    if (src.type && TYPES.indexOf(src.type) === -1) notes.push("Unknown examination type in the file; it was set to Quiz.");
    if (src.durationMinutes != null && int(src.durationMinutes, 5, 300) == null) notes.push("The duration in the file was not valid; it was set to 60 minutes.");
    if (src.attemptsAllowed != null && int(src.attemptsAllowed, 1, 5) == null) notes.push("The number of attempts in the file was not valid; it was set to 1.");
    return doc;
  }

  /* ---- JSON export ------------------------------------------------------------ */

  function fromJson(raw) {
    var problems = [], notes = [], data;
    try { data = JSON.parse(String(raw || "").replace(/^﻿/, "")); }
    catch (e) { return { doc: null, problems: [{ message: "This file is not valid JSON." }], notes: notes }; }
    if (!isObj(data) || data.format !== FORMAT || !isObj(data.exam)) {
      return { doc: null, problems: [{ message: "This is not an examination exported from the Examination Center." }], notes: notes };
    }
    if (typeof data.formatVersion === "number" && data.formatVersion > 1) {
      notes.push("This file was made by a newer version; anything this version does not know was left out.");
    }
    var doc = examFields(data.exam, notes);
    doc.sections = cleanSections(data.exam.sections, problems, notes);
    return { doc: doc, problems: problems, notes: notes };
  }

  /* ---- CSV / XLSX question sheet --------------------------------------------------
     One question per row. Columns are found by name, in any order:
       section | type | question | points | choice_a … choice_h | answer | count | guide
     type:   mcq / multiple choice, tf / true or false, identification,
             enumeration, essay
     answer: mcq  -> the letter (A–H) or the exact text of the right choice
             tf   -> True / False
             identification -> accepted answers separated by |
             enumeration    -> items separated by ;  (alternatives with |)
             essay -> leave empty (guide = what to look for, optional)   */

  var COLS = {
    section: ["section", "part", "partname", "sectiontitle"],
    type: ["type", "questiontype", "kind", "format"],
    prompt: ["question", "prompt", "questiontext", "item", "text"],
    points: ["points", "point", "score", "pts", "marks"],
    answer: ["answer", "correctanswer", "key", "answerkey", "correct"],
    count: ["count", "itemsrequired", "required", "number"],
    guide: ["guide", "rubric", "notes", "grading"],
  };
  var TYPE_ALIAS = {
    mcq: "mcq", multiplechoice: "mcq", multiple: "mcq", mc: "mcq",
    tf: "tf", truefalse: "tf", trueorfalse: "tf", tof: "tf",
    identification: "identification", id: "identification", ident: "identification", shortanswer: "identification",
    enumeration: "enumeration", enum: "enumeration", list: "enumeration",
    essay: "essay",
  };
  function norm(s) { return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]/g, ""); }

  function fromSheet(rows) {
    var problems = [], notes = [];
    rows = (rows || []).filter(function (r) { return r && r.cells && r.cells.some(function (c) { return String(c == null ? "" : c).trim(); }); });
    if (!rows.length) return { doc: null, problems: [{ message: "The file is empty." }], notes: notes };
    var head = rows[0].cells.map(norm), map = {}, choiceCols = [];
    Object.keys(COLS).forEach(function (k) {
      for (var i = 0; i < head.length; i++) if (COLS[k].indexOf(head[i]) !== -1) { map[k] = i; return; }
    });
    head.forEach(function (hname, i) {
      var m = /^(?:choice|option|opt|ch)?([a-h])$/.exec(hname);
      if (m && (hname.length > 1 || i !== map.answer)) choiceCols.push({ letter: m[1].toUpperCase(), col: i });
    });
    choiceCols.sort(function (a, b) { return a.letter < b.letter ? -1 : 1; });
    if (map.prompt == null) return { doc: null, problems: [{ message: "Missing column: question." }], notes: notes };
    if (map.type == null) return { doc: null, problems: [{ message: "Missing column: type." }], notes: notes };
    var body = rows.slice(1);
    if (!body.length) return { doc: null, problems: [{ message: "The file has a header but no questions." }], notes: notes };
    if (body.length > LIMITS.questions) return { doc: null, problems: [{ message: "A sheet can have at most " + LIMITS.questions + " questions; this one has " + body.length + "." }], notes: notes };

    var cell = function (r, k) { return map[k] == null ? "" : String(r.cells[map[k]] == null ? "" : r.cells[map[k]]).trim(); };
    var sections = [], byTitle = {};
    body.forEach(function (r) {
      var title = cell(r, "section") || "Part 1";
      var key = title.toLowerCase();
      if (!byTitle[key]) { byTitle[key] = { title: title, questions: [] }; sections.push(byTitle[key]); }
      var type = TYPE_ALIAS[norm(cell(r, "type"))] || norm(cell(r, "type"));
      var q = { _line: r.line, type: type, prompt: cell(r, "prompt"), points: cell(r, "points") || (type === "essay" ? "10" : "1") };
      var ans = cell(r, "answer");
      if (type === "mcq") {
        q.options = choiceCols.map(function (c) { return { id: c.letter.toLowerCase(), label: String(r.cells[c.col] == null ? "" : r.cells[c.col]).trim() }; })
          .filter(function (o) { return o.label; });
        var letter = /^[A-Ha-h]$/.test(ans) ? ans.toLowerCase() : null;
        var byText = q.options.filter(function (o) { return o.label.toLowerCase() === ans.toLowerCase(); })[0];
        q.answer = letter || (byText ? byText.id : null);
      } else if (type === "tf") {
        q.answer = ans;
      } else if (type === "identification") {
        q.answer = ans.split("|");
      } else if (type === "enumeration") {
        q.answer = { count: cell(r, "count") || undefined, items: ans.split(";").map(function (g) { return g.split("|"); }) };
      } else if (type === "essay") {
        q.guide = cell(r, "guide");
      }
      byTitle[key].questions.push(q);
    });
    var lines = sections.map(function (s) { return s.questions.map(function (q) { return q._line; }); });
    var doc = examFields({}, []);
    doc.sections = cleanSections(sections, problems, notes, function (si, qi) { return "Row " + lines[si][qi]; });
    var types = {};
    doc.sections.forEach(function (s) { s.questions.forEach(function (q) { types[q.type] = true; }); });
    var t = Object.keys(types);
    doc.examType = t.length === 1 ? t[0] : "mixed";
    return { doc: doc, problems: problems, notes: notes };
  }

  function template() {
    var rows = [
      ["section", "type", "question", "points", "choice_a", "choice_b", "choice_c", "choice_d", "answer", "count", "guide"],
      ["Part I", "mcq", "What is the SI unit of force?", "1", "Joule", "Newton", "Watt", "Pascal", "B", "", ""],
      ["Part I", "tf", "Steel is an alloy of iron and carbon.", "1", "", "", "", "", "True", "", ""],
      ["Part II", "identification", "Give the chemical symbol of sodium.", "1", "", "", "", "", "Na", "", ""],
      ["Part II", "enumeration", "Name two laws of thermodynamics.", "2", "", "", "", "", "First law|law of energy conservation; Second law; Third law; Zeroth law", "2", ""],
      ["Part III", "essay", "Explain the factor of safety in structural design.", "10", "", "", "", "", "", "", "Definition, purpose, one example"],
    ];
    return "﻿" + rows.map(function (r) {
      return r.map(function (c) { return /[",\n\r]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(",");
    }).join("\r\n");
  }

  function summary(doc) {
    var byType = {}, n = 0, pts = 0;
    (doc && doc.sections || []).forEach(function (s) {
      s.questions.forEach(function (q) { n++; pts += q.points; byType[q.type] = (byType[q.type] || 0) + 1; });
    });
    return { questions: n, points: Math.round(pts * 100) / 100, byType: byType, sections: (doc && doc.sections || []).length };
  }

  ExamApp.examImport = Object.freeze({
    FORMAT: FORMAT, TYPES: TYPES.slice(), LIMITS: LIMITS,
    fromJson: fromJson, fromSheet: fromSheet, template: template, summary: summary,
  });
})(window.ExamApp = window.ExamApp || {});
