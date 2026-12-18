/* ==========================================================================
   CENTRAL MANAGEMENT — Violation reports (inside the Security Center).

   Every quiz and examination in the institution. The first four columns are,
   in this order:  Name | Student ID | Violation Type | Timestamp
   New records appear without a reload through the private Realtime channel
   "violations:admin" (a signal only; the rows are read again through the
   RPCs). Without Realtime the view checks every 20 seconds.

   A record is not a finding. The Super Admin investigates disputed records and
   saves a finding next to the teacher's review; the record never changes and
   no grade changes. Data: admin_list_violations, admin_violation_summary,
   admin_student_violation_history, admin_review_violation,
   admin_log_violation_report (live database only).

   ExamApp.adminViolationReports.mount(ctx, box) -> { stop() }
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var X = ExamApp.xlsxWriter;

  /* The report's required columns, in the required order. */
  var COLUMNS = [["name", "Name"], ["studentId", "Student ID"], ["violationType", "Violation Type"], ["timestamp", "Timestamp"]];
  var EXTRA = ["Assessment", "Assessment Type", "Class", "Teacher", "Repeat", "Details", "Review", "Event ID"];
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

  function mount(ctx, box) {
    var alertEl = ctx.alert || document.getElementById("page-alert");
    var state = { examId: T.param("violations") || "", q: "", studentId: T.param("student") || "", kind: "", from: "", to: "", review: "",
      sort: "timestamp", dir: "desc", page: 1, pageSize: 50 };
    var summary = null, list = null, seenMax = null, channel = null, liveState = "connecting", stopped = false;
    var pollTimer = null, safetyTimer = null, signalTimer = null, filterTimer = null, busy = false, again = false;
    function fail(err) { if (!stopped && !T.handleAuth(err)) T.showError(alertEl, err); }

    var btnXlsx = T.btn("Export to Excel", { onClick: function () { exportReport("xlsx", "filtered"); } });
    var btnCsv = T.btn("Export to CSV", { onClick: function () { exportReport("csv", "filtered"); } });
    var live = h("span", { class: "t-vio__live", role: "status", "aria-live": "polite" }, "Connecting…");
    var summaryBox = h("div"), examsBox = h("div");
    var fq = T.field({ label: "Search name or student ID", placeholder: "e.g. Dela Cruz or 24-10001", maxlength: 100, cls: "t-vio__q" });
    var fStudent = T.field({ label: "Student ID", placeholder: "Exact student ID", maxlength: 40, value: state.studentId });
    var fKind = T.field({ label: "Violation type", type: "select", options: [["", "All types"]].concat(KINDS) });
    var fFrom = T.field({ label: "From", type: "datetime-local" });
    var fTo = T.field({ label: "To", type: "datetime-local" });
    var fReview = T.field({ label: "Review", type: "select", options: [["", "Any"], ["none", "Not reviewed"]].concat(DECISIONS) });
    var fSize = T.field({ label: "Rows per page", type: "select", options: [["25", "25"], ["50", "50"], ["100", "100"], ["200", "200"]], value: "50" });
    var examNote = h("div", { class: "t-row-actions" });
    var clearBtn = T.btn("Clear filters", { onClick: function () {
      fq.input.value = ""; fStudent.input.value = ""; fKind.input.value = ""; fFrom.input.value = ""; fTo.input.value = ""; fReview.input.value = "";
      setExam(""); readFilters(); state.page = 1; refresh();
    } });
    var meta = h("div", { class: "t-vio__meta" }), sheetBox = h("div"), pagerBox = h("div");

    box.innerHTML = "";
    box.appendChild(h("div", { class: "t-vio__bar" }, [live, h("div", { class: "t-row-actions" }, [btnXlsx, btnCsv])]));
    box.appendChild(summaryBox);
    box.appendChild(examsBox);
    box.appendChild(T.section("Violation records", h("div", null, [examNote,
      h("div", { class: "t-vio__filters", role: "search", "aria-label": "Filter the records" },
        [fq.wrap, fStudent.wrap, fKind.wrap, fFrom.wrap, fTo.wrap, fReview.wrap, fSize.wrap, h("div", { class: "t-row-actions" }, clearBtn)]),
      meta, sheetBox, pagerBox])));
    box.appendChild(h("p", { class: "text-muted t-vio__fair" },
      "A record describes what the examination page detected; it is not a finding of cheating. A window losing focus or a dropped connection " +
      "can have an innocent cause. No record changes a grade. Your finding is saved next to the teacher's review, and the record itself never changes."));

    /* ---- filters ---------------------------------------------------------------------- */
    function readFilters() {
      state.q = fq.input.value.trim();
      state.studentId = fStudent.input.value.trim();
      state.kind = fKind.input.value;
      state.from = fFrom.input.value ? T.fromLocalInput(fFrom.input.value) : "";
      state.to = fTo.input.value ? T.fromLocalInput(fTo.input.value) : "";
      state.review = fReview.input.value;
      state.pageSize = Number(fSize.input.value) || 50;
      T.setParam("student", state.studentId);
    }
    function onFilter() { clearTimeout(filterTimer); filterTimer = setTimeout(function () { readFilters(); state.page = 1; refresh(); }, 300); }
    [fq, fStudent].forEach(function (f) { f.input.addEventListener("input", onFilter); });
    [fKind, fFrom, fTo, fReview, fSize].forEach(function (f) { f.input.addEventListener("change", onFilter); });
    function params(extra) {
      return Object.assign({ examId: state.examId, q: state.q, studentId: state.studentId, kind: state.kind, from: state.from, to: state.to,
        review: state.review, sort: state.sort, dir: state.dir, page: state.page, pageSize: state.pageSize }, extra || {});
    }
    function setExam(id, title) {
      state.examId = id || "";
      T.setParam("violations", state.examId);
      examNote.innerHTML = "";
      if (state.examId) {
        examNote.appendChild(h("span", { class: "t-sheet__tag" }, "Assessment: " + (title || examTitle(state.examId) || "selected")));
        examNote.appendChild(T.btn("Show every assessment", { onClick: function () { setExam(""); state.page = 1; refresh(); } }));
      }
    }
    function examTitle(id) {
      var x = summary && summary.byExam.filter(function (e) { return e.examId === id; })[0];
      if (x) return x.title + " · " + x.classLabel;
      var r = list && list.rows.filter(function (e) { return e.examId === id; })[0];
      return r ? r.examTitle + " · " + r.classLabel : "";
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
    function scheduleRefresh() { clearTimeout(signalTimer); signalTimer = setTimeout(refresh, 700); }
    /* While not live, check every 20 s. A status change never restarts a check that is already waiting. */
    function schedulePoll() {
      if (stopped || liveState === "live") { clearTimeout(pollTimer); pollTimer = null; return; }
      if (pollTimer) return;
      pollTimer = setTimeout(function () { pollTimer = null; if (document.visibilityState === "visible") refresh(); schedulePoll(); }, POLL_MS);
    }
    function onVisible() { if (document.visibilityState === "visible") refresh(); }
    function onHide() { if (channel) channel.close(); }
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", onHide);

    /* Quiet reload: summary and the current page. */
    function refresh() {
      if (stopped) return;
      if (busy) { again = true; return; }
      busy = true;
      Promise.all([ctx.call("getViolationSummary", { from: state.from, to: state.to }), ctx.call("listViolations", params())]).then(function (r) {
        if (stopped) return;
        summary = r[0]; renderSummary();
        list = r[1]; renderList();
        if (state.examId) setExam(state.examId);
      }, function (err) {
        if (T.handleAuth(err)) { stopped = true; return; }
        meta.textContent = "Update failed (" + ui.errorMessage(err) + "). Trying again shortly.";
      }).then(function () { busy = false; if (again) { again = false; refresh(); } });
    }

    /* ---- summary ------------------------------------------------------------------------------ */
    function renderSummary() {
      var s = summary, top = s.kinds[0];
      summaryBox.innerHTML = "";
      var span = state.from || state.to ? stamp(s.from) + " – " + stamp(s.to) : "Last 30 days";
      summaryBox.appendChild(T.section("Summary · " + span, h("ul", { class: "cr-stats", "aria-label": "Summary" }, [
        stat("Total violations", s.total, s.total > 0),
        stat("Students flagged", s.students, s.students > 0),
        stat("Assessments", s.exams),
        stat("Most frequent", top ? top.label : "—", false, top ? top.count + (top.count === 1 ? " record" : " records") : null, true),
        stat("Reviewed", s.reviewed + " of " + s.total),
        stat("Attached to appeals", s.appealed, s.appealed > 0),
      ])));
      examsBox.innerHTML = "";
      examsBox.appendChild(T.section("Assessments with the most records", s.byExam.length ? T.table([
        { label: "Assessment", render: function (e) {
          return h("button", { type: "button", class: "t-sheet__link", onclick: function () { setExam(e.examId, e.title + " · " + e.classLabel); state.page = 1; seenMax = null; refresh(); } },
            e.title + " · " + (e.assessmentType === "QUIZ" ? "Quiz" : "Examination"));
        } },
        { label: "Class", render: function (e) { return h("div", null, [e.classLabel, h("p", { class: "t-cell-note" }, e.teacherName)]); } },
        { label: "Records", num: true, render: function (e) { return String(e.count); } },
        { label: "Students", num: true, render: function (e) { return String(e.students); } },
        { label: "Last record", render: function (e) { return h("time", { datetime: e.lastAt }, stamp(e.lastAt)); } },
      ], s.byExam.slice(0, 10), { label: "Assessments with the most records", compact: true }) : h("p", { class: "text-muted" }, "No records in this period.")));
    }

    /* ---- the spreadsheet ------------------------------------------------------------------------ */
    function sortHeader(c) {
      var on = state.sort === c[0];
      return h("th", { scope: "col", "aria-sort": on ? (state.dir === "asc" ? "ascending" : "descending") : "none" },
        h("button", { type: "button", class: "t-sheet__sort", onclick: function () {
          if (state.sort === c[0]) state.dir = state.dir === "asc" ? "desc" : "asc";
          else { state.sort = c[0]; state.dir = c[0] === "timestamp" ? "desc" : "asc"; }
          state.page = 1; loadList();
        } }, c[1]));
    }
    function loadList() {
      return ctx.call("listViolations", params()).then(function (res) { if (!stopped) { list = res; renderList(); } }, fail);
    }
    function filtered() { return !!(state.examId || state.q || state.studentId || state.kind || state.from || state.to || state.review); }

    function renderList() {
      var res = list, rows = res.rows, newIds = {};
      if (seenMax !== null) rows.forEach(function (r) { if (r.id > seenMax) newIds[r.id] = true; });
      if (res.maxId != null && (seenMax === null || res.maxId > seenMax)) seenMax = res.maxId;
      if (seenMax === null) seenMax = 0;
      var nNew = Object.keys(newIds).length;
      meta.innerHTML = "";
      meta.appendChild(h("span", null, res.total + (res.total === 1 ? " record" : " records") + (filtered() ? " match the filters" : "") + (nNew ? " · " + nNew + " new" : "")));
      meta.appendChild(h("span", null, "Updated " + new Date().toLocaleTimeString()));
      sheetBox.innerHTML = ""; pagerBox.innerHTML = "";
      if (!rows.length) {
        T.empty(sheetBox, filtered() ? "No record matches the filters" : "No violations recorded",
          filtered() ? "Change or clear the filters." : "Records appear here as soon as an examination page detects a restricted action.");
        return;
      }
      var start = (res.page - 1) * res.pageSize;
      var tbody = h("tbody", null, rows.map(function (r, i) {
        var repeat = r.studentTotal >= REPEAT_AT;
        var tr = h("tr", { class: (repeat ? "is-repeat" : "") + (newIds[r.id] ? " is-new" : "") });
        tr.appendChild(h("td", { class: "t-sheet__rownum" }, String(start + i + 1)));
        tr.appendChild(h("th", { scope: "row" }, [h("button", { type: "button", class: "t-sheet__link", "aria-label": "History of " + r.name,
          onclick: function (e) { e.stopPropagation(); openHistory(r); } }, r.name),
          repeat ? h("span", { class: "t-sheet__tag t-sheet__tag--repeat" }, r.studentTotal + " records") : null]));
        tr.appendChild(h("td", null, r.studentId));
        tr.appendChild(h("td", null, typeCell(r)));
        tr.appendChild(h("td", null, h("time", { datetime: r.timestamp }, stamp(r.timestamp))));
        tr.appendChild(h("td", null, h("div", null, [r.examTitle, h("p", { class: "t-cell-note" }, r.classLabel + " · " + r.teacherName)])));
        tr.appendChild(h("td", null, [r.review ? r.review.label : h("span", { class: "text-muted" }, "Not reviewed"),
          r.appealed ? h("span", { class: "t-sheet__tag" }, "appealed") : null]));
        tr.addEventListener("click", function () { openHistory(r); });
        return tr;
      }));
      var head = h("tr", null, [h("th", { scope: "col", class: "t-sheet__rownum" }, "#")].concat(COLUMNS.map(sortHeader))
        .concat([h("th", { scope: "col" }, h("span", { class: "t-sheet__plain" }, "Assessment")), h("th", { scope: "col" }, h("span", { class: "t-sheet__plain" }, "Review"))]));
      sheetBox.appendChild(h("div", { class: "t-sheet", tabindex: "0", role: "region", "aria-label": "Violation records, scroll to see more" },
        h("table", null, [h("caption", { class: "visually-hidden" }, "Violation records: Name, Student ID, Violation Type, Timestamp"), h("thead", null, head), tbody])));
      pagerBox.appendChild(T.pager(res, function (n) { state.page = n; loadList(); }));
    }

    /* ---- one student's history in one assessment + finding ------------------------------------------ */
    function openHistory(r) {
      var listEl = h("ol", { class: "t-vio__hist" }), head = h("div");
      var dlg = T.dialog({ title: "Violation history", eyebrow: r.examTitle + " · " + r.classLabel, wide: true,
        lead: "Every record of this student in this assessment, oldest first. Findings are kept next to the record; the record itself never changes.",
        body: [head, listEl] });
      ui.renderState(listEl, { tone: "busy", title: "Loading", text: "One moment…" });
      ctx.call("getStudentViolationHistory", r.examId, r.studentId).then(function (d) {
        head.appendChild(T.kv([["Name", d.student && d.student.name], ["Student ID", d.student && d.student.studentId],
          ["Teacher", r.teacherName], ["Records", String(d.events.length)],
          ["Appeals", d.appeals.length ? h("span", null, d.appeals.map(function (ref, i) {
            return [i ? ", " : "", h("a", { href: ExamApp.adminConfig.routes.requests + "?ref=" + encodeURIComponent(ref) }, ref)];
          }).reduce(function (a, b) { return a.concat(b); }, [])) : "None"]]));
        listEl.innerHTML = "";
        d.events.forEach(function (ev) { listEl.appendChild(historyItem(ev, ev.id === r.id)); });
        var picked = listEl.querySelector(".is-picked");
        if (picked && picked.scrollIntoView) picked.scrollIntoView({ block: "nearest" });
      }, function (err) { dlg.error(err, "Unable to load"); });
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
        var dec = T.field({ label: "Finding", type: "select", options: [["", "Choose…"]].concat(DECISIONS) });
        var note = T.field({ label: "Explain the finding (5 to 2000 characters)", type: "textarea", rows: 2, maxlength: 2000 });
        var err = h("p", { class: "field__error", role: "alert", hidden: true });
        var form = h("div", { class: "stack", hidden: true }, [dec.wrap, note.wrap, err]);
        var save = T.btn("Save finding", { primary: true, onClick: function () {
          err.hidden = true;
          var text = note.input.value.trim();
          if (!dec.input.value) { err.textContent = "Choose a finding."; err.hidden = false; dec.input.focus(); return; }
          if (text.length < 5) { err.textContent = "Explain the finding in at least 5 characters."; err.hidden = false; note.input.focus(); return; }
          ui.setBusy(save, true, "Saving…");
          ctx.call("reviewViolation", { eventId: ev.id, decision: dec.input.value, note: text }).then(function (upd) {
            ev = upd; draw(); refresh(); T.announce("Finding saved.");
          }, function (e) {
            ui.setBusy(save, false);
            err.textContent = ui.errorMessage(e); err.hidden = false;
          });
        } });
        form.appendChild(h("div", { class: "t-row-actions" }, save));
        var toggle = T.btn("Add a finding", { onClick: function () { form.hidden = !form.hidden; if (!form.hidden) dec.input.focus(); } });
        li.appendChild(h("div", { class: "t-row-actions" }, toggle));
        li.appendChild(form);
      }
      draw();
      return li;
    }

    /* ---- exports ----------------------------------------------------------------------------------- */
    function exportReport(format, scope) {
      var b = format === "csv" ? btnCsv : btnXlsx;
      ui.setBusy(b, true, "Preparing…");
      ctx.call("listViolations", params({ all: true })).then(function (res) {
        var rows = [COLUMNS.map(function (c) { return c[1]; }).concat(EXTRA)].concat(res.rows.map(function (r) {
          return [r.name, r.studentId, r.violationType, sheetStamp(r.timestamp),
            r.examTitle || "", r.assessmentType, r.classLabel || "", r.teacherName || "", r.repeat, r.detail || "", r.review ? r.review.label : "Not reviewed", r.eventId];
        }));
        var name = "violations-institution-" + sheetStamp(new Date().toISOString()).slice(0, 10);
        if (format === "csv") X.download(name + ".csv", X.csv(rows));
        else X.download(name + ".xlsx", X.workbook([{ name: "Violations", rows: rows, widths: [30, 14, 30, 21, 30, 16, 22, 26, 9, 22, 18, 38] }]));
        ctx.call("logViolationReport", { action: "export", format: format, scope: filtered() ? "filtered" : "all", rows: res.rows.length }).catch(function () { /* the file is already saved */ });
        T.announce(res.rows.length + " records exported.");
      }, fail).then(function () { ui.setBusy(b, false); });
    }

    /* ---- start -------------------------------------------------------------------------------------- */
    setExam(state.examId);
    ctx.call("logViolationReport", { action: "view" }).catch(function () { /* the report still opens */ });
    if (ExamApp.realtimeChannel) {
      channel = ExamApp.realtimeChannel.open({ portal: "admin", topic: "violations:admin", onSignal: scheduleRefresh, onStatus: setLive });
    } else setLive("unavailable");
    safetyTimer = setInterval(function () { if (document.visibilityState === "visible") refresh(); }, SAFETY_MS);
    ExamApp.adminShell.loadRegion(sheetBox, "Loading records", function () {
      return Promise.all([ctx.call("getViolationSummary", {}), ctx.call("listViolations", params())]).then(function (r) {
        summary = r[0]; renderSummary();
        list = r[1]; renderList();
        setExam(state.examId);
      });
    });

    return {
      stop: function () {
        stopped = true;
        if (channel) channel.close();
        clearTimeout(pollTimer); clearTimeout(signalTimer); clearTimeout(filterTimer); clearInterval(safetyTimer);
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("pagehide", onHide);
      },
    };
  }

  ExamApp.adminViolationReports = Object.freeze({ mount: mount, COLUMNS: COLUMNS });
})(window.ExamApp);
