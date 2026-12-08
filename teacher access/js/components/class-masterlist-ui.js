/* ==========================================================================
   TEACHER ACCESS — "Class masterlist" section for one class.

   Upload a CSV of the class's students. The SERVER checks every row against
   the registrar's masterlist and admits only matching, enrolled students.
   Flow: choose file → Check (preview, nothing changes) → review matches and
   rejections → Upload and apply. Once a class has a masterlist, students not
   on it cannot join the class or unlock its exams.

   Usage: ExamApp.classMasterlistUI.section(ctx, classInfo, onChange) -> Element
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var CM = ExamApp.centralMasterlist;   // CSV parsing helpers (shared; no data access)
  var MAX_BYTES = 1024 * 1024;

  var TEMPLATE = "student_id,last_name,first_name,section,gmail\r\n24-10001,Dela Cruz,Juan,BSCE - 3A,juan.delacruz.mock@gmail.com\r\n";

  function download(name, text) {
    var url = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }));
    var a = h("a", { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function section(ctx, cls, onChange) {
    var body = h("div", { class: "stack" });
    var el = T.section("Class masterlist", body);
    load();
    return el;

    function load() {
      ui.renderState(body, { tone: "busy", title: "Loading class masterlist", text: "One moment…" });
      api.getClassMasterlist(ctx.token, cls.id).then(render, function (err) {
        if (T.handleAuth(err)) return;
        ui.renderState(body, { tone: "error", title: "Unable to load", text: ui.errorMessage(err) });
      });
    }

    function render(d) {
      body.innerHTML = "";
      var m = d.masterlist, archived = cls.status === "archived";
      if (m) {
        var off = d.members.filter(function (x) { return x.enrollmentStatus === "enrolled" && !x.onList; }).length;
        body.appendChild(T.kv([
          ["Status", h("span", { class: "t-status t-status--active" }, "Restricted to the masterlist")],
          ["File", m.fileName], ["Students on the list", String(m.count)], ["Uploaded", ui.formatDate(m.uploadedAt)],
          off ? ["Needs attention", off + " enrolled student" + (off === 1 ? " is" : "s are") + " not on the list"] : null,
        ]));
        body.appendChild(h("p", { class: "text-muted t-post-codehint" }, "Only students on this list — whose details matched the registrar's masterlist — can join this class or unlock its exams."));
      } else {
        body.appendChild(h("p", { class: "text-muted t-post-codehint" },
          "No masterlist uploaded. Upload your class list to make sure only the right students can join: each row is checked against the registrar's masterlist and students whose details don't match are refused."));
      }
      body.appendChild(h("div", { class: "t-row-actions" }, [
        !archived ? T.btn(m ? "Upload a new version" : "Upload class masterlist", { primary: true, onClick: function () { upload(m); } }) : null,
        T.btn("Download CSV template", { onClick: function () { download("class-masterlist-template.csv", TEMPLATE); } }),
        m && !archived ? T.btn("Remove restriction", { danger: true, onClick: function () { remove(m); } }) : null,
      ]));
    }

    function remove(m) {
      T.confirm({ title: "Remove the class masterlist?", message: "Anyone with the class code could join again, and its exams would follow the class roster only. Students already in the class stay enrolled.", confirmLabel: "Remove restriction" }).then(function (y) {
        if (!y) return;
        api.removeClassMasterlist(ctx.token, cls.id, { baseVersion: m.version }).then(function () { T.announce("Class masterlist removed."); load(); if (onChange) onChange(); },
          function (err) { if (!T.handleAuth(err)) T.showError(ctx.alert, err); });
      });
    }

    function upload(current) {
      var file = h("input", { type: "file", accept: ".csv,text/csv", id: "cm-file", class: "t-file-input" });
      var fileErr = h("p", { class: "field__error", hidden: true });
      var drop = T.field({ label: "Mark students who are not in this file as dropped", type: "checkbox",
        hint: "Leave unticked to keep them (they are listed in the preview so you can decide)." });
      var result = h("div");
      var parsed = null, key = null;
      var dlg = T.dialog({
        title: "Upload class masterlist", eyebrow: cls.subjectCode + " · " + cls.section, xwide: true,
        lead: "CSV with columns student_id, last_name, first_name (section and gmail are optional and checked too). Excel: File → Save As → CSV.",
        body: h("div", { class: "stack" }, [
          h("div", { class: "field" }, [h("label", { class: "field__label", for: "cm-file" }, "CSV file"), file,
            h("p", { class: "field__hint" }, "Up to 1,000 students · 1 MB. Rows are checked against the registrar's masterlist; nothing changes until you confirm."), fileErr]),
          drop.wrap, result,
        ]),
        actions: [
          { label: "Cancel" },
          { label: "Check file", onClick: function () { return check(false); } },
          { label: "Upload and apply", primary: true, onClick: function () { return check(true); } },
        ],
      });
      file.addEventListener("change", function () { parsed = null; key = null; result.innerHTML = ""; fileErr.hidden = true; });
      drop.input.addEventListener("change", function () { key = null; });

      function fail(msg) { fileErr.textContent = msg; fileErr.hidden = false; file.focus(); return true; }

      function read() {
        if (parsed) return Promise.resolve(parsed);
        var f = file.files[0];
        if (!f) return Promise.reject(new ExamApp.ApiError("LOCAL", "Choose a CSV file."));
        if (!/\.csv$/i.test(f.name)) return Promise.reject(new ExamApp.ApiError("LOCAL", "Use a .csv file (in Excel: File → Save As → CSV UTF-8)."));
        if (f.size > MAX_BYTES) return Promise.reject(new ExamApp.ApiError("LOCAL", "The file is larger than 1 MB."));
        return f.text().then(function (text) {
          var p = CM.parseCsv(text, ["studentId", "lastName", "firstName"]);
          if (p.error) throw new ExamApp.ApiError("LOCAL", p.error + " Expected a header row like: student_id, last_name, first_name.");
          if (!p.rows.length) throw new ExamApp.ApiError("LOCAL", "The file has a header but no student rows.");
          parsed = { name: f.name, rows: p.rows };
          return parsed;
        });
      }

      function check(apply) {
        dlg.clearError();
        return read().then(function (p) {
          if (apply) key = key || api.idempotencyKey("cml");
          return api.uploadClassMasterlist(ctx.token, cls.id, { fileName: p.name, rows: p.rows, apply: apply, dropMissing: drop.input.checked,
            baseVersion: current ? current.version : undefined, idempotencyKey: apply ? key : undefined });
        }).then(function (res) {
          showResult(res);
          if (res.applied) {
            T.announce(res.matched.length + " student" + (res.matched.length === 1 ? "" : "s") + " admitted from the masterlist.");
            load(); if (onChange) onChange();
            return false;                                   // close the dialog
          }
          return true;                                      // preview: keep open
        }, function (err) {
          if (err && err.code === "LOCAL") return fail(err.message);
          if (T.handleAuth(err)) return true;
          if (!api.isRetryable(err)) key = null;
          throw err;
        });
      }

      function showResult(res) {
        result.innerHTML = "";
        result.appendChild(T.kv([
          ["Match the registrar's masterlist", String(res.matched.length)],
          ["Rejected", String(res.rejected.length)],
          ["In the class but not in this file", String(res.notOnList.length) + (res.notOnList.length ? (drop.input.checked ? " — will be marked dropped" : " — will be kept") : "")],
        ]));
        if (res.rejected.length) {
          result.appendChild(h("h3", { class: "t-cm-sub" }, "Rejected rows (not admitted)"));
          result.appendChild(T.table([
            { label: "Line", num: true, render: function (r) { return String(r.line); } },
            { label: "Student ID", render: function (r) { return r.studentNo; } },
            { label: "Why", render: function (r) { return h("ul", { class: "t-cm-problems" }, r.problems.map(function (x) { return h("li", null, x); })); } },
          ], res.rejected, { label: "Rejected rows", compact: true }));
        }
        if (res.matched.length) {
          result.appendChild(h("h3", { class: "t-cm-sub" }, "Matching students"));
          result.appendChild(T.table([
            { label: "Line", num: true, render: function (r) { return String(r.line); } },
            { label: "Student", render: function (r) { return r.fullName + " (" + r.studentNo + ")"; } },
            { label: "Change", render: function (r) { return r.change; } },
          ], res.matched, { label: "Matching students", compact: true }));
        }
        if (res.notOnList.length) {
          result.appendChild(h("h3", { class: "t-cm-sub" }, "In the class but not in this file"));
          result.appendChild(h("p", { class: "text-muted" }, res.notOnList.map(function (s) { return s.fullName + " (" + s.studentNo + ")"; }).join(", ")));
        }
        result.appendChild(h("p", { class: "text-muted t-post-codehint" }, res.applied ? "Applied." :
          "Preview only — nothing has changed. Fix rejected rows with the registrar's details, or press “Upload and apply” to admit the matching students."));
      }
    }
  }

  ExamApp.classMasterlistUI = Object.freeze({ section: section });
})(window.ExamApp);
