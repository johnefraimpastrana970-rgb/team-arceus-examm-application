/* ==========================================================================
   TEACHER ACCESS — Reports and Analytics.
   Figures are computed by the SERVER from the teacher's own classes in an
   assigned subject only (an unassigned subject or another teacher's class
   answers NOT_FOUND). Export: CSV (opens in Excel / Sheets) and Print.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;

  function csvCell(v) {
    var s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                 // no formula injection in spreadsheets
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function downloadCsv(rep) {
    var lines = [];
    var row = function (a) { lines.push(a.map(csvCell).join(",")); };
    row(["Report", rep.subject.code + " " + rep.subject.title]); row(["Scope", rep.scope]); row(["Generated", rep.generatedAt]); row([]);
    row(["Examination", "Type", "Class", "Enrolled", "Submitted", "Completion %", "Graded", "Average %", "Highest %", "Lowest %"]);
    rep.exams.forEach(function (e) { row([e.title, e.type, e.classLabel, e.enrolled, e.submitted, e.completion, e.graded, e.average, e.highest, e.lowest]); });
    row([]); row(["Student no.", "Name", "Class", "Exams taken", "Exams available", "Missing", "Average %"]);
    rep.students.forEach(function (s) { row([s.studentNo, s.fullName, s.classLabel, s.taken, s.total, s.missing, s.average]); });
    row([]); row(["Missing submissions"]); row(["Student no.", "Name", "Class", "Examination"]);
    rep.missing.forEach(function (m) { row([m.studentNo, m.fullName, m.classLabel, m.examTitle]); });
    var blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = h("a", { href: url, download: rep.subject.code + "-report-" + rep.generatedAt.slice(0, 10) + ".csv" });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  /* One series (score bands) → horizontal bars in one hue, no legend; the
     counts are also in the accessible table below the bars. */
  function distribution(rep) {
    var max = Math.max.apply(null, rep.distribution.map(function (d) { return d.count; }).concat([1]));
    var total = rep.distribution.reduce(function (a, d) { return a + d.count; }, 0);
    var chart = h("div", { class: "t-bars", role: "img", "aria-label": "Score distribution: " + rep.distribution.map(function (d) { return d.label + " " + d.count; }).join(", ") },
      rep.distribution.map(function (d) {
        var pct = total ? Math.round(d.count / total * 100) : 0;
        return h("div", { class: "t-bars__row", title: d.label + ": " + d.count + " graded result" + (d.count === 1 ? "" : "s") + " (" + pct + "%)" }, [
          h("span", { class: "t-bars__label" }, d.label),
          h("span", { class: "t-bars__track" }, h("span", { class: "t-bars__bar", style: "width:" + (d.count / max * 100) + "%" })),
          h("span", { class: "t-bars__value" }, String(d.count)),
        ]);
      }));
    return h("div", null, [chart, h("p", { class: "text-muted t-note" }, total + " graded results across the examinations below.")]);
  }

  T.page("reports", function (ctx) {
    ctx.root.appendChild(T.pageHead("Reports", "Participation, completion and performance for your classes."));
    var subSel = T.field({ label: "Subject", type: "select", options: [["", "Loading…"]] });
    var clsSel = T.field({ label: "Section", type: "select", options: [["", "All my sections"]] });
    var exportBtn = T.btn("Export CSV", { disabled: true });
    var printBtn = T.btn("Print", { onClick: function () { window.print(); } });
    ctx.root.appendChild(h("div", { class: "t-filters t-no-print" }, [subSel.wrap, clsSel.wrap, h("div", { class: "t-row-actions t-filters__actions" }, [exportBtn, printBtn])]));
    var box = h("div");
    ctx.root.appendChild(box);
    var classes = [], rep = null, req = 0;
    exportBtn.addEventListener("click", function () { if (rep) downloadCsv(rep); });

    Promise.all([api.listSubjects(ctx.token), api.listClasses(ctx.token)]).then(function (r) {
      classes = r[1];
      subSel.input.innerHTML = "";
      if (!r[0].length) return T.empty(box, "No assigned subjects", "Reports appear once a subject is assigned to you.");
      r[0].forEach(function (s) { subSel.input.appendChild(h("option", { value: s.id }, s.code + " — " + s.title)); });
      var want = T.param("subject");
      if (want) {
        if (!r[0].some(function (s) { return s.id === want; })) subSel.input.appendChild(h("option", { value: want }, "Unassigned subject (" + want + ")"));
        subSel.input.value = want;          // the server decides; a forged ID answers NOT_FOUND
      }
      fillClasses(); load();
    }, function (err) { T.showError(ctx.alert, err); });

    function fillClasses() {
      clsSel.input.innerHTML = "";
      clsSel.input.appendChild(h("option", { value: "" }, "All my sections"));
      classes.filter(function (c) { return c.subjectId === subSel.input.value; }).forEach(function (c) { clsSel.input.appendChild(h("option", { value: c.id }, c.section)); });
    }
    subSel.input.addEventListener("change", function () { T.setParam("subject", subSel.input.value); fillClasses(); load(); });
    clsSel.input.addEventListener("change", load);

    function load() {
      var mine = ++req;
      exportBtn.disabled = true; rep = null;
      T.loadRegion(box, "Building report", function () {
        return api.getReport(ctx.token, { subjectId: subSel.input.value, classId: clsSel.input.value || undefined }).then(function (r) {
          if (mine !== req) return;
          rep = r; exportBtn.disabled = false; draw(r);
        });
      });
    }

    function pctTxt(v) { return v == null ? "—" : v + "%"; }

    function draw(r) {
      box.innerHTML = "";
      box.appendChild(h("p", { class: "text-muted t-note" }, r.subject.code + " · " + r.scope + " · generated " + ui.formatDate(r.generatedAt)));
      box.appendChild(h("ul", { class: "cr-stats cr-stats--5", "aria-label": "Totals" }, [
        ["Students", r.totals.students], ["Examinations", r.totals.exams], ["Participation", pctTxt(r.totals.participation)],
        ["Average score", pctTxt(r.totals.average)], ["Missing submissions", r.totals.missing],
      ].map(function (p) { return h("li", { class: "cr-stat cut-frame" }, [h("span", { class: "cr-stat__value" }, String(p[1])), h("span", { class: "cr-stat__label" }, p[0])]); })));

      if (!r.exams.length) { var d = h("div"); T.empty(d, "No completed examinations yet", "Figures appear after a published examination opens."); box.appendChild(d); return; }

      box.appendChild(h("div", { class: "cr-home-grid" }, [
        T.section("Score distribution", distribution(r)),
        T.section("By section", T.table([
          { label: "Section", render: function (c) { return h("a", { href: T.links.cls(c.classId) }, c.classLabel); } },
          { label: "Students", num: true, render: function (c) { return String(c.students); } },
          { label: "Exams", num: true, render: function (c) { return String(c.exams); } },
          { label: "Participation", num: true, render: function (c) { return pctTxt(c.participation); } },
          { label: "Average", num: true, render: function (c) { return pctTxt(c.average); } },
        ], r.classes, { label: "By section", compact: true })),
      ]));

      box.appendChild(T.section("Examinations", T.table([
        { label: "Examination", render: function (e) { return h("a", { href: T.links.grades(e.examId) }, e.title); } },
        { label: "Class", render: function (e) { return e.classLabel; } },
        { label: "Submitted", num: true, render: function (e) { return e.submitted + " / " + e.enrolled; } },
        { label: "Completion", num: true, render: function (e) { return e.completion + "%" + (e.closed ? "" : " (open)"); } },
        { label: "Average", num: true, render: function (e) { return pctTxt(e.average); } },
        { label: "High / low", num: true, render: function (e) { return e.highest == null ? "—" : e.highest + "% / " + e.lowest + "%"; } },
      ], r.exams, { label: "Examinations" })));

      var atRisk = r.students.filter(function (s) { return (s.average != null && s.average < 60) || s.missing > 0; });
      box.appendChild(T.section("Students needing attention (" + atRisk.length + ")", atRisk.length ? T.table([
        { label: "Student", render: function (s) { return s.fullName + " (" + s.studentNo + ")"; } },
        { label: "Class", render: function (s) { return s.classLabel; } },
        { label: "Taken", num: true, render: function (s) { return s.taken + " / " + s.total; } },
        { label: "Missing", num: true, render: function (s) { return String(s.missing); } },
        { label: "Average", num: true, render: function (s) { return pctTxt(s.average); } },
      ], atRisk, { label: "Students needing attention" }) : h("p", { class: "text-muted" }, "No student is below 60% or missing an examination.")));

      box.appendChild(T.section("Missing submissions (" + r.missing.length + ")", r.missing.length ? T.table([
        { label: "Student", render: function (m) { return m.fullName + " (" + m.studentNo + ")"; } },
        { label: "Class", render: function (m) { return m.classLabel; } },
        { label: "Examination", render: function (m) { return m.examTitle; } },
      ], r.missing, { label: "Missing submissions" }) : h("p", { class: "text-muted" }, "Everyone submitted the closed examinations.")));
    }
  });
})(window.ExamApp);
