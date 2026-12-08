/* CENTRAL MANAGEMENT — Admin Activity (append-only audit log, read-only). */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, S = ExamApp.adminShell;

  S.page("activity", function (ctx) {
    ctx.root.appendChild(T.pageHead("Audit & Activity Log",
      "Every sign-in, record view, change, import and export in Central Management. Entries cannot be edited or deleted."));
    var box = h("div");
    ctx.root.appendChild(box);
    function load(page) {
      S.loadRegion(box, "Loading activity", function () {
        return ctx.call("listActivity", { page: page }).then(function (res) {
          box.innerHTML = "";
          if (!res.items.length) { T.empty(box, "No activity yet", "Actions will appear here."); return; }
          box.appendChild(T.table([
            { label: "When", render: function (a) { return T.dayTime(a.at); } },
            { label: "Admin", render: function (a) { return a.actor; } },
            { label: "Action", render: function (a) { return a.label; } },
            { label: "Details", render: function (a) { return a.target; } },
            { label: "Result", render: function (a) { return a.result === "success" ? h("span", { class: "t-status t-status--active" }, "Success") : h("span", { class: "t-status t-status--returned" }, a.result); } },
          ], res.items, { label: "Admin activity", compact: true, rowHeader: false }));
          box.appendChild(T.pager(res, load));
        });
      });
    }
    load(1);
  });
})(window.ExamApp);
