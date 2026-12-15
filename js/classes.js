/* ==========================================================================
   My Classes — enrolled class cards, search, filter and Join class.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var C = ExamApp.classroom;
  var CUI = ExamApp.classroomUI;
  var ui = ExamApp.ui;
  var el = CUI.el;

  var alertEl = document.getElementById("page-alert");
  var box = document.querySelector('[data-region="classes"]');
  var search = document.getElementById("class-search");
  var status = document.getElementById("class-search-status");
  var token = null;
  var list = null;
  var filter = "all";
  var liveAcademic = false;

  function joinButton(label) {
    var b = el("button", "btn btn--primary btn--sm cr-empty-action", label || "Join a class");
    b.type = "button";
    b.addEventListener("click", function () { openJoin(b); });
    return b;
  }

  function openJoin(trigger) {
    CUI.openJoin(token, {
      onJoined: function (s) {
        load();
        ui.showAlert(alertEl, { tone: "success", title: "Class joined", message: s.title + " (" + s.subjectCode + ") was added to My Classes.", focus: false });
        ExamApp.shell.refreshUnread();
      },
    }, trigger);
  }

  function render() {
    box.innerHTML = "";
    if (!list.length) {
      search.disabled = true;
      status.textContent = "";
      ui.renderState(box, { tone: "info", title: "You are not in any class", text: "Join a class with the code from your instructor. Archived classes are under Archived Classes." });
      box.appendChild(joinButton());
      return;
    }
    search.disabled = false;
    var q = search.value.trim().toLowerCase();
    var hits = list.filter(function (c) {
      if (liveAcademic) return !q || [c.title, c.subjectCode, c.section, c.instructorName].join(" ").toLowerCase().indexOf(q) !== -1;
      if (filter === "open" && !c.openExamCount) return false;
      if (filter === "none" && c.openExamCount) return false;
      return !q || [c.title, c.subjectCode, c.section, c.instructorName, c.code].join(" ").toLowerCase().indexOf(q) !== -1;
    });
    if (!hits.length) {
      status.textContent = "No classes match your search or filter.";
      ui.renderState(box, { tone: "info", title: "No matching classes", text: "Try a different search, or choose All." });
      var clear = el("button", "btn btn--ghost btn--sm cr-empty-action", "Clear search and filter");
      clear.type = "button";
      clear.addEventListener("click", function () { search.value = ""; setFilter("all"); search.focus(); });
      box.appendChild(clear);
      return;
    }
    status.textContent = q || filter !== "all" ? "Showing " + hits.length + " of " + list.length + " classes." : "";
    var grid = el("div", "cr-class-grid");
    hits.forEach(function (c) { grid.appendChild(CUI.classCard(c)); });
    box.appendChild(grid);
  }

  function setFilter(f) {
    filter = f;
    document.querySelectorAll("[data-filter]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.filter === f)); });
    if (list) render();
  }

  function load() {
    CUI.skeleton(box, { kind: "cards", label: "Loading classes…" });
    C.listClasses(token, { archived: false }).then(function (l) { list = l; render(); }).catch(function (err) {
      ui.renderState(box, { tone: "error", title: "Unable to load classes", text: ui.errorMessage(err) });
      var b = el("button", "btn btn--ghost btn--sm cr-retry", "Try again");
      b.type = "button";
      b.addEventListener("click", load);
      box.appendChild(b);
    });
  }

  var timer = null;
  search.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(function () { if (list) render(); }, 120); });
  document.querySelectorAll("[data-filter]").forEach(function (b) { b.addEventListener("click", function () { setFilter(b.dataset.filter); }); });
  document.querySelector("[data-join]").addEventListener("click", function (e) { openJoin(e.currentTarget); });

  function begin(t, session) {
    token = t;
    liveAcademic = !!(session && session.identitySession);
    var filterGroup = document.querySelector(".cr-filter");
    if (filterGroup) filterGroup.hidden = liveAcademic;
    if (liveAcademic) {
      var intro = document.querySelector(".cr-view-head p");
      if (intro) intro.textContent = "Your enrolled classes from Supabase. Class streams, exams and coursework are not part of this live slice yet.";
    }
    var flash = CUI.takeFlash();
    if (flash) ui.showAlert(alertEl, { tone: flash.tone || "info", title: flash.title, message: flash.message, focus: false });
    load();
  }

  ExamApp.shell.init("classes").then(function (ctx) { begin(ctx.session.token, ctx.session); }).catch(function (err) {
    ui.showAlert(alertEl, { title: "Unable to load your profile", message: ui.errorMessage(err), focus: false });
    var s = ExamApp.auth.getSession(); if (s) begin(s.token, s);
  });
})(window.ExamApp);
