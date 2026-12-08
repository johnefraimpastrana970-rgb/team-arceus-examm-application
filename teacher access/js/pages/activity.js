/* ==========================================================================
   TEACHER ACCESS — Activity History.
   The teacher's own audit records (read-only: no page or API can edit or
   delete them). Includes refused actions, e.g. a missing permission or a
   schedule conflict. Paged on the server.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var GROUPS = [["", "All"], ["auth", "Sign-in"], ["class", "Classes"], ["schedule", "Schedules"], ["exam", "Examinations"], ["upload", "Uploads"],
    ["announcement", "Announcements"], ["student", "Student records"], ["grade", "Grades"], ["report", "Reports"], ["appeal", "Appeals"]];

  T.page("activity", function (ctx) {
    var state = { action: T.param("group"), result: "", page: 1 };
    ctx.root.appendChild(T.pageHead("Activity History", "A permanent record of what you did in the portal. It cannot be edited or deleted."));
    var denied = T.field({ label: "Refused actions only", type: "checkbox" });
    denied.input.addEventListener("change", function () { state.result = denied.input.checked ? "denied" : ""; state.page = 1; load(); });
    ctx.root.appendChild(h("div", { class: "t-toolbar" }, [T.chips(GROUPS, state.action, function (v) { state.action = v; state.page = 1; T.setParam("group", v); load(); }, "Area"), denied.wrap]));
    var box = h("div");
    ctx.root.appendChild(box);

    function load() {
      T.loadRegion(box, "Loading activity", function () {
        return api.listActivity(ctx.token, state).then(function (res) {
          box.innerHTML = "";
          if (!res.items.length) return T.empty(box, "No activity", "Nothing recorded for this filter.");
          box.appendChild(T.table([
            { label: "When", render: function (a) { return h("time", { datetime: a.at, title: T.relative(a.at) }, ui.formatDate(a.at)); } },
            { label: "Action", render: function (a) { return a.label; } },
            { label: "Details", render: function (a) { return a.target; } },
            { label: "Result", render: function (a) { return a.result === "success" ? h("span", { class: "t-result t-result--ok" }, "Done") : h("span", { class: "t-result t-result--denied" }, "Refused — " + a.result.replace(/^denied:\s*/, "")); } },
          ], res.items, { label: "Activity history" }));
          box.appendChild(T.pager(res, function (p) { state.page = p; load(); }));
        });
      });
    }
    load();
  });
})(window.ExamApp);
