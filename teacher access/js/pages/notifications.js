/* ==========================================================================
   TEACHER ACCESS — Notifications.
   Approval decisions, submissions, schedule changes, appeal updates,
   announcements and institutional notices. Loaded on demand (no polling).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var TYPES = [["", "All"], ["approval", "Approvals"], ["submission", "Submissions"], ["schedule", "Schedules"], ["appeal", "Appeals"], ["announcement", "Announcements"], ["admin", "Institutional"]];
  var KIND = { approval: "Approval", submission: "Submission", schedule: "Schedule", appeal: "Appeal", announcement: "Announcement", admin: "Institutional" };

  T.page("notifications", function (ctx) {
    var type = T.param("type"), unreadOnly = false;
    ctx.root.appendChild(T.pageHead("Notifications", "Updates about your examinations, classes and appeals.",
      [T.btn("Mark all as read", { onClick: function () { mark("all"); } })]));
    var only = T.field({ label: "Unread only", type: "checkbox" });
    only.input.addEventListener("change", function () { unreadOnly = only.input.checked; load(); });
    ctx.root.appendChild(h("div", { class: "t-toolbar" }, [T.chips(TYPES, type, function (v) { type = v; T.setParam("type", v); load(); }, "Type"), only.wrap]));
    var box = h("div");
    ctx.root.appendChild(box);

    function load() {
      T.loadRegion(box, "Loading notifications", function () {
        return api.listNotifications(ctx.token, { type: type || undefined, unread: unreadOnly }).then(function (list) {
          box.innerHTML = "";
          if (!list.length) return T.empty(box, "You're all caught up", "Nothing to show for this filter.");
          box.appendChild(h("ul", { class: "cr-notes cr-notes--full" }, list.map(function (n) {
           return h("li", { class: "cr-note" + (n.read ? "" : " is-unread") }, [h("div", { class: "cr-note__body" }, [
              h("p", { class: "cr-note__meta" }, [h("span", { class: "cr-note__kind" }, (n.priority === "high" ? "Important · " : "") + (KIND[n.type] || "Notice")),
                h("time", { datetime: n.at, title: ui.formatDate(n.at) }, T.relative(n.at))]),
              h("p", { class: "cr-note__title" }, T.notificationTitle(n, ctx.token)),
              n.body ? h("p", { class: "cr-note__text" }, n.body) : null,
              !n.read ? T.btn("Mark as read", { onClick: function () { mark([n.id]); }, aria: "Mark as read: " + n.title }) : null,
            ])]);
          })));
        });
      });
    }

    function mark(ids) {
      api.markNotificationsRead(ctx.token, ids).then(function () { ExamApp.teacherShell.refreshUnread(); load(); }, function (err) { T.showError(ctx.alert, err); });
    }

    load();
  });
})(window.ExamApp);
