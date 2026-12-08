/* ==========================================================================
   Examination Center — every exam from the student's enrolled classes,
   organised by status tabs (hash: #all|upcoming|available|in-progress|
   submitted|released), with search and a class filter.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var C = ExamApp.classroom;
  var CUI = ExamApp.classroomUI;
  var ui = ExamApp.ui;
  var el = CUI.el;

  var TABS = ["all", "upcoming", "available", "in-progress", "submitted", "released"];
  var MATCH = {
    "all":         function () { return true; },
    "upcoming":    function (x) { return x.status === "upcoming"; },
    "available":   function (x) { return x.status === "available"; },
    "in-progress": function (x) { return x.status === "in-progress"; },
    "submitted":   function (x) { return x.hasSubmission && x.status !== "released"; },
    "released":    function (x) { return x.status === "released"; },
  };
  var EMPTY = {
    "all":         ["No examinations", "Examinations from your enrolled classes appear here."],
    "upcoming":    ["No upcoming examinations", "Scheduled examinations that have not opened yet appear here."],
    "available":   ["Nothing available right now", "Open examinations you can start appear here."],
    "in-progress": ["No examination in progress", "An attempt you started but haven't submitted appears here."],
    "submitted":   ["No submissions awaiting results", "Submitted examinations stay here until your instructor releases the results."],
    "released":    ["No released results yet", "Released results appear here and in My Results."],
  };

  var alertEl = document.getElementById("page-alert");
  var box = document.querySelector('[data-region="exams"]');
  var panel = document.getElementById("exam-panel");
  var search = document.getElementById("exam-search");
  var classSel = document.getElementById("exam-class");
  var status = document.getElementById("exam-status");
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
  var token = null, exams = null, current = "all";

  function tabFromHash() {
    var t = (window.location.hash || "").replace("#", "");
    return TABS.indexOf(t) !== -1 ? t : "all";
  }

  function select(name, focus) {
    current = name;
    tabs.forEach(function (t) {
      var on = t.dataset.tab === name;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      if (on) { panel.setAttribute("aria-labelledby", t.id); if (focus) t.focus(); }
    });
    if (exams) render();
  }

  function go(name, focus) {
    if (tabFromHash() !== name) history.replaceState(null, "", "#" + name);
    select(name, focus);
  }

  tabs.forEach(function (t, i) {
    t.addEventListener("click", function () { go(t.dataset.tab, false); });
    t.addEventListener("keydown", function (e) {
      var j = null;
      if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
      else if (e.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = tabs.length - 1;
      if (j === null) return;
      e.preventDefault();
      go(tabs[j].dataset.tab, true);
    });
  });
  window.addEventListener("hashchange", function () { select(tabFromHash(), false); });

  function counts() {
    TABS.forEach(function (k) {
      var n = exams.filter(MATCH[k]).length;
      var c = document.querySelector('[data-count="' + k + '"]');
      c.textContent = n;
      c.hidden = false;
    });
  }

  function render() {
    var q = search.value.trim().toLowerCase();
    var cls = classSel.value;
    var inTab = exams.filter(MATCH[current]);
    var list = inTab.filter(function (x) {
      if (cls && x.classId !== cls) return false;
      return !q || [x.title, x.subject, x.subjectCode, x.type, x.instructor].join(" ").toLowerCase().indexOf(q) !== -1;
    });
    // Order: in progress, available, upcoming by deadline; finished newest first.
    var rank = { "in-progress": 0, "available": 1, "upcoming": 2, "submitted": 3, "released": 4, "expired": 5 };
    list.sort(function (a, b) {
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return rank[a.status] >= 3 ? b.deadline.localeCompare(a.deadline) : a.deadline.localeCompare(b.deadline);
    });
    box.innerHTML = "";
    status.textContent = (q || cls) ? "Showing " + list.length + " of " + inTab.length + " examinations." : "";
    if (!list.length) {
      if (inTab.length) {
        ui.renderState(box, { tone: "info", title: "No matching examinations", text: "Try another search or class." });
        var clear = el("button", "btn btn--ghost btn--sm cr-empty-action", "Clear search and filter");
        clear.type = "button";
        clear.addEventListener("click", function () { search.value = ""; classSel.value = ""; render(); search.focus(); });
        box.appendChild(clear);
      } else {
        ui.renderState(box, { tone: "info", title: EMPTY[current][0], text: EMPTY[current][1] });
      }
      return;
    }
    var grid = el("div", "cr-exam-grid");
    list.forEach(function (x) {
      grid.appendChild(CUI.examCard(x, { showClass: true, onView: function (ex, btn) { CUI.openExam(token, ex.id, { showClassLink: true }, btn); } }));
    });
    box.appendChild(grid);
  }

  var timer = null;
  search.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(function () { if (exams) render(); }, 120); });
  classSel.addEventListener("change", function () { if (exams) render(); });

  function load() {
    ui.renderState(box, { tone: "busy", title: "Loading examinations", text: "One moment…" });
    C.listExams(token, { scope: "all" }).then(function (list) {
      exams = list;
      var seen = {};
      classSel.length = 1;
      list.forEach(function (x) {
        if (seen[x.classId]) return;
        seen[x.classId] = true;
        var o = document.createElement("option");
        o.value = x.classId;
        o.textContent = x.subjectCode + " · " + x.subject;
        classSel.appendChild(o);
      });
      counts();
      render();
    }).catch(function (err) {
      ui.renderState(box, { tone: "error", title: "Unable to load examinations", text: ui.errorMessage(err) });
      var b = el("button", "btn btn--ghost btn--sm cr-retry", "Try again");
      b.type = "button";
      b.addEventListener("click", load);
      box.appendChild(b);
    });
  }

  select(tabFromHash(), false);
  ExamApp.shell.init("exams").then(function (ctx) { token = ctx.session.token; load(); }).catch(function (err) {
    ui.showAlert(alertEl, { title: "Unable to load your profile", message: ui.errorMessage(err), focus: false });
    var s = ExamApp.auth.getSession(); if (s) { token = s.token; load(); }
  });
})(window.ExamApp);
