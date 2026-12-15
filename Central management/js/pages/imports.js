/* ==========================================================================
   CENTRAL MANAGEMENT — Masterlist Imports (LIVE: Supabase).

   1 Choose a CSV / XLSX file  → read in this browser (nothing uploaded yet)
   2 Match columns             → automatic where certain; ambiguous columns
                                  must be chosen by the administrator
   3 Review the check          → the DATABASE validates every row against
                                  the current masterlist and stores a batch
                                  (admin_import_preview). Nothing is saved.
   4 Confirm                   → admin_import_commit applies the batch once.

   Imports add and update records only. Nobody is deleted or deactivated
   because they are missing from a file. Every step is audited.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui, S = ExamApp.adminShell;
  var acfg = ExamApp.adminConfig, CSV = ExamApp.adminCsv, FILE = ExamApp.adminImportFile, MAP = ExamApp.adminImportMap;

  var KINDS = {
    student: { label: "Student masterlist", noun: "students", one: "student", idLabel: "Student ID", max: acfg.importMaxRows, route: acfg.routes.masterlist,
      statusNote: "Not in this file: current students keep their status; new students are added as Enrolled.",
      template: [["Student ID", "Last Name", "First Name", "Middle Name", "Program", "Department", "Year Level", "Section", "Academic Year", "Semester", "Status", "Email"],
                 ["24-99999", "Dela Cruz", "Juan", "Santos", "BS Civil Engineering", "Department of Civil Engineering", "3", "BSCE - 3A", "2026-2027", "1st", "enrolled", "juan.delacruz@gmail.com"]] },
    teacher: { label: "Teacher masterlist", noun: "teachers", one: "teacher", idLabel: "Employee ID", max: acfg.importMaxTeacherRows, route: acfg.routes.teachers,
      statusNote: "Not in this file: current teachers keep their status; new teachers are added as Active.",
      template: [["Employee ID", "Honorific", "Last Name", "First Name", "Middle Name", "Title", "Department", "Status", "Email"],
                 ["T-2026-0099", "Engr.", "Dela Rosa", "Carmen", "Reyes", "Instructor I", "Department of Civil Engineering", "active", "carmen.delarosa@icct.edu.ph"]] },
  };

  /* [label, chip tone] — every state has its own text and marker shape. */
  var PREVIEW = { "new": ["New", "approved"], update: ["Will update", "scheduled"], existing: ["Already up to date", "draft"],
                  duplicate: ["Duplicate / conflict", "pending"], invalid: ["Invalid", "returned"] };
  var RESULT = { imported: ["Imported", "active"], skipped: ["Skipped", "draft"], failed: ["Failed", "returned"] };
  var BATCH = { previewed: ["Checked — not imported", "pending"], completed: ["Completed", "active"], partially_completed: ["Partially completed", "scheduled"],
                failed: ["Failed", "returned"], expired: ["Expired", "archived"], cancelled: ["Cancelled", "archived"] };
  var EXTRA_LABELS = { gclassEmail: "Email", email: "Email", yearLevel: "Year level" };

  function chip(map, key) {
    var m = map[key] || [key || "—", "draft"];
    return h("span", { class: "t-status t-status--" + m[1] }, m[0]);
  }
  function n(x) { return Number(x || 0).toLocaleString("en-US"); }
  function fieldLabel(kind, key) { return EXTRA_LABELS[key] || MAP.label(kind, key); }
  function colName(i) { var s = ""; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function isCommitted(b) { return b.status === "completed" || b.status === "partially_completed" || b.status === "failed"; }
  function stats(items) {
    return h("ul", { class: "a-import-stats" }, items.map(function (it) {
      return h("li", { class: "a-import-stat" + (it[2] ? " a-import-stat--" + it[2] : "") }, [h("strong", null, n(it[1])), h("span", null, it[0])]);
    }));
  }

  S.page("imports", function (ctx) {
    var kind = T.param("kind") === "teacher" ? "teacher" : "student";
    var state = {};

    ctx.root.appendChild(T.pageHead("Masterlist Imports",
      "Bring the registrar's student masterlist or the teacher masterlist into the system from a CSV or Excel (.xlsx) file. Every row is checked by the database first — nothing is saved until you review the check and confirm.",
      [T.btn("Download template", { onClick: function () {
        var k = KINDS[kind];
        S.download(kind + "-masterlist-template.csv", CSV.toCsv(k.template[0], [k.template[1]]));
      } }),
       T.btn("Import academic assignments", { onClick: function () {
         window.location.href = acfg.routes.academic + "?action=import";
       } })]));

    ctx.root.appendChild(T.chips([["student", "Student masterlist"], ["teacher", "Teacher masterlist"]], kind, function (k) {
      kind = k; T.setParam("kind", k); T.setParam("batch", ""); start();
    }, "Masterlist to import"));

    var wAlert = h("div", { class: "alert cut-frame", role: "alert", tabindex: "-1", hidden: true });
    var steps = h("ol", { class: "a-steps", "aria-label": "Import steps" });
    var wizard = h("div", { class: "a-import" });
    ctx.root.appendChild(T.section("New import", h("div", null, [steps, wAlert, wizard])));
    var historyBox = h("div");
    ctx.root.appendChild(historyBox);

    function setStep(i) {
      steps.innerHTML = "";
      ["Choose file", "Match columns", "Review check", "Result"].forEach(function (label, j) {
        steps.appendChild(h("li", { class: "a-steps__item" + (j < i ? " is-done" : ""), "aria-current": j === i ? "step" : null }, [h("span", { class: "a-steps__no" }, String(j + 1)), label]));
      });
    }
    function clearAlert() { wAlert.hidden = true; }
    function fail(err) { T.showError(wAlert, err, { title: "Import" }); }

    /* ---- 1 · choose ------------------------------------------------------- */
    function start() {
      state = {}; clearAlert(); setStep(0); wizard.innerHTML = "";
      var k = KINDS[kind];
      var input = h("input", { type: "file", accept: acfg.importAccept, id: "imp-file", class: "visually-hidden", "aria-describedby": "imp-rules" });
      var drop = h("label", { class: "a-drop cut-frame", for: "imp-file" }, [
        h("span", { class: "a-drop__title" }, "Drop a CSV or Excel (.xlsx) file here"),
        h("span", { class: "a-drop__text" }, "or select to choose a file"),
        h("span", { class: "a-drop__hint" }, "Up to " + T.bytes(acfg.importMaxBytes) + " and " + n(k.max) + " " + k.noun + " per file."),
      ]);
      var status = h("div", { "aria-live": "polite" });
      ["dragenter", "dragover"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("is-over"); }); });
      ["dragleave", "drop"].forEach(function (ev) { drop.addEventListener(ev, function () { drop.classList.remove("is-over"); }); });
      drop.addEventListener("drop", function (e) { e.preventDefault(); if (e.dataTransfer.files.length) read(e.dataTransfer.files[0]); });
      input.addEventListener("change", function () { if (input.files.length) read(input.files[0]); });

      wizard.appendChild(h("div", { class: "a-drop-wrap" }, [input, drop]));
      wizard.appendChild(status);
      wizard.appendChild(h("ul", { class: "notice cut-frame a-rules", id: "imp-rules" }, [
        h("li", null, "Rows are matched by " + k.idLabel + ". New IDs are added; existing ones are updated."),
        h("li", null, "Nobody is deleted or deactivated because they are missing from the file."),
        h("li", null, "Optional columns you do not match, and blank optional cells, keep the values already on the masterlist."),
        h("li", null, "Formulas are not calculated — the value Excel last saved is used."),
        h("li", null, "Email must end in @gmail.com or @icct.edu.ph."),
      ]));

      function read(file) {
        clearAlert();
        ui.renderState(status, { tone: "busy", title: "Reading " + file.name, text: "The file is read in this browser. Nothing is uploaded yet." });
        FILE.read(file).then(function (res) {
          status.innerHTML = "";
          state.file = res;
          var visible = res.sheets.filter(function (s) { return !s.hidden && s.rows.length; });
          state.sheetIdx = res.sheets.indexOf(visible[0] || res.sheets[0]);
          setupSheet();
          renderMap();
        }, function (err) { status.innerHTML = ""; input.value = ""; fail(err); });
      }
    }

    /* ---- 2 · match columns -------------------------------------------------- */
    function sheet() { return state.file.sheets[state.sheetIdx]; }
    function headers() { var r = sheet().rows[state.headerIdx]; return r ? r.cells : []; }
    function dataRows() { return sheet().rows.slice(state.headerIdx + 1); }
    function setupSheet() { state.headerIdx = MAP.guessHeaderRow(sheet().rows, kind); autoMap(); }
    function autoMap() { var d = MAP.detect(headers(), kind); state.mapping = d.mapping; state.ambiguous = d.ambiguous; state.templateNote = null; }

    function renderMap() {
      clearAlert(); setStep(1); wizard.innerHTML = "";
      var f = state.file, k = KINDS[kind], heads = headers(), rows = dataRows();

      var sheetSel = null;
      if (f.sheets.length > 1) {
        sheetSel = h("select", { class: "input input--select", id: "imp-sheet" });
        f.sheets.forEach(function (s, i) { sheetSel.appendChild(h("option", { value: String(i) }, s.name + (s.hidden ? " (hidden)" : "") + " — " + n(s.rows.length) + " rows")); });
        sheetSel.value = String(state.sheetIdx);
        sheetSel.addEventListener("change", function () { state.sheetIdx = Number(sheetSel.value); setupSheet(); renderMap(); });
      }
      var headSel = h("select", { class: "input input--select", id: "imp-head" });
      sheet().rows.slice(0, 10).forEach(function (r, i) {
        headSel.appendChild(h("option", { value: String(i) }, "Line " + r.line + ": " + r.cells.filter(Boolean).slice(0, 4).join(" · ").slice(0, 70)));
      });
      headSel.value = String(state.headerIdx);
      headSel.addEventListener("change", function () { state.headerIdx = Number(headSel.value); autoMap(); renderMap(); });

      wizard.appendChild(T.kv([
        ["File", f.fileName], ["Type", f.type === "xlsx" ? "Excel workbook (.xlsx)" : "CSV"], ["Size", T.bytes(f.size)],
        ["Rows to check", n(rows.length) + " (after the heading row)"],
      ]));
      var pickers = h("div", { class: "a-toolbar a-import-pickers" }, [
        sheetSel ? h("div", { class: "field" }, [h("label", { class: "field__label", for: "imp-sheet" }, "Sheet"), h("div", { class: "input-frame cut-frame cut-frame--sm" }, sheetSel)]) : null,
        h("div", { class: "field a-toolbar__wide" }, [h("label", { class: "field__label", for: "imp-head" }, "Heading row"), h("div", { class: "input-frame cut-frame cut-frame--sm" }, headSel)]),
      ]);
      wizard.appendChild(pickers);
      if (sheet().hadErrors) wizard.appendChild(h("p", { class: "notice cut-frame" }, "Some cells in this sheet show an Excel error (#N/A, #REF! …). They are read as blank."));
      if (!rows.length) {
        wizard.appendChild(h("p", { class: "notice cut-frame" }, "This sheet has no rows below the heading row."));
        wizard.appendChild(h("div", { class: "form-actions" }, [T.btn("Choose another file", { small: false, onClick: start })]));
        return;
      }

      /* templates */
      var tplBox = h("div", { class: "a-import-templates" });
      wizard.appendChild(tplBox);
      loadTemplates(tplBox);
      if (state.templateNote) wizard.appendChild(h("p", { class: "notice cut-frame" }, state.templateNote));

      /* mapping table */
      var problemsBox = h("div", { "aria-live": "polite" });
      var unusedLine = h("p", { class: "text-muted a-import-unused" });
      var checkBtn = T.btn("Check " + n(rows.length) + " rows", { primary: true, small: false, onClick: function () { runCheck(checkBtn); } });

      function samples(col) {
        if (col == null) return "";
        var out = [];
        for (var i = 0; i < rows.length && out.length < 3; i++) { var v = String(rows[i].cells[col] || "").trim(); if (v) out.push(v.length > 32 ? v.slice(0, 31) + "…" : v); }
        return out.join(" · ");
      }
      function refresh() {
        var probs = MAP.mappingProblems(state.mapping, kind).filter(function (p) {
          return !Object.keys(state.ambiguous).some(function (key) { return p.indexOf(fieldLabel(kind, key) + " is not matched") === 0; });
        });
        Object.keys(state.ambiguous).forEach(function (key) {
          probs.unshift(fieldLabel(kind, key) + ": more than one column looks like this field (" + state.ambiguous[key].map(function (c) { return "“" + heads[c] + "”"; }).join(", ") + "). Choose one.");
        });
        if (rows.length > k.max) probs.unshift("This sheet has " + n(rows.length) + " rows. Import at most " + n(k.max) + " " + k.noun + " per file — split the file.");
        problemsBox.innerHTML = "";
        if (probs.length) problemsBox.appendChild(h("ul", { class: "notice cut-frame a-warn-list" }, probs.map(function (p) { return h("li", null, p); })));
        checkBtn.disabled = probs.length > 0;
        var used = {};
        Object.keys(state.mapping).forEach(function (key) { if (state.mapping[key] != null) used[state.mapping[key]] = true; });
        var unused = heads.map(function (x, i) { return used[i] || !String(x).trim() ? null : "“" + x + "”"; }).filter(Boolean);
        unusedLine.textContent = unused.length ? "Not imported (no matching field): " + unused.join(", ") + "." : "Every column with a heading is matched.";
      }

      var fieldRows = MAP.fieldsOf(kind).map(function (fd) {
        var id = "map-" + fd.key;
        var sel = h("select", { class: "input input--select", id: id });
        sel.appendChild(h("option", { value: "" }, "— Not in this file —"));
        heads.forEach(function (x, i) { sel.appendChild(h("option", { value: String(i) }, colName(i) + " · " + (String(x).trim() || "(no heading)"))); });
        sel.value = state.mapping[fd.key] != null ? String(state.mapping[fd.key]) : "";
        var sample = h("span", { class: "a-import-sample" }, samples(state.mapping[fd.key]));
        var note = h("span", { class: "a-import-note" });
        function setNote() {
          var c = state.mapping[fd.key];
          note.textContent = state.ambiguous[fd.key] ? "Several columns match — choose one."
            : c != null ? (fd.required || fd.key === "fullName" ? "" : "Blank cells keep the current value.") : fd.key === "status" ? KINDS[kind].statusNote
            : fd.required === true ? "Required." : fd.required === "name" ? "Required unless a Full name column is matched."
            : fd.key === "fullName" ? "Optional. Written as Last, First Middle." : "Optional. Current values are kept.";
        }
        setNote();
        sel.addEventListener("change", function () {
          if (sel.value === "") delete state.mapping[fd.key]; else state.mapping[fd.key] = Number(sel.value);
          delete state.ambiguous[fd.key];
          sample.textContent = samples(state.mapping[fd.key]);
          setNote(); refresh();
        });
        return { fd: fd, sel: sel, sample: sample, note: note };
      });
      wizard.appendChild(T.table([
        { label: "Masterlist field", render: function (r) { return h("label", { for: r.sel.id }, [r.fd.label, r.fd.required ? h("span", { class: "a-req" }, r.fd.required === true ? " *" : " †") : null]); } },
        { label: "Column in your file", render: function (r) { return h("div", { class: "input-frame cut-frame cut-frame--sm a-import-select" }, r.sel); } },
        { label: "First values", render: function (r) { return r.sample; } },
        { label: "Note", render: function (r) { return r.note; } },
      ], fieldRows, { label: "Match columns", caption: "Match the file's columns to masterlist fields", compact: true }));
      wizard.appendChild(h("p", { class: "text-muted a-import-legend" }, "* required · † Last and First name are required unless a Full name column is matched."));
      wizard.appendChild(unusedLine);
      wizard.appendChild(problemsBox);
      wizard.appendChild(h("div", { class: "form-actions" }, [T.btn("Choose another file", { small: false, onClick: start }), checkBtn]));
      refresh();
    }

    function loadTemplates(box) {
      box.innerHTML = "";
      var sel = h("select", { class: "input input--select", id: "imp-tpl", "aria-label": "Saved column mappings" });
      sel.appendChild(h("option", { value: "" }, "Saved column mappings…"));
      var list = [];
      var useBtn = T.btn("Use", { onClick: function () {
        var t = list.filter(function (x) { return x.id === sel.value; })[0];
        if (!t) return;
        var r = MAP.fromTemplate(headers(), kind, t.mapping);
        state.mapping = r.mapping; state.ambiguous = {};
        state.templateNote = "Using “" + t.name + "”." + (r.missing.length ? " Not found in this file: " + r.missing.join(", ") + "." : "");
        renderMap();
      } });
      var delBtn = T.btn("Delete", { danger: true, onClick: function () {
        var t = list.filter(function (x) { return x.id === sel.value; })[0];
        if (!t) return;
        T.confirm({ title: "Delete “" + t.name + "”?", message: "Only the saved column mapping is deleted. No masterlist record changes.", confirmLabel: "Delete" }).then(function (yes) {
          if (!yes) return;
          ctx.call("deleteColumnTemplate", t.id).then(function () { T.announce("Column mapping deleted."); loadTemplates(box); }, fail);
        });
      } });
      var saveBtn = T.btn("Save this mapping…", { onClick: function () {
        var name = T.field({ label: "Name", required: true, maxlength: 60, placeholder: "Registrar export (SIS)", hint: "Saving with an existing name replaces it." });
        T.dialog({ title: "Save column mapping", eyebrow: KINDS[kind].label, body: name.wrap,
          actions: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: function () {
            return ctx.call("saveColumnTemplate", { kind: kind, name: name.input.value, mapping: MAP.describe(state.mapping, headers()) }).then(function () {
              T.announce("Column mapping saved."); loadTemplates(box);
            });
          } }] });
      } });
      useBtn.disabled = delBtn.disabled = true;
      sel.addEventListener("change", function () { useBtn.disabled = delBtn.disabled = !sel.value; });
      box.appendChild(h("div", { class: "a-toolbar" }, [h("div", { class: "input-frame cut-frame cut-frame--sm a-toolbar__wide" }, sel), useBtn, delBtn, saveBtn]));
      ctx.call("listColumnTemplates", kind).then(function (res) {
        list = res || [];
        list.forEach(function (t) { sel.appendChild(h("option", { value: t.id }, t.name)); });
        if (!list.length) sel.firstChild.textContent = "No saved column mappings yet";
      }, function () { sel.firstChild.textContent = "Saved mappings unavailable"; });
    }

    function runCheck(btn) {
      clearAlert();
      var rows = MAP.buildRows(dataRows(), state.mapping, kind);
      ui.setBusy(btn, true, "Checking " + n(rows.length) + " rows…");
      ctx.call("importPreview", {
        kind: kind, rows: rows, fileName: state.file.fileName, fileSha256: state.file.sha256,
        mapping: MAP.describe(state.mapping, headers()),
      }).then(function (batch) {
        state.batch = batch;
        T.setParam("batch", batch.batchId);
        renderReview();
        loadHistory();
      }, function (err) { ui.setBusy(btn, false); fail(err); });
    }

    /* ---- rows of a batch (shared by review, result and history) ------------- */
    function rowsView(batch, filters, initial) {
      var st = { filter: initial || "", page: 1 };
      var region = h("div");
      var box = h("div", { class: "a-import-rows" }, [T.chips(filters, st.filter, function (f) { st.filter = f; st.page = 1; load(); }, "Show rows"), region]);
      var committed = isCommitted(batch);
      function load() {
        return S.loadRegion(region, "Loading rows", function () {
          return ctx.call("getImport", batch.batchId, { filter: st.filter, page: st.page, pageSize: 50 }).then(function (res) {
            region.innerHTML = "";
            if (!res.rows.length) { T.empty(region, "No rows", "No row matches this filter."); return; }
            var cols = [
              { label: "Line", num: true, render: function (r) { return String(r.line); } },
              { label: KINDS[batch.kind] ? KINDS[batch.kind].idLabel : "ID", cls: "a-nowrap", render: function (r) { return r.recordId || "—"; } },
              { label: "Name", render: function (r) { return r.name || "—"; } },
              { label: "Check", render: function (r) { return chip(PREVIEW, r.previewStatus); } },
            ];
            if (committed) cols.push({ label: "Result", render: function (r) { return r.result ? chip(RESULT, r.result) : "—"; } });
            cols.push({ label: "Details", render: function (r) {
              if (r.problems && r.problems.length) return h("ul", { class: "t-cm-problems" }, r.problems.map(function (p) { return h("li", null, p); }));
              if (r.changedFields && r.changedFields.length) return (r.result === "imported" ? "Changed: " : "Will change: ") + r.changedFields.map(function (x) { return fieldLabel(batch.kind, x); }).join(", ");
              return "—";
            } });
            region.appendChild(T.table(cols, res.rows, { label: "Rows of " + batch.fileName, compact: true, rowHeader: false }));
            region.appendChild(T.pager(res, function (p) { st.page = p; load(); }));
          });
        });
      }
      load();
      return box;
    }

    function downloadReport(batch, btn) {
      var all = [], page = 1;
      if (btn) ui.setBusy(btn, true, "Preparing…");
      function next() {
        return ctx.call("getImport", batch.batchId, { page: page, pageSize: 200 }).then(function (res) {
          all = all.concat(res.rows);
          if (page < res.pages) { page++; return next(); }
        });
      }
      return next().then(function () {
        var idLabel = KINDS[batch.kind] ? KINDS[batch.kind].idLabel : "ID";
        var rows = all.map(function (r) {
          return [r.line, r.recordId || "", r.name || "", (PREVIEW[r.previewStatus] || [r.previewStatus])[0], r.result ? RESULT[r.result][0] : "",
                  (r.changedFields || []).map(function (x) { return fieldLabel(batch.kind, x); }).join("; "), (r.problems || []).join(" | ")];
        });
        var day = String(batch.createdAt || "").slice(0, 10);
        S.download("import-" + batch.kind + "-" + day + "-" + String(batch.batchId).slice(0, 8) + ".csv",
          CSV.toCsv(["line", idLabel.toLowerCase().replace(/ /g, "_"), "name", "check", "result", "changed_fields", "problems"], rows));
        T.announce("Report downloaded. It contains personal data — store it securely.");
      }).catch(fail).then(function () { if (btn) ui.setBusy(btn, false); });
    }

    /* ---- 3 · review ----------------------------------------------------------- */
    function renderReview() {
      clearAlert(); setStep(2); wizard.innerHTML = "";
      var b = state.batch, c = b.counts, k = KINDS[b.kind];
      wizard.appendChild(h("p", { class: "a-import-summary" }, [h("strong", null, b.fileName), " · checked " + ui.formatDate(b.createdAt) + " · nothing is saved yet"]));
      wizard.appendChild(stats([["rows in file", c.total], ["new", c["new"], "new"], ["will update", c.update, "update"], ["already up to date", c.existing],
                                ["duplicates / conflicts", c.duplicate, "warn"], ["invalid", c.invalid, "bad"]]));
      if (b.warnings && b.warnings.length) wizard.appendChild(h("ul", { class: "notice cut-frame a-warn-list" }, b.warnings.map(function (w) { return h("li", null, w); })));
      if (c.duplicate + c.invalid) wizard.appendChild(h("p", { class: "notice cut-frame" }, n(c.duplicate + c.invalid) + " row(s) have problems and will be skipped. Fix them in the file and import it again later — rows imported now will then show as Already up to date."));

      wizard.appendChild(rowsView(b, [["", "All"], ["ready", "Ready to import"], ["new", "New"], ["update", "Will update"], ["existing", "Up to date"], ["problems", "Problems"]],
        c.duplicate + c.invalid ? "problems" : "ready"));

      var importBtn = T.btn(c.ready ? "Import " + n(c.ready) + " " + (c.ready === 1 ? k.one : k.noun) : "Nothing to import", { primary: true, small: false, disabled: !c.ready, onClick: function () {
        var skipped = c.existing + c.duplicate + c.invalid;
        T.confirm({ title: "Import " + n(c.ready) + " " + (c.ready === 1 ? k.one : k.noun) + "?", eyebrow: k.label,
          message: n(c["new"]) + " new and " + n(c.update) + " updated. " + (skipped ? n(skipped) + " row(s) that are up to date or have problems are skipped. " : "") +
            "Every row is checked again against the masterlist as it is now. Nobody is deleted or deactivated.",
          confirmLabel: "Import now" }).then(function (yes) { if (yes) commit(importBtn); });
      } });
      var reportBtn = T.btn("Download check report", { small: false, onClick: function () { downloadReport(b, reportBtn); } });
      wizard.appendChild(h("p", { class: "text-muted" }, "This check can be imported until " + ui.formatDate(b.expiresAt) + ". After that, check the file again."));
      wizard.appendChild(h("div", { class: "form-actions" }, [
        T.btn("Cancel this import", { small: false, onClick: function () {
          ctx.call("importCancel", b.batchId).then(function () { T.announce("Import cancelled. Nothing was saved."); T.setParam("batch", ""); start(); loadHistory(); }, fail);
        } }),
        reportBtn, importBtn,
      ]));
    }

    function commit(btn) {
      clearAlert();
      ui.setBusy(btn, true, "Importing…");
      ctx.call("importCommit", state.batch.batchId).then(function (res) {
        state.batch = res;
        renderResult();
        loadHistory();
      }, function (err) {
        ui.setBusy(btn, false);
        if (err && err.code === "TIMEOUT") {
          err = new ExamApp.ApiError("OUTCOME_UNKNOWN", "The server is still working or did not answer. Open this import in Import history below to see whether it finished — importing it again is safe and never applies it twice.");
        }
        fail(err);
        loadHistory();
      });
    }

    /* ---- 4 · result ------------------------------------------------------------ */
    function renderResult() {
      clearAlert(); setStep(3); wizard.innerHTML = "";
      var b = state.batch, c = b.counts, k = KINDS[b.kind];
      wizard.appendChild(h("p", { class: "a-import-summary" }, [chip(BATCH, b.status), " ", h("strong", null, b.fileName), " · imported " + ui.formatDate(b.committedAt) + " by " + (b.committedBy || "—")]));
      if (b.alreadyCommitted) wizard.appendChild(h("p", { class: "notice cut-frame" }, "This import had already been applied. Showing its saved result — nothing was applied twice."));
      wizard.appendChild(stats([["added", c.inserted, "new"], ["updated", c.updated, "update"], ["skipped", c.skipped], ["failed", c.failed, c.failed ? "bad" : null]]));
      if (c.failed) wizard.appendChild(h("p", { class: "notice cut-frame" }, n(c.failed) + " row(s) could not be saved because the masterlist changed after the check (for example, an email is now used by someone else). The other rows were imported."));
      wizard.appendChild(rowsView(b, [["", "All"], ["imported", "Imported"], ["skipped", "Skipped"], ["failed", "Failed"]], c.failed ? "failed" : ""));
      var reportBtn = T.btn("Download result report", { small: false, onClick: function () { downloadReport(b, reportBtn); } });
      wizard.appendChild(h("div", { class: "form-actions" }, [
        h("a", { class: "btn btn--ghost", href: k.route }, "Open " + k.label),
        reportBtn,
        T.btn("Import another file", { primary: true, small: false, onClick: function () { T.setParam("batch", ""); start(); } }),
      ]));
      T.announce("Import finished: " + n(c.inserted) + " added, " + n(c.updated) + " updated.");
    }

    /* ---- history ------------------------------------------------------------------ */
    var hist = { kind: "", status: "", from: "", to: "", page: 1 };
    var histRegion = h("div");
    (function buildHistory() {
      function sel(label, opts, key) {
        var s = h("select", { class: "input input--select", "aria-label": label });
        opts.forEach(function (o) { s.appendChild(h("option", { value: o[0] }, o[1])); });
        s.addEventListener("change", function () { hist[key] = s.value; hist.page = 1; loadHistory(); });
        return h("div", { class: "input-frame cut-frame cut-frame--sm" }, s);
      }
      function date(label, key) {
        var d = h("input", { class: "input", type: "date", "aria-label": label });
        d.addEventListener("change", function () { hist[key] = d.value; hist.page = 1; loadHistory(); });
        return h("label", { class: "a-date" }, [h("span", { class: "a-date__label" }, label), h("div", { class: "input-frame cut-frame cut-frame--sm" }, d)]);
      }
      historyBox.appendChild(T.section("Import history", h("div", null, [
        h("div", { class: "a-toolbar" }, [
          sel("Masterlist", [["", "All masterlists"], ["student", "Student masterlist"], ["teacher", "Teacher masterlist"]], "kind"),
          sel("Status", [["", "All statuses"], ["pending", "Checked — not imported"], ["completed", "Completed"], ["partially_completed", "Partially completed"],
                         ["failed", "Failed"], ["expired", "Expired"], ["cancelled", "Cancelled"]], "status"),
          date("From", "from"), date("To", "to"),
        ]),
        histRegion,
      ])));
    })();

    function loadHistory() {
      return S.loadRegion(histRegion, "Loading import history", function () {
        return ctx.call("listImports", hist).then(function (res) {
          histRegion.innerHTML = "";
          if (!res.items.length) { T.empty(histRegion, "No imports", hist.kind || hist.status || hist.from || hist.to ? "No import matches these filters." : "Imports you check or apply appear here."); return; }
          histRegion.appendChild(T.table([
            { label: "Checked", cls: "a-nowrap", render: function (b) { return ui.formatDate(b.createdAt); } },
            { label: "File", render: function (b) { return b.fileName; } },
            { label: "Masterlist", render: function (b) { return KINDS[b.kind] ? KINDS[b.kind].label : b.kind; } },
            { label: "Status", render: function (b) { return chip(BATCH, b.status); } },
            { label: "Rows", num: true, render: function (b) { return n(b.counts.total); } },
            { label: "Outcome", render: function (b) {
              var c = b.counts;
              return isCommitted(b) ? n(c.inserted) + " added · " + n(c.updated) + " updated · " + n(c.skipped) + " skipped · " + n(c.failed) + " failed"
                : b.status === "previewed" ? n(c.ready) + " ready · " + n(c.duplicate + c.invalid) + " with problems" : "Not imported — nothing saved";
            } },
            { label: "By", render: function (b) { return b.committedBy || b.createdBy; } },
            { label: "", render: function (b) { return T.btn("Open", { aria: "Open import of " + b.fileName, onClick: function () { openBatch(b.batchId); } }); } },
          ], res.items, { label: "Import history", caption: "Import history", compact: true, rowHeader: false }));
          histRegion.appendChild(T.pager(res, function (p) { hist.page = p; loadHistory(); }));
        });
      });
    }

    function openBatch(batchId) {
      ctx.call("getImport", batchId, { pageSize: 10 }).then(function (res) {
        var b = res.batch;
        if (b.status === "previewed" && Date.parse(b.expiresAt) > Date.now()) {
          kind = b.kind; T.setParam("kind", kind); T.setParam("batch", b.batchId);
          state = { batch: b };
          renderReview();
          steps.scrollIntoView({ block: "start" });
          return;
        }
        T.setParam("batch", b.batchId);
        var c = b.counts;
        var reportBtn = T.btn("Download report", { onClick: function () { downloadReport(b, reportBtn); } });
        T.dialog({ title: b.fileName, eyebrow: (KINDS[b.kind] ? KINDS[b.kind].label : b.kind) + " import", xwide: true, onClose: function () { T.setParam("batch", ""); },
          body: h("div", null, [
            T.kv([["Status", chip(BATCH, b.status)], ["Checked", ui.formatDate(b.createdAt) + " by " + b.createdBy],
                  ["Imported", b.committedAt ? ui.formatDate(b.committedAt) + " by " + b.committedBy : "Not imported"],
                  ["Rows in file", n(c.total)],
                  ["Outcome", isCommitted(b) ? n(c.inserted) + " added · " + n(c.updated) + " updated · " + n(c.skipped) + " skipped · " + n(c.failed) + " failed" : "Nothing was saved"],
                  ["Column mapping", Object.keys(b.mapping || {}).map(function (k) { return fieldLabel(b.kind, k) + " ← “" + b.mapping[k] + "”"; }).join("; ")]]),
            h("p", null, reportBtn),
            rowsView(b, isCommitted(b) ? [["", "All"], ["imported", "Imported"], ["skipped", "Skipped"], ["failed", "Failed"]]
                                       : [["", "All"], ["ready", "Ready"], ["problems", "Problems"]], ""),
          ]),
          actions: [{ label: "Close" }] });
      }, fail);
    }

    start();
    loadHistory();
    if (T.param("batch")) openBatch(T.param("batch"));
  });
})(window.ExamApp);
