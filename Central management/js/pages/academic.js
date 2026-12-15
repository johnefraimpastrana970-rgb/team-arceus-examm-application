/* CENTRAL MANAGEMENT — approved academic assignments and generated classes. */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, S = ExamApp.adminShell, ui = ExamApp.ui;
  var FILE = ExamApp.adminImportFile, MAP = ExamApp.adminImportMap;
  var CSV = ExamApp.adminCsv;
  var SEMESTERS = [["first", "1st semester"], ["second", "2nd semester"], ["summer", "Summer"]];
  var IMPORT_FIELDS = ["Teacher ID", "Subject Code", "Subject Name", "Program", "Year Level", "Section", "Academic Year", "Semester"];

  function chip(label, tone) {
    return h("span", { class: "t-status t-status--" + tone }, label);
  }

  S.page("academic", function (ctx) {
    var state = { q: "", status: "", page: 1 };
    var box = h("div");
    var importBox = h("div", { class: "a-import" });
    var alert = h("div", { class: "alert cut-frame", role: "alert", tabindex: "-1", hidden: true });
    var reviewBox = h("div");

    ctx.root.appendChild(T.pageHead("Academic Assignments",
      "The institutional assignment record controls class ownership. Saving or importing an assignment leaves it Pending; approve it, then activate it to create its class and unique student join code.",
      [
        T.btn("Import CSV / Excel", { onClick: openImport }),
        T.btn("Download assignment template", { onClick: function () {
          S.download("academic-assignment-template.csv", CSV.toCsv(IMPORT_FIELDS, []));
        } }),
        T.btn("Add assignment", { primary: true, onClick: addDialog }),
      ]));
    ctx.root.appendChild(h("p", { class: "notice cut-frame" },
      "Teacher registration alone does not create classes. Only an Active teacher with an Active assignment receives a generated class. Formal exam review is available to signed-in Super Admins after the examination lifecycle migration is installed."));

    var search = h("input", { class: "input", type: "search", placeholder: "Teacher, subject, program, section or term", "aria-label": "Search assignments" });
    var statusSelect = h("select", { class: "input input--select", "aria-label": "Assignment status" }, [
      h("option", { value: "" }, "All statuses"),
      h("option", { value: "pending" }, "Pending"),
      h("option", { value: "approved" }, "Approved"),
      h("option", { value: "active" }, "Active"),
      h("option", { value: "revoked" }, "Revoked"),
    ]);
    var timer;
    search.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(function () { state.q = search.value.trim(); state.page = 1; load(); }, 250);
    });
    statusSelect.addEventListener("change", function () { state.status = statusSelect.value; state.page = 1; load(); });
    ctx.root.appendChild(h("div", { class: "a-toolbar" }, [
      h("div", { class: "input-frame cut-frame cut-frame--sm a-toolbar__search" }, search),
      h("div", { class: "input-frame cut-frame cut-frame--sm" }, statusSelect),
    ]));
    ctx.root.appendChild(alert);
    ctx.root.appendChild(T.section("Formal exam review", reviewBox));
    ctx.root.appendChild(box);
    ctx.root.appendChild(T.section("Import assignment file", importBox));
    importBox.appendChild(h("p", { class: "text-muted" },
      "Imports are checked by the database before confirmation. New rows start Pending; duplicates and invalid rows are reported and are not provisioned."));

    function showNotice(title, message, tone) {
      ui.showAlert(alert, { tone: tone || "info", title: title, message: message, focus: false });
    }

    function loadReviews() {
      return S.loadRegion(reviewBox, "Loading formal exams awaiting review", function () {
        return ctx.call("listExamReviews").then(function (reviews) {
          reviewBox.innerHTML = "";
          if (!reviews.length) {
            T.empty(reviewBox, "No formal exams awaiting review", "Submitted formal examinations from active teacher assignments will appear here.");
            return;
          }
          reviewBox.appendChild(T.table([
            { label: "Examination", render: function (r) { return r.title; } },
            { label: "Teacher", render: function (r) { return (r.teacherName || "Teacher") + " · " + r.teacherId; } },
            { label: "Class", render: function (r) { return r.subjectCode + " · " + r.section; } },
            { label: "Type", render: function (r) { return r.type; } },
            { label: "Submitted", render: function (r) { return r.submittedAt ? ui.formatDate(r.submittedAt) : "—"; } },
            { label: "Review", render: function (r) { return T.btn("Review", { small: true, onClick: function () { openReview(r); } }); } },
          ], reviews, { label: "Formal exams awaiting review", compact: true }));
        });
      });
    }

    function openReview(review) {
      var questions = [];
      (review.sections || []).forEach(function (section) {
        (section.questions || []).forEach(function (question) {
          var answer = JSON.stringify(question.answer == null ? null : question.answer) || "—";
          questions.push(h("li", { class: "t-grade cut-frame" }, [
            h("p", { class: "t-preview-q__meta" }, section.title + " · " + question.type + " · " + question.points + " pts"),
            h("p", { class: "t-preview-q__prompt" }, questions.length + 1 + ". " + promptText(question.prompt)),
            h("p", { class: "text-muted" }, "Answer key: " + answer),
          ]));
        });
      });
      var note = T.field({ label: "Return note (required when returning)", type: "textarea", rows: 3, maxlength: 1000 });
      T.dialog({
        title: review.title,
        eyebrow: review.teacherName + " · " + review.subjectCode + " · " + review.section,
        xwide: true,
        lead: review.instructions || "Review the formal examination content and answer keys before approving.",
        body: h("div", { class: "stack" }, [
          review.info && review.info.about ? h("p", null, review.info.about) : null,
          h("ol", { class: "t-grade-list" }, questions),
          note.wrap,
        ]),
        actions: [
          { label: "Close" },
          { label: "Return to teacher", danger: true, onClick: function (dialog) {
            if (note.input.value.trim().length < 5) {
              dialog.error("Explain what needs to change (at least 5 characters).");
              note.input.focus();
              return true;
            }
            return decide(review, "return", note.input.value.trim());
          } },
          { label: "Approve", primary: true, onClick: function () {
            return T.confirm({ title: "Approve this examination?", confirmLabel: "Approve",
              message: "The teacher may publish it after approval." }).then(function (yes) {
              if (!yes) return true;
              return decide(review, "approve", "");
            });
          } },
        ],
      });
    }

    function decide(review, decision, note) {
      return ctx.call("decideExam", { examId: review.id, decision: decision, note: note }).then(function () {
        showNotice("Exam review saved", decision === "approve" ? "The teacher may now publish this examination." : "The examination was returned with your note.", "success");
        return loadReviews();
      });
    }

    function promptText(value) {
      if (typeof value === "string") return value;
      if (!Array.isArray(value)) return "";
      return value.map(function (block) {
        return block && typeof block.v === "string" ? block.v : block && block.t === "image" ? "[Image: " + (block.alt || "no description") + "]" : "";
      }).filter(Boolean).join(" ");
    }

    function load() {
      return S.loadRegion(box, "Loading academic assignments", function () {
        return ctx.call("listAcademicAssignments", { q: state.q, status: state.status, page: state.page }).then(function (result) {
          box.innerHTML = "";
          if (!result.items.length) {
            T.empty(box, "No academic assignments", "Add or import official teacher assignments to begin class provisioning.");
            return;
          }
          box.appendChild(T.table([
            { label: "Teacher", render: function (r) { return r.teacherName + " · " + r.teacherId; } },
            { label: "Subject", render: function (r) { return r.subjectCode + " — " + r.subjectName; } },
            { label: "Program / year / section", render: function (r) { return r.program + " · Year " + r.yearLevel + " · " + r.section; } },
            { label: "Term", render: function (r) { return r.academicYear + " · " + semesterLabel(r.semester); } },
            { label: "Assignment", render: function (r) { return chip(titleCase(r.status), statusTone(r.status)); } },
            { label: "Generated class", render: function (r) {
              if (!r.classId) return "Not generated";
              return h("span", null, [
                chip(r.classStatus === "active" ? "Active" : "Closed", r.classStatus === "active" ? "active" : "inactive"),
                h("span", { class: "a-chip-gap" }, r.codeActive ? "Join code active" : "No active join code"),
              ]);
            } },
            { label: "Provisioning", render: function (r) {
              if (!r.lastProvisioning) return "Not attempted";
              var p = r.lastProvisioning;
              return h("span", null, [
                chip(p.status === "completed" ? "Completed" : "Failed", p.status === "completed" ? "active" : "returned"),
                p.errorCode ? h("span", { class: "a-chip-gap", title: p.errorCode }, p.errorCode) : null,
              ]);
            } },
            { label: "Actions", render: renderActions },
          ], result.items, { label: "Academic assignments", compact: true }));
          box.appendChild(T.pager(result, function (page) { state.page = page; load(); }));
        });
      });
    }

    function renderActions(r) {
      var actions = [];
      if (r.status === "pending") {
        actions.push(T.btn("Approve", { small: true, onClick: function () { setStatus(r, "approved"); } }));
      } else if (r.status === "approved") {
        actions.push(T.btn(r.lastProvisioning && r.lastProvisioning.status === "failed" ? "Retry activation" : "Activate", {
          small: true, primary: true, onClick: function () { activate(r); },
        }));
      } else if (r.status === "active") {
        if ((r.lastProvisioning && r.lastProvisioning.status === "failed") ||
            (r.classId && (r.classStatus !== "active" || !r.codeActive))) {
          actions.push(T.btn("Retry provisioning", { small: true, onClick: function () { retry(r); } }));
        }
        actions.push(T.btn("Revoke", { small: true, danger: true, onClick: function () { revoke(r); } }));
      } else {
        actions.push(T.btn("Reopen for review", { small: true, onClick: function () { setStatus(r, "approved"); } }));
      }
      return h("div", { class: "t-row-actions" }, actions);
    }

    function setStatus(r, status) {
      return ctx.call("setAcademicAssignmentStatus", { assignmentId: r.id, status: status }).then(function (result) {
        if (result && result.ok === false) {
          showNotice("Provisioning failed", result.message || result.errorCode || "The assignment remains approved. Correct the issue and retry activation.", "error");
        } else {
          showNotice("Assignment updated", "The assignment is now " + status + ".", "success");
        }
        return load();
      }, function (err) { T.showError(alert, err); });
    }

    function activate(r) {
      return T.confirm({
        title: "Activate this assignment?",
        message: "This creates one class for " + r.subjectCode + " · " + r.section + " and issues a unique joining code. No class is created for Pending or Approved assignments.",
        confirmLabel: r.lastProvisioning && r.lastProvisioning.status === "failed" ? "Retry activation" : "Activate and provision",
      }).then(function (yes) { if (yes) return setStatus(r, "active"); });
    }

    function revoke(r) {
      return T.confirm({
        title: "Revoke this assignment?",
        message: "The generated class will close and its join code will stop accepting enrollments. Existing class and enrollment history is retained.",
        confirmLabel: "Revoke assignment",
        danger: true,
      }).then(function (yes) { if (yes) return setStatus(r, "revoked"); });
    }

    function retry(r) {
      return ctx.call("retryAcademicProvisioning", r.id).then(function (result) {
        if (result && result.ok === false) {
          showNotice("Provisioning retry failed", result.message || result.errorCode || "The operation can be safely retried.", "error");
        } else {
          showNotice("Provisioning complete", "The class and joining code are ready.", "success");
        }
        return load();
      }, function (err) { T.showError(alert, err); });
    }

    function addDialog() {
      var fields = {
        teacherId: T.field({ label: "Teacher ID", required: true, placeholder: "e.g. 12345678", maxlength: 20 }),
        subjectCode: T.field({ label: "Subject code", required: true, maxlength: 20 }),
        subjectName: T.field({ label: "Subject name", required: true, maxlength: 120 }),
        program: T.field({ label: "Academic program", required: true, maxlength: 80 }),
        yearLevel: T.field({ label: "Year level", type: "select", value: "1", options: [1, 2, 3, 4, 5, 6].map(function (n) { return [String(n), String(n)]; }) }),
        section: T.field({ label: "Section", required: true, maxlength: 40, placeholder: "e.g. A or BSCE - 1A",
          hint: "Must match the section on the students' masterlist so they can join." }),
        academicYear: T.field({ label: "Academic year", required: true, maxlength: 9, placeholder: "2026-2027" }),
        semester: T.field({ label: "Semester", type: "select", value: "first", options: SEMESTERS }),
      };
      var grid = h("div", { class: "t-form-grid" }, Object.keys(fields).map(function (key) { return fields[key].wrap; }));
      T.dialog({ title: "Add academic assignment", eyebrow: "Starts Pending", wide: true, body: grid,
        lead: "The teacher must already exist in the Teacher Masterlist. This assignment will not create a class until it is approved and activated.",
        actions: [{ label: "Cancel" }, { label: "Save pending assignment", primary: true, busyLabel: "Saving…", onClick: function () {
          var input = {};
          Object.keys(fields).forEach(function (key) { input[key] = fields[key].input.value; });
          return ctx.call("saveAcademicAssignment", input).then(function () {
            T.announce("Assignment saved as Pending.");
            load();
          });
        } }] });
    }

    function openImport() {
      state.importKey = null;
      importBox.innerHTML = "";
      var input = h("input", { type: "file", accept: ".csv,.xlsx", class: "visually-hidden", id: "assignment-file" });
      var choose = h("label", { class: "a-drop cut-frame", for: "assignment-file" }, [
        h("span", { class: "a-drop__title" }, "Choose an assignment CSV or Excel (.xlsx) file"),
        h("span", { class: "a-drop__text" }, "Import preview runs server-side; imported rows remain Pending."),
      ]);
      var status = h("div", { "aria-live": "polite" });
      importBox.appendChild(h("div", { class: "a-drop-wrap" }, [input, choose]));
      importBox.appendChild(status);
      input.addEventListener("change", function () {
        if (!input.files || !input.files.length) return;
        status.innerHTML = "";
        ui.renderState(status, { tone: "busy", title: "Reading file", text: "The file stays in this browser until the server-side preview is requested." });
        FILE.read(input.files[0]).then(function (data) {
          var sheets = data.sheets.filter(function (sheet) { return !sheet.hidden && sheet.rows.length; });
          if (!sheets.length) throw new ExamApp.ApiError("VALIDATION", "The workbook has no visible rows.");
          renderAssignmentMapping(data, sheets[0], status, sheets);
        }).catch(function (err) {
          status.innerHTML = "";
          T.showError(status, err, { title: "Could not read assignment file" });
        });
      });
    }

    function renderAssignmentMapping(file, sheet, target, visibleSheets, chosenHeader) {
      target.innerHTML = "";
      visibleSheets = visibleSheets || [sheet];
      var headerIndex = chosenHeader == null ? MAP.guessHeaderRow(sheet.rows, "academicAssignment") : chosenHeader;
      var headers = sheet.rows[headerIndex] ? sheet.rows[headerIndex].cells : [];
      var detected = MAP.detect(headers, "academicAssignment");
      var mapping = detected.mapping;
      var fields = MAP.fieldsOf("academicAssignment");
      var pickers = h("div", { class: "a-import-mapping" });
      var controls = h("div", { class: "a-toolbar a-import-pickers" });
      if (visibleSheets.length > 1) {
        var sheetSelect = h("select", { class: "input input--select", "aria-label": "Workbook sheet" });
        visibleSheets.forEach(function (item, index) {
          sheetSelect.appendChild(h("option", { value: String(index) }, item.name));
        });
        sheetSelect.value = String(visibleSheets.indexOf(sheet));
        sheetSelect.addEventListener("change", function () {
          renderAssignmentMapping(file, visibleSheets[Number(sheetSelect.value)], target, visibleSheets);
        });
        controls.appendChild(h("div", { class: "field a-toolbar__wide" }, [
          h("label", { class: "field__label" }, "Worksheet"),
          h("div", { class: "input-frame cut-frame cut-frame--sm" }, sheetSelect),
        ]));
      }
      var headerSelect = h("select", { class: "input input--select", "aria-label": "Header row" });
      sheet.rows.slice(0, 10).forEach(function (row, index) {
        headerSelect.appendChild(h("option", { value: String(index) }, "Line " + row.line + ": " + row.cells.filter(Boolean).slice(0, 4).join(" · ")));
      });
      headerSelect.value = String(headerIndex);
      headerSelect.addEventListener("change", function () {
        renderAssignmentMapping(file, sheet, target, visibleSheets, Number(headerSelect.value));
      });
      controls.appendChild(h("div", { class: "field a-toolbar__wide" }, [
        h("label", { class: "field__label" }, "Heading row"),
        h("div", { class: "input-frame cut-frame cut-frame--sm" }, headerSelect),
      ]));
      fields.forEach(function (field) {
        var select = h("select", { class: "input input--select", id: "assignment-map-" + field.key });
        select.appendChild(h("option", { value: "" }, "— Select column —"));
        headers.forEach(function (value, index) {
          select.appendChild(h("option", { value: String(index) }, columnName(index) + " · " + (String(value || "").trim() || "Column " + (index + 1))));
        });
        if (mapping[field.key] != null) select.value = String(mapping[field.key]);
        select.addEventListener("change", function () {
          if (select.value === "") delete mapping[field.key];
          else mapping[field.key] = Number(select.value);
        });
        pickers.appendChild(h("div", { class: "field" }, [
          h("label", { class: "field__label", for: select.id }, field.label + " (required)"),
          h("div", { class: "input-frame cut-frame cut-frame--sm" }, select),
        ]));
      });
      var problems = h("div", { "aria-live": "polite" });
      var check = T.btn("Preview assignments", { primary: true, small: false, onClick: function () {
        problems.innerHTML = "";
        var issues = MAP.mappingProblems(mapping, "academicAssignment");
        if (issues.length) {
          problems.appendChild(h("ul", { class: "notice cut-frame a-warn-list" }, issues.map(function (issue) { return h("li", null, issue); })));
          return;
        }
        var dataRows = sheet.rows.slice(headerIndex + 1);
        if (!dataRows.length) {
          problems.appendChild(h("p", { class: "notice cut-frame" }, "The selected worksheet has no data rows below its heading."));
          return;
        }
        if (dataRows.length > 2000) {
          problems.appendChild(h("p", { class: "notice cut-frame" }, "Import at most 2,000 assignments per file."));
          return;
        }
        var rows = MAP.buildRows(dataRows, mapping, "academicAssignment");
        ui.renderState(problems, { tone: "busy", title: "Validating assignments", text: "Checking teacher IDs, duplicate assignments and academic fields." });
        ctx.call("previewAcademicAssignments", { rows: rows }).then(function (result) {
          renderAssignmentPreview(target, problems, rows, result);
        }, function (err) { T.showError(problems, err, { title: "Assignment preview failed" }); });
      } });
      target.appendChild(T.kv([["File", file.fileName], ["Sheet", sheet.name], ["Rows", String(Math.max(0, sheet.rows.length - headerIndex - 1))]]));
      target.appendChild(controls);
      target.appendChild(pickers);
      target.appendChild(h("div", { class: "form-actions" }, [check, T.btn("Cancel", { small: false, onClick: startImportPanel })]));
      target.appendChild(problems);
    }

    function renderAssignmentPreview(target, problems, rows, result) {
      problems.innerHTML = "";
      var counts = { new: 0, imported: 0, duplicate: 0, invalid: 0 };
      (result.items || []).forEach(function (item) { counts[item.status] = (counts[item.status] || 0) + 1; });
      problems.appendChild(T.kv([
        [result.applied ? "Imported" : "New assignments", String(result.applied ? counts.imported : counts.new)],
        ["Duplicates", String(counts.duplicate)],
        ["Invalid", String(counts.invalid)],
      ]));
      var shown = (result.items || []).slice(0, 100);
      if (shown.length) problems.appendChild(T.table([
        { label: "File line", num: true, render: function (r) { return String(r.line); } },
        { label: "Teacher ID", render: function (r) { return r.teacherId; } },
        { label: "Subject", render: function (r) { return r.subjectCode + " — " + r.subjectName; } },
        { label: "Program / year / section", render: function (r) { return [r.program, r.yearLevel ? "Year " + r.yearLevel : "", r.section].filter(Boolean).join(" · "); } },
        { label: "Result", render: function (r) { return chip(titleCase(r.status), r.status === "new" ? "active" : r.status === "invalid" ? "returned" : "draft"); } },
        { label: "Issues", render: function (r) { return (r.errors || []).join(" "); } },
      ], shown, { label: "Assignment import preview", compact: true }));
      if ((result.items || []).length > shown.length) {
        problems.appendChild(h("p", { class: "text-muted" }, "Showing the first 100 rows; download the complete preview report below."));
      }
      problems.appendChild(h("div", { class: "form-actions" }, [
        T.btn("Download preview report", { onClick: function () {
          var columns = ["line", "teacherId", "subjectCode", "subjectName", "program", "yearLevel", "section", "academicYear", "semester", "status", "errors"];
          var data = (result.items || []).map(function (r) {
            var copy = {};
            columns.forEach(function (key) { copy[key] = key === "errors" ? (r.errors || []).join("; ") : r[key] == null ? "" : r[key]; });
            return copy;
          });
          S.download("academic-assignment-preview.csv", ExamApp.adminCsv.toCsv(columns, data));
        } }),
        counts.new ? T.btn("Import " + counts.new + " new assignments", { primary: true, onClick: function () {
          return T.confirm({
            title: "Import academic assignments?",
            message: counts.new + " new rows will be added as Pending. " + counts.duplicate + " duplicates will be skipped and " + counts.invalid + " invalid rows will remain unimported.",
            confirmLabel: "Import new assignments",
          }).then(function (yes) {
            if (!yes) return;
            var key = state.importKey || (state.importKey = ExamApp.adminApi.idempotencyKey("assignment-import"));
            return ctx.call("importAcademicAssignments", { rows: rows, idempotencyKey: key }).then(function (committed) {
              var message = committed.created + " added as Pending; " + committed.duplicates + " duplicates; " + committed.invalid + " invalid.";
              showNotice("Import complete", message, committed.invalid ? "warning" : "success");
              renderAssignmentPreview(target, problems, rows, committed);
              load();
            });
          });
        } }) : null,
        T.btn("Choose another file", { onClick: startImportPanel }),
      ]));
    }

    function startImportPanel() {
      importBox.innerHTML = "";
      importBox.appendChild(h("p", { class: "text-muted" },
        "Imports are checked by the database before confirmation. New rows start Pending; duplicates and invalid rows are reported and are not provisioned."));
    }

    function semesterLabel(value) {
      return value === "first" ? "1st semester" : value === "second" ? "2nd semester" : value === "summer" ? "Summer" : value || "—";
    }
    function columnName(index) {
      var value = "", n = index + 1;
      while (n > 0) {
        var remainder = (n - 1) % 26;
        value = String.fromCharCode(65 + remainder) + value;
        n = Math.floor((n - 1) / 26);
      }
      return value;
    }
    function titleCase(value) { return String(value || "").charAt(0).toUpperCase() + String(value || "").slice(1); }
    function statusTone(value) { return value === "active" ? "active" : value === "approved" ? "scheduled" : value === "revoked" ? "inactive" : "pending"; }

    load();
    loadReviews();
    if (T.param("action") === "import") {
      T.setParam("action", "");
      openImport();
    }
  });
})(window.ExamApp);
