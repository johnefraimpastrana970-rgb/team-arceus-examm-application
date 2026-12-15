/* CENTRAL MANAGEMENT — live masterlist snapshot and recent admin activity. */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, S = ExamApp.adminShell, R = ExamApp.adminConfig.routes;

  function stat(label, value, href, note) {
    var inner = [
      h("span", { class: "a-stat__value" }, String(value)),
      h("span", { class: "a-stat__label" }, label),
      note ? h("span", { class: "a-stat__note" }, note) : null,
    ];
    return href ? h("a", { class: "a-stat cut-frame", href: href }, inner) : h("div", { class: "a-stat cut-frame" }, inner);
  }

  function filterPrograms(programs, selected) {
    return selected ? programs.filter(function (item) { return item.program === selected; }) : programs.slice();
  }

  function filterActivity(items, from, to) {
    var start = from ? new Date(from + "T00:00:00").getTime() : -Infinity;
    var end = to ? new Date(to + "T23:59:59.999").getTime() : Infinity;
    if ((from && !Number.isFinite(start)) || (to && !Number.isFinite(end)) || start > end) return [];
    return items.filter(function (item) {
      var at = Date.parse(item.at);
      return Number.isFinite(at) && at >= start && at <= end;
    });
  }

  ExamApp.adminDashboardFilters = Object.freeze({
    programs: filterPrograms,
    activity: filterActivity,
  });

  S.page("dashboard", function (ctx) {
    var overview = null;
    var box = h("div");
    var loadedAt = h("p", { class: "a-dashboard-status", role: "status" }, "No live snapshot loaded yet.");
    var filterError = h("p", { class: "a-dashboard-filter-error", role: "alert", hidden: true });
    var programSelect = h("select", { class: "input input--select", "aria-label": "Filter student breakdown by program" });
    programSelect.appendChild(h("option", { value: "" }, "All programs"));
    var fromDate = h("input", { class: "input", type: "date", "aria-label": "Activity start date" });
    var toDate = h("input", { class: "input", type: "date", "aria-label": "Activity end date" });
    var refreshButton;

    ctx.root.appendChild(T.pageHead("Command Center",
      "Live masterlist totals and Central Management audit activity. Assessment and system-health metrics are shown only when a live source is available."));

    function renderPrograms(o) {
      var programs = filterPrograms(o.programs, programSelect.value);
      if (!programs.length) return h("p", { class: "text-muted" }, "No students found for this program.");
      var max = programs.reduce(function (value, item) { return Math.max(value, Number(item.count) || 0); }, 0) || 1;
      return T.table([
        { label: "Program", render: function (item) { return h("a", { href: R.masterlist + "?program=" + encodeURIComponent(item.program) }, item.program); } },
        { label: "Students", num: true, render: function (item) { return String(item.count); } },
        { label: "Relative count", render: function (item) {
          return h("progress", { class: "a-program-progress", max: max, value: Number(item.count) || 0,
            "aria-label": item.program + ": " + item.count + " students" });
        } },
      ], programs, { label: "Students by program", compact: true });
    }

    function renderActivity(o) {
      var invalidRange = !!(fromDate.value && toDate.value && fromDate.value > toDate.value);
      filterError.hidden = !invalidRange;
      filterError.textContent = invalidRange ? "The start date must be on or before the end date." : "";
      if (invalidRange) return h("p", { class: "text-muted" }, "Adjust the date range to view activity.");

      var activity = filterActivity(o.activity, fromDate.value, toDate.value);
      if (!activity.length) return h("p", { class: "text-muted" }, "No recent admin activity matches these dates.");
      return T.table([
        { label: "When", render: function (item) { return T.dayTime(item.at); } },
        { label: "Admin", render: function (item) { return item.actor; } },
        { label: "Action", render: function (item) { return item.label; } },
        { label: "Details", render: function (item) { return item.target; } },
      ], activity, { label: "Recent Central Management activity", compact: true, rowHeader: false });
    }

    function render(o) {
      box.innerHTML = "";
      var totals = o.totals;
      box.appendChild(h("div", { class: "a-stats" }, [
        stat("Students on the masterlist", totals.students, R.masterlist),
        stat("Enrolled", totals.enrolled, R.masterlist + "?status=enrolled", totals.inactive + " not enrolled"),
        stat("Accounts activated", totals.activated, R.masterlist + "?account=activated", totals.notActivated + " not signed in yet"),
        stat("Teachers on the masterlist", totals.teachers, R.teachers, totals.activeTeachers + " active · " + totals.teachersSignedIn + " signed in"),
        stat("Class masterlists", totals.classMasterlists, R.classMasterlists,
          totals.classMasterlistsNeedingAttention ? totals.classMasterlistsNeedingAttention + " need attention" : "All up to date"),
      ]));
      box.appendChild(T.section("Students by program", renderPrograms(o)));
      box.appendChild(T.section("Recent Central Management activity", h("div", null, [
        h("p", { class: "a-dashboard-note" }, "This preview contains up to the six newest admin audit events. Date filters apply to this preview; use the full audit log for complete history."),
        renderActivity(o),
      ]), { actions: [h("a", { class: "btn btn--ghost btn--sm", href: R.activity }, "View full audit log")] }));
      box.appendChild(T.section("Metrics not connected", h("p", { class: "a-dashboard-note" },
        "The current overview API does not provide pending or suspended account totals, administrative-account totals, academic-year, semester, department, subject, year-level or section filters, active sessions, examination or grading totals, system health, background-job status, or incident data. These require approved data sources; no placeholder figures are presented.")));
    }

    function updatePrograms(o) {
      var selected = programSelect.value;
      programSelect.innerHTML = "";
      programSelect.appendChild(h("option", { value: "" }, "All programs"));
      o.programs.forEach(function (item) {
        programSelect.appendChild(h("option", { value: item.program }, item.program));
      });
      programSelect.value = selected;
    }

    function refresh() {
      refreshButton.disabled = true;
      return S.loadRegion(box, "Loading live overview", function () {
        return ctx.call("getOverview").then(function (result) {
          overview = result;
          updatePrograms(result);
          loadedAt.textContent = "Live Supabase snapshot · refreshed " + new Date().toLocaleString() + " · refresh on demand; no polling.";
          render(result);
        });
      }).then(function () {
        refreshButton.disabled = false;
      });
    }

    programSelect.addEventListener("change", function () { if (overview) render(overview); });
    fromDate.addEventListener("change", function () { if (overview) render(overview); });
    toDate.addEventListener("change", function () { if (overview) render(overview); });
    refreshButton = T.btn("Refresh snapshot", { onClick: refresh });
    var filters = h("div", { class: "a-toolbar a-dashboard-filters", "aria-label": "Dashboard filters" }, [
      h("label", { class: "a-dashboard-filter" }, [h("span", { class: "field__label" }, "Program breakdown"), programSelect]),
      h("label", { class: "a-dashboard-filter" }, [h("span", { class: "field__label" }, "Activity from"), fromDate]),
      h("label", { class: "a-dashboard-filter" }, [h("span", { class: "field__label" }, "Activity to"), toDate]),
      T.btn("Clear filters", { onClick: function () {
        programSelect.value = "";
        fromDate.value = "";
        toDate.value = "";
        if (overview) render(overview);
      } }),
      refreshButton,
    ]);

    ctx.root.appendChild(filters);
    ctx.root.appendChild(loadedAt);
    ctx.root.appendChild(filterError);
    ctx.root.appendChild(box);
    refresh();
  });
})(window.ExamApp);
