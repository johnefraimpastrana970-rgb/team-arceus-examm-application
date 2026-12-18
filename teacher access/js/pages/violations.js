/* ==========================================================================
   TEACHER ACCESS — Examination Violation Monitoring (violations.html).

   The teacher's OWN quizzes and examinations only (checked by the server).
   A spreadsheet-style report whose first four columns are, in this order:
       Name | Student ID | Violation Type | Timestamp
   New records appear without a reload: a private Supabase Realtime channel
   (violations:exam:<id>) sends a signal, and the page reads the records again
   through its RPCs, so a reconnect can never duplicate a row. Without
   Realtime the page checks every 20 seconds.

   A record is an objective log, not a verdict: reviews are kept separately
   and never change a grade. Data: teacher_list_violation_exams,
   teacher_list_exam_violations, teacher_exam_violation_summary,
   teacher_student_violation_history, teacher_review_exam_violation,
   teacher_log_violation_report (live database only).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var X = ExamApp.xlsxWriter;

  /* The report's required columns, in the required order. */
  var COLUMNS = [["name", "Name"], ["studentId", "Student ID"], ["violationType", "Violation Type"], ["timestamp", "Timestamp"]];
  var EXTRA = ["Assessment", "Assessment Type", "Repeat", "Details", "Review", "Event ID"];

  var KINDS = [["tab-hidden", "Switched tab"], ["window-blur", "Window lost focus"], ["fullscreen-exit", "Exited full screen"],
    ["copy", "Copy attempt"], ["cut", "Cut attempt"], ["paste", "Paste attempt"], ["drop", "Drag-and-drop attempt"],
    ["right-click", "Right-click attempt"], ["shortcut", "Restricted keyboard shortcut"], ["screenshot", "Screenshot key pressed"],
    ["print", "Print attempt"], ["pointer-left", "Pointer left the exam screen"], ["split-screen", "Window resized or split"],
    ["second-display", "Second display connected"], ["page-left", "Page closed or reloaded"],
    ["session-interrupted", "Session interrupted"], ["repeated", "Repeated violations"], ["access-denied", "Unauthorized access attempt"]];
  var DECISIONS = [["no-issue", "No issue"], ["technical", "Technical problem"], ["follow-up", "Needs follow-up"], ["confirmed", "Confirmed"]];
  var POLL_MS = 20000, SAFETY_MS = 60000, REPEAT_AT = 3;

  var fmtStamp = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
  function stamp(iso) { var d = new Date(iso); return isNaN(d) ? "—" : fmtStamp.format(d); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function sheetStamp(iso) {
    var d = new Date(iso);
    return isNaN(d) ? "" : d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }
  function slug(s) { return String(s || "report").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "report"; }
  function stat(label, value, warn, note, text) {
    return h("li", { class: "cr-stat cut-frame" + (warn ? " t-mon__stat--warn" : "") + (text ? " t-vio__stat--text" : "") }, [
      h("span", { class: "cr-stat__value" }, String(value)), h("span", { class: "cr-stat__label" }, label),
      note ? h("span", { class: "t-cell-note" }, note) : null]);
  }
  function typeCell(r) {
    return h("span", null, [r.violationType,
      r.repeat > 1 ? h("span", { class: "t-sheet__tag" }, "×" + r.repeat) : null,
      r.detail ? h("span", { class: "t-sheet__tag" }, r.detail) : null,
      r.maybeTechnical ? h("span", { class: "t-sheet__tag t-sheet__tag--tech", title: "A notification, a slow connection or a closed lid can cause this." }, "may be technical") : null]);
  }

  T.page("violations", function (ctx) {
    var A = ExamApp.portalAcademicApi && ExamApp.portalAcademicApi.teacher;
    var state = { examId: T.param("exam") || "", q: "", studentId: T.param("student") || "", kind: "", from: "", to: "", review: "",
      sort: "timestamp", dir: "desc", page: 1, pageSize: 50 };
    var exams = [], summary = null, list = null, seenMax = null, channel = null, liveState = "connecting";
    var pollTimer = null, safetyTimer = null, signalTimer = null, busy = false, again = false;

    var btnXlsx = T.btn("Export to Excel", { onClick: function () { exportReport("xlsx", "filtered"); } });
    var btnCsv = T.btn("Export to CSV", { onClick: function () { exportReport("csv", "filtered"); } });
    var btnAll = T.btn("Download all records", { onClick: function () { exportReport("xlsx", "all"); } });
    ctx.root.appendChild(T.pageHead("Examination Violation Monitoring",
      "Restriction events recorded while your students take your quizzes and examinations. New records appear as they happen.",
      [btnXlsx, btnCsv, btnAll]));

    var box = h("div");
    ctx.root.appendChild(box);
    if (!A || typeof A.listExamViolations !== "function" || !(ctx.session && ctx.session.identitySession)) {
      [btnXlsx, btnCsv, btnAll].forEach(function (b) { b.disabled = true; });
      T.empty(box, "Violation Monitoring needs the live portal", "Sign in with your Employee ID to see the records of your examinations.");
      return;
    }

    /* ---- layout --------------------------------------------------------------------- */
    var examSel = T.field({ label: "Quiz or examination", type: "select", options: [["", "Loading…"]], cls: "t-vio__exam" });
    var live = h("span", { class: "t-vio__live", role: "status", "aria-live": "polite" }, "Connecting…");
    var summaryBox = h("div");
    var fq = T.field({ label: "Search name or student ID", placeholder: "e.g. Dela Cruz or 24-10001", maxlength: 100, cls: "t-vio__q" });
    var fStudent = T.field({ label: "Student", type: "select", options: [["", "All students"]] });
    var fKind = T.field({ label: "Violation type", type: "select", options: [["", "All types"]].concat(KINDS) });
    var fFrom = T.field({ label: "From", type: "datetime-local" });
    var fTo = T.field({ label: "To", type: "datetime-local" });
    var fReview = T.field({ label: "Review", type: "select", options: [["", "Any"], ["none", "Not reviewed"]].concat(DECISIONS) });
    var fSize = T.field({ label: "Rows per page", type: "select", options: [["25", "25"], ["50", "50"], ["100", "100"], ["200", "200"]], value: "50" });
    var clearBtn = T.btn("Clear filters", { onClick: function () {
      fq.input.value = ""; fStudent.input.value = ""; fKind.input.value = ""; fFrom.input.value = ""; fTo.input.value = ""; fReview.input.value = "";
      readFilters(); state.page = 1; loadList(true);
    } });
    var meta = h("div", { class: "t-vio__meta" });
    var sheetBox = h("div");
    var pagerBox = h("div");
    var studentsBox = h("div");

    box.appendChild(h("div", { class: "t-vio__bar" }, [examSel.wrap, live]));
    box.appendChild(summaryBox);
    box.appendChild(T.section("Violation records", h("div", null, [
      h("div", { class: "t-vio__filters", role: "search", "aria-label": "Filter the records" },
        [fq.wrap, fStudent.wrap, fKind.wrap, fFrom.wrap, fTo.wrap, fReview.wrap, fSize.wrap, h("div", { class: "t-row-actions" }, clearBtn)]),
      meta, sheetBox, pagerBox])));
    box.appendChild(studentsBox);
    box.appendChild(h("p", { class: "text-muted t-vio__fair" },
      "A record describes what the examination page detected; it is not a finding of cheating. A window losing focus or a dropped connection " +
      "can have an innocent cause. No record changes a grade. Review a record to note your decision; the student can appeal through the Appeal Center, " +
      "and the Super Admin can investigate disputed records."));

    /* ---- filters ---------------------------------------------------------------------- */
    function readFilters() {
      state.q = fq.input.value.trim();
      state.studentId = fStudent.input.value;
      state.kind = fKind.input.value;
      state.from = fFrom.input.value ? T.fromLocalInput(fFrom.input.value) : "";
      state.to = fTo.input.value ? T.fromLocalInput(fTo.input.value) : "";
      state.review = fReview.input.value;
      state.pageSize = Number(fSize.input.value) || 50;
      T.setParam("student", state.studentId);
    }
    var filterTimer = null;
    function onFilter() { clearTimeout(filterTimer); filterTimer = setTimeout(function () { readFilters(); state.page = 1; loadList(true); }, 300); }
    fq.input.addEventListener("input", onFilter);
    [fStudent, fKind, fFrom, fTo, fReview, fSize].forEach(function (f) { f.input.addEventListener("change", onFilter); });
    function params(extra) {
      return Object.assign({ examId: state.examId, q: state.q, studentId: state.studentId, kind: state.kind, from: state.from, to: state.to,
        review: state.review, sort: state.sort, dir: state.dir, page: state.page, pageSize: state.pageSize }, extra || {});
    }

    /* ---- live updates -------------------------------------------------------------------- */
    function setLive(s, info) {
      liveState = s;
      live.className = "t-vio__live" + (s === "live" ? " is-live" : " is-wait");
      live.textContent = s === "live" ? "Live — new records appear automatically"
        : s === "reconnecting" ? "Reconnecting… checking every 20 seconds meanwhile"
        : s === "unavailable" ? "Checking for new records every 20 seconds"
        : "Connecting…";
      if (s === "live" && info && info.reconnected) refresh();
      schedulePoll();
    }
    function openChannel() {
      if (channel) channel.close();
      channel = null;
      if (!state.examId || !ExamApp.realtimeChannel) { setLive("unavailable"); return; }
      channel = ExamApp.realtimeChannel.open({ portal: "teacher", topic: "violations:exam:" + state.examId,
        onSignal: function (p) { if (!p || !p.examId || p.examId === state.examId) scheduleRefresh(); }, onStatus: setLive });
    }
    function scheduleRefresh() { clearTimeout(signalTimer); signalTimer = setTimeout(refresh, 700); }
    /* While not live, check every 20 s. A status change never restarts a check that is already waiting. */
    function schedulePoll() {
      if (liveState === "live") { clearTimeout(pollTimer); pollTimer = null; return; }
      if (pollTimer) return;
      pollTimer = setTimeout(function () { pollTimer = null; if (document.visibilityState === "visible") refresh(); schedulePoll(); }, POLL_MS);
    }
    function scheduleSafety() {
      clearInterval(safetyTimer);
      safetyTimer = setInterval(function () { if (document.visibilityState === "visible") refresh(); }, SAFETY_MS);
    }
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && state.examId) refresh(); });
    window.addEventListener("pagehide", function () { if (channel) channel.close(); });

    /* Quiet reload (no busy state): summary and the current page. */
    function refresh() {
      if (!state.examId) return;
      if (busy) { again = true; return; }
      busy = true;
      Promise.all([A.examViolationSummary(state.examId), A.listExamViolations(params())]).then(function (r) {
        summary = r[0]; renderSummary(); renderStudents();
        list = r[1]; renderList();
      }, function (err) {
        if (T.handleAuth(err)) return;
        meta.textContent = "Update failed (" + ui.errorMessage(err) + "). Trying again shortly.";
      }).then(function () { busy = false; if (again) { again = false; refresh(); } });
    }

    /* ---- exams ------------------------------------------------------------------------------ */
    function examLabel(e) {
      return (e.openNow ? "● Live · " : "") + e.title + " · " + e.classLabel + " · " + (e.assessmentType === "QUIZ" ? "Quiz" : e.type) +
        " (" + e.violations + (e.violations === 1 ? " record)" : " records)");
    }
    function loadExams() {
      return A.listViolationExams().then(function (rows) {
        exams = rows;
        examSel.input.innerHTML = "";
        if (!rows.length) {
          examSel.input.appendChild(h("option", { value: "" }, "No posted quizzes or examinations yet"));
          examSel.input.disabled = true;
          return false;
        }
        rows.forEach(function (e) { examSel.input.appendChild(h("option", { value: e.id }, examLabel(e))); });
        if (!rows.some(function (e) { return e.id === state.examId; })) state.examId = rows[0].id;
        examSel.input.value = state.examId;
        return true;
      });
    }
    examSel.input.addEventListener("change", function () { selectExam(examSel.input.value); });

    function selectExam(id) {
      state.examId = id;
      state.page = 1; state.studentId = ""; fStudent.input.value = "";
      T.setParam("exam", id); T.setParam("student", "");
      seenMax = null; list = null;
      openChannel();
      scheduleSafety();
      A.logViolationReport({ examId: id, action: "view" }).catch(function () { /* the report still opens */ });
      T.loadRegion(summaryBox, "Loading the summary", function () {
        return A.examViolationSummary(id).then(function (s) { summary = s; renderSummary(); renderStudents(); });
      });
      loadList(true);
    }

    /* ---- summary ------------------------------------------------------------------------------ */
    function renderSummary() {
      var s = summary, e = s.exam || {};
      summaryBox.innerHTML = "";
      var when = e.availableAt ? stamp(e.availableAt) + (e.deadline ? " – " + stamp(e.deadline) : "") : "Not scheduled";
      var dur = e.durationMinutes ? e.durationMinutes + " min" : "—";
      summaryBox.appendChild(h("ul", { class: "cr-stats", "aria-label": "Summary of " + (e.title || "the assessment") }, [
        stat("Total violations", s.total, s.total > 0),
        stat("Students flagged", s.students + (e.studentsStarted ? " of " + e.studentsStarted : ""), s.students > 0),
        stat("Most frequent", s.top ? s.top.label : "—", false, s.top ? s.top.count + (s.top.count === 1 ? " record" : " records") : null, true),
        stat("Students with repeated violations", s.repeatedStudents, s.repeatedStudents > 0, REPEAT_AT + " or more records"),
        stat("Reviewed", s.reviewed + " of " + s.total),
      ]));
      summaryBox.appendChild(T.kv([
        ["Assessment", (e.title || "—") + " · " + (e.assessmentType === "QUIZ" ? "Quiz" : (e.type || "Examination"))],
        ["Class", e.classLabel],
        ["Date", when],
        ["Duration", dur + (e.firstStartedAt ? " · first start " + stamp(e.firstStartedAt) : "") + (e.lastSubmittedAt ? " · last submission " + stamp(e.lastSubmittedAt) : "")],
        ["By type", s.kinds.length ? h("ul", { class: "t-vio__kinds" }, s.kinds.map(function (k) { return h("li", null, k.label + " · " + k.count); })) : "No records"],
      ]));
      var cur = fStudent.input.value;
      fStudent.input.innerHTML = "";
      fStudent.input.appendChild(h("option", { value: "" }, "All students"));
      s.perStudent.forEach(function (p) { fStudent.input.appendChild(h("option", { value: p.studentId }, p.name + " · " + p.studentId + " (" + p.count + ")")); });
      fStudent.input.value = cur || state.studentId || "";
    }

    function renderStudents() {
      var s = summary;
      studentsBox.innerHTML = "";
      studentsBox.appendChild(T.section("Violations per student", s.perStudent.length ? T.table([
        { label: "Name", render: function (p) { return h("button", { type: "button", class: "t-sheet__link", onclick: function () { openHistory(p.studentId); } }, p.name); } },
        { label: "Student ID", render: function (p) { return p.studentId; } },
        { label: "Violations", num: true, render: function (p) { return p.repeated ? h("strong", { class: "t-cell-note--warn" }, String(p.count)) : String(p.count); } },
        { label: "Types", render: function (p) {
          var top = Object.keys(p.kinds || {}).sort(function (a, b) { return p.kinds[b] - p.kinds[a]; }).slice(0, 3);
          return top.map(function (k) { var l = KINDS.filter(function (x) { return x[0] === k; })[0]; return (l ? l[1] : k) + " ×" + p.kinds[k]; }).join(", ");
        } },
        { label: "Last record", render: function (p) { return h("time", { datetime: p.lastAt }, stamp(p.lastAt)); } },
        { label: "Reviewed", num: true, render: function (p) { return p.reviewed + " of " + p.count; } },
      ], s.perStudent, { label: "Violations per student", compact: true, rowClass: function (p) { return p.repeated ? "t-row--warn" : null; } })
        : h("p", { class: "text-muted" }, "No student has a record in this assessment.")));
    }

    /* ---- the spreadsheet ------------------------------------------------------------------------ */
    function loadList(showBusy) {
      if (!state.examId) return;
      var p = A.listExamViolations(params()).then(function (res) { list = res; renderList(); });
      if (showBusy && !list) T.loadRegion(sheetBox, "Loading records", function () { return p; });
      else p.catch(function (err) { if (!T.handleAuth(err)) T.showError(document.getElementById("page-alert"), err); });
      return p;
    }

    function sortHeader(c) {
      var on = state.sort === c[0];
      var th = h("th", { scope: "col", "aria-sort": on ? (state.dir === "asc" ? "ascending" : "descending") : "none" },
        h("button", { type: "button", class: "t-sheet__sort", onclick: function () {
          if (state.sort === c[0]) state.dir = state.dir === "asc" ? "desc" : "asc";
          else { state.sort = c[0]; state.dir = c[0] === "timestamp" ? "desc" : "asc"; }
          state.page = 1; loadList(false);
        } }, c[1]));
      return th;
    }

    function renderList() {
      var res = list, rows = res.rows;
      var firstPaint = seenMax === null;
      var newIds = {};
      if (!firstPaint) rows.forEach(function (r) { if (r.id > seenMax) newIds[r.id] = true; });
      if (res.maxId != null && (seenMax === null || res.maxId > seenMax)) seenMax = res.maxId;
      if (seenMax === null) seenMax = 0;

      var nNew = Object.keys(newIds).length;
      meta.innerHTML = "";
      meta.appendChild(h("span", null, res.total + (res.total === 1 ? " record" : " records") + (filtered() ? " match the filters" : "") +
        (nNew ? " · " + nNew + " new" : "")));
      meta.appendChild(h("span", null, "Updated " + new Date().toLocaleTimeString()));

      sheetBox.innerHTML = "";
      if (!rows.length) {
        T.empty(sheetBox, filtered() ? "No record matches the filters" : "No violations recorded",
          filtered() ? "Change or clear the filters." : "Records appear here as soon as the examination page detects a restricted action.");
        pagerBox.innerHTML = "";
        return;
      }
      var start = (res.page - 1) * res.pageSize;
      var tbody = h("tbody", null, rows.map(function (r, i) {
        var repeat = r.studentTotal >= REPEAT_AT;
        var tr = h("tr", { class: (repeat ? "is-repeat" : "") + (newIds[r.id] ? " is-new" : "") });
        tr.appendChild(h("td", { class: "t-sheet__rownum" }, String(start + i + 1)));
        tr.appendChild(h("th", { scope: "row" }, [h("button", { type: "button", class: "t-sheet__link", "aria-label": "History of " + r.name,
          onclick: function (e) { e.stopPropagation(); openHistory(r.studentId, r.id); } }, r.name),
          repeat ? h("span", { class: "t-sheet__tag t-sheet__tag--repeat" }, r.studentTotal + " records") : null]));
        tr.appendChild(h("td", null, r.studentId));
        tr.appendChild(h("td", null, typeCell(r)));
        tr.appendChild(h("td", null, h("time", { datetime: r.timestamp }, stamp(r.timestamp))));
        tr.appendChild(h("td", null, [r.review ? r.review.label : h("span", { class: "text-muted" }, "Not reviewed"),
          r.appealed ? h("span", { class: "t-sheet__tag" }, "appealed") : null]));
        tr.addEventListener("click", function () { openHistory(r.studentId, r.id); });
        return tr;
      }));
      var head = h("tr", null, [h("th", { scope: "col", class: "t-sheet__rownum" }, "#")].concat(COLUMNS.map(sortHeader))
        .concat([h("th", { scope: "col" }, h("span", { class: "t-sheet__plain" }, "Review"))]));
      sheetBox.appendChild(h("div", { class: "t-sheet", tabindex: "0", role: "region", "aria-label": "Violation records, scroll to see more" },
        h("table", null, [h("caption", { class: "visually-hidden" }, "Violation records: Name, Student ID, Violation Type, Timestamp"), h("thead", null, head), tbody])));
      pagerBox.innerHTML = "";
      pagerBox.appendChild(T.pager(res, function (n) { state.page = n; loadList(false); }));
    }
    function filtered() { return !!(state.q || state.studentId || state.kind || state.from || state.to || state.review); }

    /* ---- one student's history + review ------------------------------------------------------------- */
    function openHistory(studentId, pickId) {
      var listEl = h("ol", { class: "t-vio__hist" });
      var head = h("div");
      var dlg = T.dialog({ title: "Violation history", eyebrow: (summary && summary.exam && summary.exam.title) || "Assessment", wide: true,
        lead: "Every record of this student in this assessment, oldest first. Reviews are kept next to the record; the record itself never changes.",
        body: [head, listEl] });
      ui.renderState(listEl, { tone: "busy", title: "Loading", text: "One moment…" });
      A.studentViolationHistory(state.examId, studentId).then(function (d) {
        head.appendChild(T.kv([["Name", d.student && d.student.name], ["Student ID", d.student && d.student.studentId],
          ["Attempts", d.attempts.length ? d.attempts.map(function (a) { return "#" + a.attemptNo + " " + (a.status === "submitted" ? "submitted " + stamp(a.submittedAt) : "in progress since " + stamp(a.startedAt)); }).join(" · ") : "None"],
          ["Records", String(d.events.length)]]));
        listEl.innerHTML = "";
        d.events.forEach(function (ev) { listEl.appendChild(historyItem(ev, ev.id === pickId)); });
        var picked = listEl.querySelector(".is-picked");
        if (picked && picked.scrollIntoView) picked.scrollIntoView({ block: "nearest" });
      }, function (err) { if (!T.handleAuth(err)) dlg.error(err, "Unable to load"); });
    }

    function historyItem(ev, picked) {
      var li = h("li", { class: picked ? "is-picked" : null });
      function draw() {
        li.innerHTML = "";
        li.appendChild(h("div", { class: "t-vio__hist-head" }, [h("strong", null, typeCell(ev)), h("time", { datetime: ev.timestamp }, stamp(ev.timestamp))]));
        if (ev.appealed) li.appendChild(h("p", { class: "t-cell-note" }, "The student attached this record to an appeal."));
        (ev.reviews || []).forEach(function (rv) {
          li.appendChild(h("p", { class: "t-cell-note" }, [h("strong", null, rv.label), " · " + (rv.by === "admin" ? "Super Admin" : "Teacher") + " · " + stamp(rv.at) + (rv.note ? " — " + rv.note : "")]));
        });
        var dec = T.field({ label: "Decision", type: "select", options: [["", "Choose…"]].concat(DECISIONS) });
        var note = T.field({ label: "Note (needed for “Needs follow-up” and “Confirmed”)", type: "textarea", rows: 2, maxlength: 2000 });
        var err = h("p", { class: "field__error", role: "alert", hidden: true });
        var form = h("div", { class: "stack", hidden: true }, [dec.wrap, note.wrap, err]);
        var save = T.btn("Save review", { primary: true, onClick: function () {
          err.hidden = true;
          if (!dec.input.value) { err.textContent = "Choose a decision."; err.hidden = false; dec.input.focus(); return; }
          ui.setBusy(save, true, "Saving…");
          A.reviewViolation({ eventId: ev.id, decision: dec.input.value, note: note.input.value }).then(function (upd) {
            ev = upd; draw(); refresh();
          }, function (e) {
            ui.setBusy(save, false);
            if (T.handleAuth(e)) return;
            err.textContent = ui.errorMessage(e); err.hidden = false;
          });
        } });
        form.appendChild(h("div", { class: "t-row-actions" }, save));
        var toggle = T.btn(ev.review ? "Add a review" : "Review", { onClick: function () { form.hidden = !form.hidden; if (!form.hidden) dec.input.focus(); } });
        li.appendChild(h("div", { class: "t-row-actions" }, toggle));
        li.appendChild(form);
      }
      draw();
      return li;
    }

    /* ---- exports ----------------------------------------------------------------------------------- */
    function exportReport(format, scope) {
      if (!state.examId) return;
      var b = format === "csv" ? btnCsv : scope === "all" ? btnAll : btnXlsx;
      ui.setBusy(b, true, "Preparing…");
      var p = scope === "all" ? { examId: state.examId, sort: "timestamp", dir: "asc", all: true } : params({ all: true });
      A.listExamViolations(p).then(function (res) {
        var exam = (summary && summary.exam) || {};
        var header = COLUMNS.map(function (c) { return c[1]; }).concat(EXTRA);
        var rows = [header].concat(res.rows.map(function (r) {
          return [r.name, r.studentId, r.violationType, sheetStamp(r.timestamp),
            exam.title || "", r.assessmentType, r.repeat, r.detail || "", r.review ? r.review.label : "Not reviewed", r.eventId];
        }));
        var name = "violations-" + slug(exam.title) + "-" + (scope === "all" ? "all" : "filtered") + "-" + sheetStamp(new Date().toISOString()).slice(0, 10);
        if (format === "csv") {
          X.download(name + ".csv", X.csv(rows));
        } else {
          var per = [["Name", "Student ID", "Violations", "First record", "Last record", "Reviewed"]].concat((summary ? summary.perStudent : []).map(function (s) {
            return [s.name, s.studentId, s.count, sheetStamp(s.firstAt), sheetStamp(s.lastAt), s.reviewed];
          }));
          X.download(name + ".xlsx", X.workbook([
            { name: "Violations", rows: rows, widths: [30, 14, 30, 21, 30, 16, 9, 22, 18, 38] },
            { name: "Per student", rows: per, widths: [30, 14, 12, 21, 21, 10] },
          ]));
        }
        A.logViolationReport({ examId: state.examId, action: "export", format: format, scope: scope, rows: res.rows.length }).catch(function () { /* the file is already saved */ });
        T.announce(res.rows.length + " records exported.");
      }, function (err) {
        if (!T.handleAuth(err)) T.showError(document.getElementById("page-alert"), err);
      }).then(function () { ui.setBusy(b, false); });
    }

    /* ---- start -------------------------------------------------------------------------------------- */
    T.loadRegion(summaryBox, "Loading your examinations", function () {
      return loadExams().then(function (has) {
        if (!has) {
          summaryBox.innerHTML = "";
          T.empty(summaryBox, "Nothing to monitor yet", "When you post a quiz or an examination, its records appear here.");
          setLive("unavailable");
          [btnXlsx, btnCsv, btnAll].forEach(function (x) { x.disabled = true; });
          return;
        }
        selectExam(state.examId);
      });
    });
  });
})(window.ExamApp);
