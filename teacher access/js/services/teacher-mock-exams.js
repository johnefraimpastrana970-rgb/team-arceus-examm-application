/* ==========================================================================
   ⚠ TEACHER MOCK — examinations, examination codes, uploads.
   FRONTEND SIMULATION ONLY (see teacher-mock.js).

   • Exam lifecycle: draft → pending → approved → published → archived
                     pending → returned → (edit) draft → pending …
     Formal types (config.exams.approvalTypes) always need department
     approval; the SERVER derives this from the type — the page cannot
     switch it off.
   • Exam codes come from a CSPRNG, are stored per exam, masked in lists,
     and every reveal is audited. Join attempts are validated against
     enrollment, exam window, code status and a per-student failure limit.
   • Uploads are re-validated here (extension, declared type AND the file's
     first bytes, size). A failed upload leaves no record behind.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var M = ExamApp._teacherMock;
  if (!M) return;
  var H = M.H, A = M.adapter, guard = H.guard, err = H.err;
  var X = H.tcfg.exams;

  /* ---- exam helpers ---------------------------------------------------------- */

  function fullView(st, e) {
    return Object.assign(H.examView(st, e), {
      instructions: e.instructions || "",
      info: cleanInfo(e.info),
      math: H.clone(e.math || { groups: [], approved: false, approvedAt: null }),
      settings: H.clone(e.settings || {}),
      sections: H.clone(e.sections || []),
      history: H.clone(e.history || []).reverse(),
      codeCount: st.codes.filter(function (c) { return c.examId === e.id && c.status !== "revoked"; }).length,
      uploadCount: st.uploads.filter(function (u) { return u.examId === e.id; }).length,
      submissionCount: st.submissions.filter(function (s) { return s.examId === e.id; }).length,
    });
  }

  var QTYPES = Object.keys(X.questionTypes);
  function safeId(v, prefix) { return /^[\w-]{1,40}$/.test(String(v || "")) ? String(v) : prefix + H.randomId(6).toLowerCase(); }

  /* ---- assessment details + math configuration ------------------------------- */
  var IL = X.infoLimits, XM = X.math;
  var UNIT_RE = /^[A-Za-z0-9°Ωμµ\/·*^\s.()\-]*$/;

  function textList(v, max, len) {
    var seen = {};
    return (Array.isArray(v) ? v : String(v || "").split(","))
      .map(function (s) { return H.str(s, len); }).filter(function (s) {
        var k = s.toLowerCase();
        if (!s || seen[k]) return false;
        seen[k] = true;
        return true;
      }).slice(0, max);
  }

  /* Symbol group ids: only ones the catalog knows (when it is loaded). */
  function groupIds(v) {
    var cat = ExamApp.mathCatalog;
    var ids = (Array.isArray(v) ? v : []).map(String).filter(function (g) { return /^[a-z]{2,20}$/.test(g); }).slice(0, 30);
    if (cat) ids = ids.filter(function (g) { return !!cat.group(g); });
    return ids.filter(function (g, i) { return ids.indexOf(g) === i; });
  }

  function cleanInfo(i) {
    i = i || {};
    return {
      about: H.str(i.about, IL.about),
      description: H.str(i.description, IL.description),
      objectives: H.str(i.objectives, IL.objectives),
      level: X.levels.indexOf(i.level) !== -1 ? i.level : "",
      topics: textList(i.topics, IL.topics, IL.topicLength),
      subtopics: textList(i.subtopics, IL.subtopics, IL.topicLength),
      gradingMethod: X.gradingMethods[i.gradingMethod] ? i.gradingMethod : "manual",
    };
  }

  function cleanMathQuestion(q, out) {
    var modes = XM.modes;
    out.solution = modes[q.solution] ? q.solution : "required";
    out.final = modes[q.final] ? q.final : "required";
    out.grading = X.gradingMethods[q.grading] ? q.grading : "manual";
    var a = q.answer && typeof q.answer === "object" ? q.answer : {};
    var rel = a.tolerance && +a.tolerance.rel;
    var unit = H.str(a.unit, 40);
    out.answer = {
      answers: (Array.isArray(a.answers) ? a.answers : []).map(function (x) { return H.str(x, 500); }).filter(Boolean).slice(0, XM.maxAnswers),
      unit: UNIT_RE.test(unit) ? unit : "",
      unitRequired: !!a.unitRequired,
      showUnit: !!a.showUnit,
      tolerance: rel > 0 ? { rel: Math.min(rel, XM.maxTolerancePct / 100) } : {},
      sigFigs: Math.max(0, Math.min(10, Math.round(+a.sigFigs || 0))),
    };
    out.rubric = (Array.isArray(q.rubric) ? q.rubric : []).slice(0, XM.maxRubric).map(function (r) {
      return { id: safeId(r && r.id, "r-"), label: H.str(r && r.label, 200), points: Math.max(0, Math.min(1000, +(r && r.points) || 0)) };
    }).filter(function (r) { return r.label || r.points; });
    var sym = q.symbols || {};
    out.symbols = { add: groupIds(sym.add), remove: groupIds(sym.remove).filter(function (g) { return g !== "basic"; }) };
    out.guide = H.str(q.guide, 2000);
    return out;
  }

  /* An expected answer the checker can't read can't be graded automatically. */
  function keyProblem(latex) {
    var c = ExamApp.mathCheck;
    if (!c) return "";
    try { c.parse(c.stripAssignment(latex).latex); return ""; }
    catch (e) { return e && (e.code === "UNSUPPORTED" || e.code === "RELATION") ? "unsupported" : "unreadable"; }
  }

  /* Keep only known fields of known shapes (the browser's copy is untrusted). */
  function cleanSections(sections) {
    return (Array.isArray(sections) ? sections : []).slice(0, 20).map(function (s, si) {
      return {
        id: safeId(s.id, "sec-"), title: H.str(s.title, 120) || "Part " + (si + 1),
        questions: (Array.isArray(s.questions) ? s.questions : []).slice(0, 200).map(function (q) {
          var type = QTYPES.indexOf(q.type) !== -1 ? q.type : "mcq";
          var out = { id: safeId(q.id, "q-"), type: type, prompt: H.str(q.prompt, 4000), points: Math.max(0, Math.min(1000, +q.points || 0)) };
          if (q.image && typeof q.image.dataUrl === "string" && /^data:image\/(png|jpeg);base64,/.test(q.image.dataUrl) && q.image.dataUrl.length < 700000) {
            out.image = { name: H.str(q.image.name, 120), dataUrl: q.image.dataUrl, alt: H.str(q.image.alt, 200) };
          }
          if (type === "mcq") {
            out.options = (Array.isArray(q.options) ? q.options : []).slice(0, 8).map(function (o) { return { id: safeId(o.id, "o"), label: H.str(o.label, 500) }; });
            out.answer = typeof q.answer === "string" ? q.answer : null;
          } else if (type === "tf") out.answer = q.answer === true || q.answer === false ? q.answer : null;
          else if (type === "identification") out.answer = (Array.isArray(q.answer) ? q.answer : []).map(function (a) { return H.str(a, 200); }).filter(Boolean).slice(0, 10);
          else if (type === "enumeration") {
            var a = q.answer || {};
            out.answer = { count: Math.max(1, Math.min(20, +a.count || 1)),
              items: (Array.isArray(a.items) ? a.items : []).slice(0, 30).map(function (v) { return (Array.isArray(v) ? v : [v]).map(function (x) { return H.str(x, 200); }).filter(Boolean).slice(0, 6); }).filter(function (v) { return v.length; }) };
          } else if (type === "math") cleanMathQuestion(q, out);
          else { out.answer = null; out.guide = H.str(q.guide, 2000); }
          return out;
        }),
      };
    });
  }

  /* Server-side validation. Drafts may be incomplete; submission may not. */
  function validateExam(st, e) {
    var issues = [];
    function add(path, message) { issues.push({ path: path, message: message }); }
    if (!e.title || e.title.length < 3) add("title", "Enter an examination title.");
    if (X.types.indexOf(e.type) === -1) add("type", "Choose the examination type.");
    var a = Date.parse(e.availableAt), d = Date.parse(e.deadline);
    if (!a || !d) add("availableAt", "Set when the examination opens and closes.");
    else {
      if (d <= a) add("deadline", "The closing time must be after the opening time.");
      else if (e.durationMinutes && (d - a) < e.durationMinutes * 60000) add("deadline", "The availability window is shorter than the duration.");
    }
    if (!(e.durationMinutes >= 5 && e.durationMinutes <= X.maxDurationMinutes)) add("durationMinutes", "Duration must be 5–" + X.maxDurationMinutes + " minutes.");
    if (!(e.attemptsAllowed >= 1 && e.attemptsAllowed <= X.maxAttempts)) add("attemptsAllowed", "Attempts must be 1–" + X.maxAttempts + ".");
    var info = e.info || {};
    if (!info.about || info.about.length < IL.aboutMin) add("about", "Describe what this assessment is about (at least " + IL.aboutMin + " characters).");
    if (!(info.topics && info.topics.length)) add("topics", "Add at least one topic covered.");
    var qs = H.allQuestions(e);
    if (!qs.length) add("questions", "Add at least one question.");
    if (qs.some(function (q) { return q.type === "math"; }) && !(e.math && e.math.approved)) {
      add("math", "Review and approve the math symbols students will see.");
    }
    (e.sections || []).forEach(function (s) { if (!s.questions.length) add("section:" + s.id, "\"" + s.title + "\" has no questions."); });
    qs.forEach(function (q, i) {
      var p = "q:" + q.id, n = "Question " + (i + 1);
      if (e.examType !== "mixed" && q.type !== e.examType) add(p, n + " is " + X.questionTypes[q.type] + ", but this is a " + X.formats[e.examType] + " examination.");
      if (!q.prompt) add(p, n + " has no question text.");
      if (!(q.points > 0)) add(p, n + " needs points greater than 0.");
      if (q.type === "mcq") {
        var opts = (q.options || []).filter(function (o) { return o.label; });
        if (opts.length < 2) add(p, n + " needs at least two answer choices.");
        if (!q.answer || !opts.some(function (o) { return o.id === q.answer; })) add(p, n + " has no correct answer selected.");
      }
      if (q.type === "tf" && typeof q.answer !== "boolean") add(p, n + " needs True or False marked as correct.");
      if (q.type === "identification" && !(q.answer && q.answer.length)) add(p, n + " needs at least one accepted answer.");
      if (q.type === "enumeration" && !(q.answer && q.answer.items.length >= q.answer.count)) add(p, n + " needs at least " + ((q.answer && q.answer.count) || 1) + " accepted items.");
      if (q.type === "math") validateMath(q, n, p, add);
    });
    return issues;
  }
  H.validateExam = validateExam;

  function validateMath(q, n, p, add) {
    var a = q.answer || {};
    var answers = a.answers || [];
    if (q.solution === "off" && q.final === "off") add(p, n + " needs a solution area, a final answer, or both.");
    if (q.grading === "final") {
      if (q.final === "off") add(p, n + " is graded on the final answer, but the final answer field is off.");
      else if (!answers.length) add(p, n + " needs an expected final answer.");
    }
    if (q.grading === "partial") {
      var rubric = q.rubric || [];
      if (!rubric.length) add(p, n + " uses partial credit, so add at least one step with points.");
      else {
        var sum = Math.round(rubric.reduce(function (s, r) { return s + r.points; }, 0) * 100) / 100;
        if (sum !== q.points) add(p, n + ": the partial-credit steps add up to " + sum + " point" + (sum === 1 ? "" : "s") + ", but the question is worth " + q.points + ".");
        if (rubric.some(function (r) { return !r.label; })) add(p, n + " has a partial-credit step without a description.");
      }
    }
    if (a.unitRequired && !a.unit) add(p, n + " requires a unit, but no expected unit is set.");
    answers.forEach(function (ans, i) {
      var problem = keyProblem(ans);
      var label = i === 0 ? "expected answer" : "accepted variant " + i;
      if (problem === "unreadable") add(p, n + ": the " + label + " can't be read. Check it in the answer tester.");
      else if (problem === "unsupported" && q.grading === "final") add(p, n + ": the " + label + " can't be checked automatically (inequality, ± or similar). Choose “Teacher reviews the solution” instead.");
    });
  }

  function history(e, status, by, note) { (e.history = e.history || []).push({ at: H.iso(H.now()), status: status, by: by, note: note }); }

  function applyInput(e, input) {
    if (input.title != null) e.title = H.str(input.title, 160);
    if (input.type != null && X.types.indexOf(input.type) !== -1) e.type = input.type;
    if (input.examType != null && X.formats[input.examType]) e.examType = input.examType;
    if (input.instructions != null) e.instructions = H.str(input.instructions, 4000);
    if (input.availableAt != null) e.availableAt = Date.parse(input.availableAt) ? H.iso(Date.parse(input.availableAt)) : "";
    if (input.deadline != null) e.deadline = Date.parse(input.deadline) ? H.iso(Date.parse(input.deadline)) : "";
    if (input.durationMinutes != null) e.durationMinutes = Math.round(+input.durationMinutes) || 0;
    if (input.attemptsAllowed != null) e.attemptsAllowed = Math.round(+input.attemptsAllowed) || 0;
    if (input.settings) {
      var s = input.settings;
      e.settings = { shuffleQuestions: !!s.shuffleQuestions, shuffleChoices: !!s.shuffleChoices,
        tools: (Array.isArray(s.tools) ? s.tools : []).filter(function (t) { return t === "calculator" || t === "formulas"; }) };
    }
    if (input.sections) e.sections = cleanSections(input.sections);
    if (input.info) e.info = cleanInfo(input.info);
    if (input.math) {
      var groups = groupIds(input.math.groups);
      var before = e.math || {};
      var approved = !!input.math.approved;
      var same = before.approved && JSON.stringify(before.groups || []) === JSON.stringify(groups);
      e.math = { groups: groups, approved: approved, approvedAt: approved ? (same ? before.approvedAt : H.iso(H.now())) : null };
    }
    if (input.codeRequired != null) e.codeRequired = !!input.codeRequired;
    e.requiresApproval = X.approvalTypes.indexOf(e.type) !== -1;     // server-derived
    if (H.examKind(e.type) === "quiz") e.codeRequired = false;        // quizzes are opened from the class
  }

  function editable(e) {
    if (e.status !== "draft" && e.status !== "returned") {
      throw err("EXAM_LOCKED", "This examination is " + e.status + " and can no longer be edited. Duplicate it to make a new version.");
    }
  }

  /* ---- examinations ------------------------------------------------------------ */

  A.listExams = guard(function (ctx, opts) {
    var ids = H.ownClassIds(ctx, { archived: true });
    var status = opts && opts.status;
    return ctx.state.exams.filter(function (e) { return ids.indexOf(e.classId) !== -1 && (!status || e.status === status); })
      .map(function (e) { return H.examView(ctx.state, e); })
      .sort(function (a, b) { return (b.updatedAt || "").localeCompare(a.updatedAt || ""); });
  });

  A.getExam = guard(function (ctx, examId) {
    H.authorize(ctx, "exam.view");
    var e = H.requireExam(ctx, examId);
    var v = fullView(ctx.state, e);
    v.issues = validateExam(ctx.state, e);
    return v;
  });

  A.saveExam = guard(function (ctx, input) {
    input = input || {};
    H.authorize(ctx, "exam.edit");
    return H.idem(ctx, input.idempotencyKey, "saveExam", function () {
      var st = ctx.state, t = H.iso(H.now()), e;
      if (input.id) {
        e = H.requireExam(ctx, input.id);
        editable(e);
        H.checkVersion(e, input.baseVersion, function (x) { return fullView(st, x); });
        if (input.classId && input.classId !== e.classId) e.classId = H.requireClass(ctx, input.classId, { active: true }).id;
        else H.requireClass(ctx, e.classId, { active: true });
        var wasReturned = e.status === "returned";
        applyInput(e, input);
        if (wasReturned) { e.status = "draft"; history(e, "draft", "You", "Edited after being returned."); }
        e.version++; e.updatedAt = t;
        H.audit(st, ctx.me, "exam.edit", e.title + " (" + H.allQuestions(e).length + " questions)");
      } else {
        var c = H.requireClass(ctx, input.classId, { active: true });
        e = { id: "exm-" + H.randomId(10).toLowerCase(), classId: c.id, status: "draft", version: 1, createdBy: ctx.me,
          title: "", type: "Quiz", examType: "mixed", instructions: "", availableAt: "", deadline: "", durationMinutes: 60,
          attemptsAllowed: 1, settings: { shuffleQuestions: true, shuffleChoices: true, tools: [] }, sections: [], history: [],
          info: cleanInfo({}), math: { groups: [], approved: false, approvedAt: null }, codeRequired: false };
        applyInput(e, input);
        e.updatedAt = t;
        history(e, "draft", "You", "Created.");
        st.exams.push(e);
        H.audit(st, ctx.me, "exam.create", (e.title || "Untitled examination") + " · " + H.classLabel(st, c));
      }
      return { exam: fullView(st, e), issues: validateExam(st, e) };
    });
  }, { write: true });

  A.duplicateExam = guard(function (ctx, examId, opts) {
    H.authorize(ctx, "exam.edit");
    return H.idem(ctx, opts && opts.idempotencyKey, "duplicateExam", function () {
      var st = ctx.state, src = H.requireExam(ctx, examId);
      var cls = H.ownClasses(ctx);
      var classId = cls.some(function (c) { return c.id === src.classId; }) ? src.classId : (cls[0] && cls[0].id);
      if (!classId) throw err("NOT_ALLOWED", "You have no active class to copy this examination into.");
      var e = H.clone(src);
      e.id = "exm-" + H.randomId(10).toLowerCase(); e.classId = classId; e.status = "draft"; e.version = 1;
      e.title = (src.title + " (copy)").slice(0, 160); e.createdBy = ctx.me; e.demoShared = false; e.resultsReleased = false;
      ["submittedAt", "decidedAt", "reviewNote"].forEach(function (k) { delete e[k]; });
      e.updatedAt = H.iso(H.now());
      e.history = [{ at: e.updatedAt, status: "draft", by: "You", note: "Duplicated from \"" + src.title + "\"." }];
      st.exams.push(e);
      H.audit(st, ctx.me, "exam.duplicate", src.title + " → " + e.title);
      return H.examView(st, e);
    });
  }, { write: true });

  A.submitExam = guard(function (ctx, examId, opts) {
    H.authorize(ctx, "exam.submit");
    var st = ctx.state, e = H.requireExam(ctx, examId);
    if (e.status !== "draft" && e.status !== "returned") throw err("NOT_ALLOWED", "Only drafts and returned examinations can be submitted.");
    H.checkVersion(e, opts && opts.baseVersion, function (x) { return fullView(st, x); });
    H.requireClass(ctx, e.classId, { active: true });
    var issues = validateExam(st, e);
    if (Date.parse(e.availableAt) <= H.now()) issues.push({ path: "availableAt", message: "Set an opening time in the future." });
    if (issues.length) throw err("INVALID_EXAM", "Fix " + issues.length + " problem" + (issues.length > 1 ? "s" : "") + " before submitting.", { issues: issues });
    var t = H.iso(H.now());
    e.submittedAt = t; e.version++; e.updatedAt = t; delete e.reviewNote;
    if (e.requiresApproval) {
      e.status = "pending";
      history(e, "pending", "You", "Submitted for department approval.");
      H.audit(st, ctx.me, "exam.submit", e.title);
    } else {
      e.status = "approved"; e.decidedAt = t;
      history(e, "approved", "System", "Approval is not required for a " + e.type + "; ready to publish.");
      H.audit(st, ctx.me, "exam.submit", e.title + " (no approval required)");
    }
    return H.examView(st, e);
  }, { write: true });

  A.publishExam = guard(function (ctx, examId, opts) {
    H.authorize(ctx, "exam.publish");
    var st = ctx.state, e = H.requireExam(ctx, examId);
    H.checkVersion(e, opts && opts.baseVersion, function (x) { return fullView(st, x); });
    H.requireClass(ctx, e.classId, { active: true });
    var direct = e.status === "draft" && !e.requiresApproval;
    if (direct) {
      H.authorize(ctx, "exam.publishDirect", e.title);
      var issues = validateExam(st, e);
      if (issues.length) throw err("INVALID_EXAM", "Fix " + issues.length + " problem(s) before publishing.", { issues: issues });
    } else if (e.status !== "approved") {
      H.audit(st, ctx.me, "exam.publish", e.title, "denied: approval required");
      st._keepAudit = true;
      throw err("APPROVAL_REQUIRED", e.requiresApproval
        ? "A " + e.type + " must be approved by the department before it can be published."
        : "Submit this examination first, or ask for the publish-without-approval permission.");
    }
    if (Date.parse(e.deadline) <= H.now()) throw err("VALIDATION", "The closing time has passed. Edit a copy with new dates.");
    var t = H.iso(H.now());
    e.status = "published"; e.version++; e.updatedAt = t;
    history(e, "published", "You", direct ? "Published directly (permission: publish without approval)." : "Published.");
    H.audit(st, ctx.me, "exam.publish", e.title + " · " + H.classLabel(st, st.classes[e.classId]));
    return H.examView(st, e);
  }, { write: true });

  A.archiveExam = guard(function (ctx, examId, opts) {
    H.authorize(ctx, "exam.edit");
    var st = ctx.state, e = H.requireExam(ctx, examId), t = H.now();
    H.checkVersion(e, opts && opts.baseVersion, function (x) { return fullView(st, x); });
    if (e.status === "published" && Date.parse(e.availableAt) <= t && Date.parse(e.deadline) > t) {
      throw err("EXAM_OPEN", "This examination is open to students right now. Archive it after it closes.");
    }
    if (e.status === "pending") throw err("NOT_ALLOWED", "This examination is waiting for approval. Ask the department to return it first.");
    e.status = "archived"; e.version++; e.updatedAt = H.iso(t);
    st.codes.forEach(function (c) { if (c.examId === e.id && c.status === "active") c.status = "inactive"; });
    history(e, "archived", "You", "Archived.");
    H.audit(st, ctx.me, "exam.archive", e.title);
    return H.examView(st, e);
  }, { write: true });

  /* ---- examination codes ---------------------------------------------------------- */

  function codeStatus(c) {
    if (c.status === "revoked") return "revoked";
    if (Date.parse(c.expiresAt) <= H.now()) return "expired";
    if ((c.singleUse && c.uses.length) || (c.maxUses && c.uses.length >= c.maxUses)) return "used";
    return c.status;            // active | inactive
  }
  function codeView(c) {
    return { id: c.id, examId: c.examId, masked: "••••••" + c.code.slice(-2), status: codeStatus(c), expiresAt: c.expiresAt,
      singleUse: !!c.singleUse, maxUses: c.maxUses, uses: c.uses.length, createdAt: c.createdAt };
  }
  function requireCode(ctx, codeId) {
    var c = ctx.state.codes.filter(function (x) { return x.id === codeId; })[0];
    if (!c) throw H.notFound("That code");
    H.requireExam(ctx, c.examId);           // ownership through the exam
    return c;
  }

  A.listExamCodes = guard(function (ctx, examId) {
    var e = H.requireExam(ctx, examId);
    H.authorize(ctx, "exam.code", e.title);
    return ctx.state.codes.filter(function (c) { return c.examId === e.id; }).map(codeView)
      .sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt); });
  });

  A.generateExamCode = guard(function (ctx, examId, opts) {
    opts = opts || {};
    var st = ctx.state, e = H.requireExam(ctx, examId);
    H.authorize(ctx, "exam.code", e.title);
    return H.idem(ctx, opts.idempotencyKey, "generateExamCode", function () {
      if (e.status !== "approved" && e.status !== "published") throw err("NOT_ALLOWED", "Codes can be generated only for approved or published examinations.");
      var exp = Date.parse(opts.expiresAt), t = H.now();
      if (!exp || exp <= t) throw err("VALIDATION", "Choose an expiry time in the future.", { field: "expiresAt" });
      if (exp > Date.parse(e.deadline) + H.DAY) throw err("VALIDATION", "A code cannot outlive the examination by more than one day.", { field: "expiresAt" });
      var max = opts.maxUses == null || opts.maxUses === "" ? null : Math.round(+opts.maxUses);
      if (max != null && !(max >= 1 && max <= 5000)) throw err("VALIDATION", "Maximum uses must be 1–5000, or leave it empty.", { field: "maxUses" });
      var code;
      do { code = H.randomId(H.tcfg.examCodes.length); } while (st.codes.some(function (c) { return c.code === code; }));
      var rec = { id: "code-" + H.randomId(10).toLowerCase(), examId: e.id, code: code, status: "active", expiresAt: H.iso(exp),
        singleUse: !!opts.singleUse, maxUses: max, uses: [], createdAt: H.iso(t), createdBy: ctx.me };
      st.codes.push(rec);
      H.audit(st, ctx.me, "exam.code.generate", e.title + " · code ••" + code.slice(-2));
      return { code: codeView(rec), plain: code };
    });
  }, { write: true });

  A.revealExamCode = guard(function (ctx, codeId) {
    var c = requireCode(ctx, codeId);
    H.authorize(ctx, "exam.code");
    H.audit(ctx.state, ctx.me, "exam.code.reveal", "code ••" + c.code.slice(-2));
    ctx.dirty = true;
    return { plain: c.code };
  });

  A.setExamCodeActive = guard(function (ctx, codeId, active) {
    var c = requireCode(ctx, codeId);
    H.authorize(ctx, "exam.code");
    if (c.status === "revoked") throw err("NOT_ALLOWED", "A revoked code cannot be used again. Generate a new one.");
    c.status = active ? "active" : "inactive";
    H.audit(ctx.state, ctx.me, active ? "exam.code.activate" : "exam.code.deactivate", "code ••" + c.code.slice(-2));
    return codeView(c);
  }, { write: true });

  A.revokeExamCode = guard(function (ctx, codeId) {
    var c = requireCode(ctx, codeId);
    H.authorize(ctx, "exam.code");
    c.status = "revoked";
    H.audit(ctx.state, ctx.me, "exam.code.revoke", "code ••" + c.code.slice(-2));
    return codeView(c);
  }, { write: true });

  /* MOCK-ONLY stand-in for the STUDENT side of joining with a code, so the
     validation rules can be tested from the dev panel / code page. The live
     backend runs this on the student API. */
  function simulateStudentJoin(rawCode, studentNo) {
    var st = H.load(), t = H.now();
    var cfgc = H.tcfg.examCodes, win = cfgc.joinWindowMinutes * 60000;
    var no = String(studentNo || "").trim();
    var log = (st.joinLog[no] || []).filter(function (x) { return t - x < win; });
    function refuse(code, message) {
      log.push(t); st.joinLog[no] = log; H.save(st);
      return { ok: false, code: code, message: message, failuresLeft: Math.max(0, cfgc.maxJoinFailures - log.length) };
    }
    if (log.length >= cfgc.maxJoinFailures) return { ok: false, code: "JOIN_BLOCKED", message: "Too many failed attempts. Try again in " + cfgc.joinWindowMinutes + " minutes.", failuresLeft: 0 };
    var code = String(rawCode || "").toUpperCase().replace(/[\s-]/g, "");
    var c = st.codes.filter(function (x) { return x.code === code; })[0];
    if (!c) return refuse("INVALID_CODE", "That code is not valid.");
    var s = codeStatus(c);
    if (s === "revoked" || s === "inactive") return refuse("CODE_INACTIVE", "This code is not active.");
    if (s === "expired") return refuse("CODE_EXPIRED", "This code has expired.");
    var e = st.exams.filter(function (x) { return x.id === c.examId; })[0];
    if (!e || e.status !== "published") return refuse("EXAM_NOT_OPEN", "This examination is not open.");
    if (Date.parse(e.availableAt) > t) return refuse("EXAM_NOT_OPEN", "This examination has not opened yet.");
    if (Date.parse(e.deadline) <= t) return refuse("EXAM_CLOSED", "This examination has closed.");
    var en = st.enrollments.filter(function (x) { return x.classId === e.classId && x.studentNo === no; })[0];
    if (!en || en.status !== "enrolled") return refuse("NOT_ELIGIBLE", "You are not enrolled in the class for this examination.");
    if (s === "used") return refuse("CODE_USED", "This code has already been used.");
    if (c.uses.some(function (u) { return u.studentNo === no; })) return refuse("CODE_USED", "You have already joined with this code.");
    c.uses.push({ studentNo: no, at: H.iso(t) });
    H.save(st);
    return { ok: true, code: "JOINED", message: "Joined " + e.title + "." };
  }

  /* ---- uploads ----------------------------------------------------------------------- */

  var MAGIC = { "application/pdf": "%PDF", "image/png": "\u0089PNG", "image/jpeg": "ÿØÿ", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "PK" };

  function uploadView(st, u) {
    var e = st.exams.filter(function (x) { return x.id === u.examId; })[0];
    return { id: u.id, examId: u.examId, examTitle: e ? e.title : "", classLabel: e ? H.classLabel(st, st.classes[e.classId]) : "",
      name: u.name, type: u.type, size: u.size, uploadedAt: u.uploadedAt, version: u.version, scan: u.scan,
      previewable: u.type === "application/pdf" || u.type.indexOf("image/") === 0 };
  }

  function requireUpload(ctx, id) {
    var u = ctx.state.uploads.filter(function (x) { return x.id === id; })[0];
    if (!u) throw H.notFound("That file");
    H.requireExam(ctx, u.examId);
    return u;
  }

  /* Server-side file checks. Never trusts the name or declared type alone. */
  function checkFile(f) {
    f = f || {};
    var U = H.tcfg.uploads;
    var name = H.str(f.name, 150).replace(/[\\/:*?"<>|]+/g, "_");
    var ext = (name.split(".").pop() || "").toLowerCase();
    var rule = U.accept[f.type];
    if (!name || !rule || rule.ext.indexOf(ext) === -1) throw err("FILE_TYPE", "This file type is not allowed. Allowed: " + Object.keys(U.accept).map(function (k) { return U.accept[k].label; }).join(", ") + ".");
    if (!(f.size > 0)) throw err("FILE_EMPTY", "The file is empty.");
    if (f.size > U.maxBytes) throw err("FILE_TOO_LARGE", "Files must be 20 MB or smaller.");
    if (f.size > U.mockMaxBytes) throw err("FILE_TOO_LARGE", "In mock mode files must be 2 MB or smaller (browser storage limit). The live limit is 20 MB.");
    var m = /^data:([^;]+);base64,(.*)$/.exec(f.dataUrl || "");
    if (!m) throw err("FILE_UNREADABLE", "The file could not be read. Nothing was saved.");
    var head = "";
    try { head = atob(m[2].slice(0, 16)); } catch (e) { /* bad data */ }
    if (head.indexOf(MAGIC[f.type]) !== 0) throw err("FILE_CONTENT", "The file's contents do not match its type (" + rule.label + "). Nothing was saved.");
    if (H.flags().failUploads) throw err("UPLOAD_FAILED", "The upload was interrupted before the server confirmed it. Nothing was saved — try again.");
    return { name: name, type: f.type, size: f.size, dataUrl: f.dataUrl };
  }

  function storeContent(id, dataUrl) {
    try { localStorage.setItem(H.FILE_PREFIX + id, dataUrl); }
    catch (e) { throw err("STORAGE_FULL", "The mock file store in this browser is full. Nothing was saved — remove a file or reset the mock data."); }
  }

  A.listUploads = guard(function (ctx, opts) {
    var ids = H.ownClassIds(ctx, { archived: true });
    var examId = opts && opts.examId;
    if (examId) H.requireExam(ctx, examId);
    var st = ctx.state;
    var mine = st.exams.filter(function (e) { return ids.indexOf(e.classId) !== -1; }).map(function (e) { return e.id; });
    return st.uploads.filter(function (u) { return mine.indexOf(u.examId) !== -1 && (!examId || u.examId === examId); })
      .map(uploadView.bind(null, st)).sort(function (a, b) { return b.uploadedAt.localeCompare(a.uploadedAt); });
  });

  A.uploadFile = guard(function (ctx, examId, file) {
    var st = ctx.state, e = H.requireExam(ctx, examId);
    H.authorize(ctx, "upload.manage", e.title);
    return H.idem(ctx, file && file.idempotencyKey, "uploadFile", function () {
      if (e.status === "archived") throw err("NOT_ALLOWED", "Archived examinations cannot receive new files.");
      var f = checkFile(file);
      var id = "upl-" + H.randomId(12).toLowerCase();
      storeContent(id, f.dataUrl);
      var rec = { id: id, examId: e.id, name: f.name, type: f.type, size: f.size, uploadedAt: H.iso(H.now()), version: 1,
        scan: "not scanned — no scanner in mock mode", uploadedBy: ctx.me };
      st.uploads.push(rec);
      H.audit(st, ctx.me, "upload.create", f.name + " → " + e.title);
      try { H.save(st); } catch (x) { localStorage.removeItem(H.FILE_PREFIX + id); throw x; }   // no orphan file, no false record
      return uploadView(st, rec);
    });
  }, { write: true });

  A.replaceUpload = guard(function (ctx, uploadId, file) {
    var st = ctx.state, u = requireUpload(ctx, uploadId);
    H.authorize(ctx, "upload.manage");
    H.checkVersion(u, file && file.baseVersion, uploadView.bind(null, st));
    var f = checkFile(file);
    var old = localStorage.getItem(H.FILE_PREFIX + u.id);
    storeContent(u.id, f.dataUrl);
    var prev = { name: u.name, type: u.type, size: u.size };
    u.name = f.name; u.type = f.type; u.size = f.size; u.uploadedAt = H.iso(H.now()); u.version++;
    H.audit(st, ctx.me, "upload.replace", prev.name + " → " + f.name);
    try { H.save(st); } catch (x) {
      if (old) localStorage.setItem(H.FILE_PREFIX + u.id, old);
      Object.assign(u, prev); u.version--;
      throw x;
    }
    return uploadView(st, u);
  }, { write: true });

  A.removeUpload = guard(function (ctx, uploadId) {
    var st = ctx.state, u = requireUpload(ctx, uploadId);
    H.authorize(ctx, "upload.manage");
    st.uploads = st.uploads.filter(function (x) { return x.id !== u.id; });
    try { localStorage.removeItem(H.FILE_PREFIX + u.id); } catch (e) { /* ignore */ }
    H.audit(st, ctx.me, "upload.remove", u.name);
    return { removed: true };
  }, { write: true });

  /* Content only after authorization; pages turn it into a short-lived
     blob: URL. There is no public URL to a private examination file. */
  A.getUploadContent = guard(function (ctx, uploadId) {
    var u = requireUpload(ctx, uploadId);
    var data = null;
    try { data = localStorage.getItem(H.FILE_PREFIX + u.id); } catch (e) { /* ignore */ }
    if (!data) throw err("FILE_MISSING", "The stored file content is missing in this browser.");
    H.audit(ctx.state, ctx.me, "upload.download", u.name);
    ctx.dirty = true;
    return { name: u.name, type: u.type, dataUrl: data };
  });

  /* ---- mock-only tools ------------------------------------------------------------ */

  H.tools = H.tools || {};
  H.tools.simulateStudentJoin = simulateStudentJoin;
  H.tools.pendingExams = function () {
    var st = H.load();
    return st.exams.filter(function (e) { return e.status === "pending"; }).map(function (e) {
      return { id: e.id, title: e.title, classLabel: H.classLabel(st, st.classes[e.classId]), teacherId: st.classes[e.classId].teacherId };
    });
  };
  /* Simulated DEPARTMENT decision (there is no Super Admin module yet). */
  H.tools.decideExam = function (examId, approve, note) {
    var st = H.load();
    var e = st.exams.filter(function (x) { return x.id === examId && x.status === "pending"; })[0];
    if (!e) return false;
    var t = H.iso(H.now());
    e.status = approve ? "approved" : "returned"; e.decidedAt = t; e.version++; e.updatedAt = t;
    if (!approve) e.reviewNote = note || "Returned for changes.";
    history(e, e.status, "Department (simulated)", approve ? "Approved." : e.reviewNote);
    var teacherId = st.classes[e.classId].teacherId;
    H.notify(st, teacherId, { type: "approval", priority: approve ? "normal" : "high",
      title: (approve ? "Examination approved: " : "Examination returned: ") + e.title,
      body: approve ? "Approved by the department. You can publish it when ready." : e.reviewNote, examId: e.id });
    H.save(st);
    return true;
  };
  H.tools.codeSamples = function () {
    var st = H.load();
    return st.codes.filter(function (c) { return codeStatus(c) === "active"; }).slice(0, 4).map(function (c) {
      var e = st.exams.filter(function (x) { return x.id === c.examId; })[0];
      var en = st.enrollments.filter(function (x) { return e && x.classId === e.classId && x.status === "enrolled"; })[0];
      return { code: c.code, exam: e ? e.title : "", sampleStudent: en ? en.studentNo : null };
    });
  };
})(window.ExamApp);
