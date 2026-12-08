/* ==========================================================================
   Notifications — read / unread, filter by type, mark one or all as read,
   and open the related class, examination or result.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var C = ExamApp.classroom;
  var CUI = ExamApp.classroomUI;
  var ui = ExamApp.ui;
  var el = CUI.el;
  var alertEl = document.getElementById("page-alert");
  var box = document.querySelector('[data-region="notifications"]');
  var markAll = document.querySelector("[data-mark-all]");
  var typeSel = document.getElementById("note-type");
  var status = document.getElementById("note-status");
  var token = null, list = null, show = "all";

  function changed() {
    var unread = list.filter(function (n) { return !n.read; }).length;
    document.querySelector("[data-unread-count]").textContent = unread ? "(" + unread + ")" : "";
    markAll.disabled = !unread;
    window.dispatchEvent(new CustomEvent("notifications:changed"));
  }

  function render() {
    var type = typeSel.value;
    var items = list.filter(function (n) { return (show === "all" || !n.read) && (!type || n.type === type); });
    box.innerHTML = "";
    if (!items.length) {
      var unreadView = show === "unread";
      ui.renderState(box, { tone: "info", title: unreadView ? "No unread notifications" : "No notifications",
        text: unreadView ? "You're all caught up." : type ? "Nothing of this type yet." : "Possible exam dates, special examinations and face-to-face computer-lab exams will appear here." });
      return;
    }
    var ul = el("ul", "cr-notes cr-notes--full");
    items.forEach(function (n) {
      ul.appendChild(CUI.notificationItem(n, { token: token, onChange: function () { changed(); if (show === "unread") render(); } }));
    });
    box.appendChild(ul);
  }

  function setShow(v) {
    show = v;
    document.querySelectorAll("[data-filter]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.filter === v)); });
    if (list) render();
  }

  document.querySelectorAll("[data-filter]").forEach(function (b) { b.addEventListener("click", function () { setShow(b.dataset.filter); }); });
  typeSel.addEventListener("change", function () { if (list) render(); });

  markAll.addEventListener("click", function () {
    ui.setBusy(markAll, true, "Marking");
    C.markNotificationsRead(token, "all").then(function () {
      list.forEach(function (n) { n.read = true; });
      ui.setBusy(markAll, false);
      changed();
      render();
      status.textContent = "All notifications marked as read.";
    }).catch(function (err) {
      ui.setBusy(markAll, false);
      ui.showAlert(alertEl, { title: "Unable to update", message: ui.errorMessage(err) });
    });
  });

  function load() {
    ui.renderState(box, { tone: "busy", title: "Loading notifications", text: "One moment…" });
    C.listNotifications(token).then(function (l) { list = l; changed(); render(); }).catch(function (err) {
      ui.renderState(box, { tone: "error", title: "Unable to load notifications", text: ui.errorMessage(err) });
      var b = el("button", "btn btn--ghost btn--sm cr-retry", "Try again");
      b.type = "button";
      b.addEventListener("click", load);
      box.appendChild(b);
    });
  }

  ExamApp.shell.init("notifications").then(function (ctx) { token = ctx.session.token; load(); }).catch(function (err) {
    ui.showAlert(alertEl, { title: "Unable to load your profile", message: ui.errorMessage(err), focus: false });
    var s = ExamApp.auth.getSession(); if (s) { token = s.token; load(); }
  });
})(window.ExamApp);
