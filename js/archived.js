/* ==========================================================================
   Archived Classes — classes the student archived, with Restore.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var C = ExamApp.classroom;
  var CUI = ExamApp.classroomUI;
  var ui = ExamApp.ui;
  var el = CUI.el;
  var alertEl = document.getElementById("page-alert");
  var box = document.querySelector('[data-region="archived"]');
  var token = null;

  function restore(c, btn) {
    ui.setBusy(btn, true, "Restoring");
    C.setClassArchived(token, c.id, false).then(function () {
      ui.showAlert(alertEl, { tone: "success", title: "Class restored", message: c.title + " is back in My Classes.", focus: false });
      load();
    }).catch(function (err) {
      ui.setBusy(btn, false);
      ui.showAlert(alertEl, { title: "Unable to restore", message: ui.errorMessage(err) });
    });
  }

  function load() {
    ui.renderState(box, { tone: "busy", title: "Loading archived classes", text: "One moment…" });
    C.listClasses(token, { archived: true }).then(function (list) {
      box.innerHTML = "";
      if (!list.length) {
        ui.renderState(box, { tone: "info", title: "No archived classes", text: "Archive a class from its About tab to move it here." });
        var a = el("a", "btn btn--ghost btn--sm cr-empty-action", "Go to My Classes");
        a.href = ExamApp.config.routes.classes;
        box.appendChild(a);
        return;
      }
      var grid = el("div", "cr-class-grid");
      list.forEach(function (c) { grid.appendChild(CUI.classCard(c, { onRestore: restore })); });
      box.appendChild(grid);
    }).catch(function (err) {
      ui.renderState(box, { tone: "error", title: "Unable to load", text: ui.errorMessage(err) });
      var b = el("button", "btn btn--ghost btn--sm cr-retry", "Try again");
      b.type = "button";
      b.addEventListener("click", load);
      box.appendChild(b);
    });
  }

  ExamApp.shell.init("archived").then(function (ctx) { token = ctx.session.token; load(); }).catch(function (err) {
    ui.showAlert(alertEl, { title: "Unable to load your profile", message: ui.errorMessage(err), focus: false });
    var s = ExamApp.auth.getSession(); if (s) { token = s.token; load(); }
  });
})(window.ExamApp);
