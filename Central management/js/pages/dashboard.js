/* CENTRAL MANAGEMENT — Dashboard: masterlist totals, account activation,
   class masterlists that need attention, recent admin activity. */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, S = ExamApp.adminShell, R = ExamApp.adminConfig.routes;

  function stat(label, value, href, note) {
    var inner = [h("span", { class: "a-stat__value" }, String(value)), h("span", { class: "a-stat__label" }, label), note ? h("span", { class: "a-stat__note" }, note) : null];
    return href ? h("a", { class: "a-stat cut-frame", href: href }, inner) : h("div", { class: "a-stat cut-frame" }, inner);
  }

  S.page("dashboard", function (ctx) {
    ctx.root.appendChild(T.pageHead("Central Management", "Welcome, " + ctx.profile.fullName + ". The central masterlists are the registrar's copy of every student and teacher — anyone on them with an active status signs in without registering."));
    var box = h("div");
    ctx.root.appendChild(box);
    S.loadRegion(box, "Loading overview", function () {
      return ctx.call("getOverview").then(function (o) {
        box.innerHTML = "";
        var t = o.totals;
        box.appendChild(h("div", { class: "a-stats" }, [
          stat("Students on the masterlist", t.students, R.masterlist),
          stat("Enrolled", t.enrolled, R.masterlist + "?status=enrolled", t.inactive + " not enrolled"),
          stat("Accounts activated", t.activated, R.masterlist + "?account=activated", t.notActivated + " not signed in yet"),
          stat("Teachers on the masterlist", t.teachers, R.teachers, t.activeTeachers + " active · " + t.teachersSignedIn + " signed in"),
          stat("Class masterlists", t.classMasterlists, R.classMasterlists,
            t.classMasterlistsNeedingAttention ? t.classMasterlistsNeedingAttention + " need attention" : "All up to date"),
        ]));
        box.appendChild(T.section("Students by program", o.programs.length ? T.table([
          { label: "Program", render: function (p) { return h("a", { href: R.masterlist + "?program=" + encodeURIComponent(p.program) }, p.program); } },
          { label: "Students", num: true, render: function (p) { return String(p.count); } },
        ], o.programs, { label: "Students by program", compact: true }) : h("p", { class: "text-muted" }, "No students yet.")));
        box.appendChild(T.section("Recent admin activity", o.activity.length ? T.table([
          { label: "When", render: function (a) { return T.dayTime(a.at); } },
          { label: "Admin", render: function (a) { return a.actor; } },
          { label: "Action", render: function (a) { return a.label; } },
          { label: "Details", render: function (a) { return a.target; } },
        ], o.activity, { label: "Recent admin activity", compact: true, rowHeader: false }) : h("p", { class: "text-muted" }, "No activity yet."),
          { actions: [h("a", { class: "btn btn--ghost btn--sm", href: R.activity }, "View all")] }));
      });
    });
  });
})(window.ExamApp);
