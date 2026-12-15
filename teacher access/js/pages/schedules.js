/* ==========================================================================
   TEACHER ACCESS — Class Scheduling.
   List and week views. The SERVER validates times and detects conflicts
   (same class, same teacher, same classroom) inside its write lock, so two
   overlapping requests can never both succeed. A conflict is shown with the
   meetings it collides with; nothing is saved.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var ORDER = [1, 2, 3, 4, 5, 6, 0];

  function fmt12(hm) { var p = hm.split(":"), x = +p[0]; return (x % 12 || 12) + ":" + p[1] + (x < 12 ? " AM" : " PM"); }

  T.page("schedules", function (ctx) {
    var view = T.param("view") === "week" ? "week" : "list";
    var showCancelled = false;
    var classes = [];
    ctx.root.appendChild(T.pageHead("Schedules", "Meeting times for your active classes. Conflicts are checked by the server before anything is saved.",
      [T.btn("Add schedule", { primary: true, onClick: function () { editDialog(null); } })]));
    var bar = h("div", { class: "t-toolbar" }, [
      T.chips([["list", "List"], ["week", "Week"]], view, function (v) { view = v; T.setParam("view", v === "week" ? v : ""); draw(); }, "View"),
      (function () { var f = T.field({ label: "Show cancelled schedules", type: "checkbox" }); f.input.addEventListener("change", function () { showCancelled = f.input.checked; draw(); }); return f.wrap; })(),
    ]);
    ctx.root.appendChild(bar);
    var box = h("div");
    ctx.root.appendChild(box);
    var data = [];

    function reload() {
      return T.loadRegion(box, "Loading schedules", function () {
        return Promise.all([api.listSchedules(ctx.token), api.listClasses(ctx.token)]).then(function (r) {
          data = r[0];
          // Live classes: only provisioned, active ones can be scheduled.
          classes = r[1].filter(function (c) { return c.classStatus === undefined || (c.classId && c.classStatus === "active" && c.assignmentStatus === "active"); });
          draw();
        });
      });
    }

    function draw() {
      box.innerHTML = "";
      var rows = data.filter(function (s) { return showCancelled || s.status === "active"; });
      if (!rows.length) return T.empty(box, "No schedules", "Add meeting times for your classes, or upload your load out in the Upload Center.");
      if (view === "list") {
        box.appendChild(T.table([
          { label: "Class", render: function (s) { return h("a", { href: T.links.cls(s.classId) }, s.classLabel); } },
          { label: "Days", render: function (s) { return s.days.map(function (d) { return DAYS[d].slice(0, 3); }).join(", "); } },
          { label: "Time", render: function (s) { return fmt12(s.start) + "–" + fmt12(s.end); } },
          { label: "Mode", render: function (s) { return s.mode === "online" ? "Online" : "Classroom"; } },
          { label: "Location", render: function (s) { return s.location; } },
          { label: "Status", render: function (s) { return T.statusChip(s.status); } },
          { label: "Actions", render: function (s) {
            if (s.status !== "active") return "—";
            return h("div", { class: "t-row-actions" }, [
              T.btn("Edit", { onClick: function () { editDialog(s); }, aria: "Edit " + s.classLabel + " " + s.text }),
              T.btn("Cancel", { danger: true, onClick: function () { cancel(s); }, aria: "Cancel " + s.classLabel + " " + s.text }),
            ]);
          } },
        ], rows, { label: "Schedules" }));
      } else {
        var grid = h("div", { class: "t-week", role: "list", "aria-label": "Week view" });
        ORDER.forEach(function (d) {
          var items = rows.filter(function (s) { return s.days.indexOf(d) !== -1; }).sort(function (a, b) { return a.start.localeCompare(b.start); });
          grid.appendChild(h("div", { class: "t-week__day", role: "listitem" }, [
            h("h2", { class: "t-week__dow" }, DAYS[d]),
            items.length ? h("ul", { class: "t-week__list" }, items.map(function (s) {
              return h("li", { class: "t-week__item t-week__item--" + s.mode + (s.status !== "active" ? " is-cancelled" : "") }, [
                h("p", { class: "t-week__time" }, fmt12(s.start) + "–" + fmt12(s.end)),
                h("p", { class: "t-week__class" }, h("a", { href: T.links.cls(s.classId), class: "t-plain-link" }, s.classLabel)),
                h("p", { class: "t-week__loc" }, (s.mode === "online" ? "Online · " : "") + s.location + (s.status !== "active" ? " (cancelled)" : "")),
              ]);
            })) : h("p", { class: "t-week__empty text-muted" }, "No meetings"),
          ]));
        });
        box.appendChild(grid);
      }
    }

    function cancel(s) {
      T.confirm({ title: "Cancel this schedule?", message: s.classLabel + " · " + s.text + ". The record is kept as cancelled; you can add a new schedule later.", confirmLabel: "Cancel schedule" })
        .then(function (yes) {
          if (!yes) return;
          api.cancelSchedule(ctx.token, s.id, { baseVersion: s.version }).then(function () { T.announce("Schedule cancelled."); reload(); },
            function (err) { T.showError(ctx.alert, err); reload(); });
        });
    }

    function editDialog(s) {
      if (!classes.length) { T.showError(ctx.alert, { message: "You have no active class to schedule." }, { title: "No classes" }); return; }
      var cls = T.field({ label: "Class", type: "select", options: classes.map(function (c) { return [c.id, c.subjectCode + " · " + c.section]; }), value: s ? s.classId : T.param("class") || classes[0].id });
      var dayBox = h("fieldset", { class: "t-days" }, [h("legend", { class: "field__label" }, "Meeting days")]);
      var dayInputs = ORDER.map(function (d) {
        var i = h("input", { type: "checkbox", value: String(d) });
        i.checked = !!(s && s.days.indexOf(d) !== -1);
        dayBox.appendChild(h("label", { class: "check t-day" }, [i, h("span", null, DAYS[d].slice(0, 3))]));
        return i;
      });
      var start = T.field({ label: "Start", type: "time", value: s ? s.start : "08:00", cls: "t-field--half" });
      var end = T.field({ label: "End", type: "time", value: s ? s.end : "09:30", cls: "t-field--half" });
      var mode = T.field({ label: "Mode", type: "select", options: [["room", "Classroom"], ["online", "Online"]], value: s ? s.mode : "room" });
      var loc = T.field({ label: "Classroom or online room", value: s ? s.location : "", maxlength: 120, placeholder: "e.g. Room 402, Engineering Building" });
      var notes = T.field({ label: "Instructions (optional)", type: "textarea", rows: 2, value: s ? s.instructions : "", maxlength: 500 });
      var conflicts = h("div", { class: "t-conflicts", hidden: true });
      var key = api.idempotencyKey("sch");
      T.dialog({ title: s ? "Edit schedule" : "Add schedule", eyebrow: "Class Scheduling", wide: true,
        body: h("div", { class: "stack" }, [cls.wrap, dayBox, h("div", { class: "t-row" }, [start.wrap, end.wrap]), mode.wrap, loc.wrap, notes.wrap, conflicts]),
        actions: [{ label: "Close" }, { label: s ? "Save changes" : "Save schedule", primary: true, onClick: function (d) {
          conflicts.hidden = true;
          [start.input, end.input, loc.input].forEach(function (i) { ui.setFieldError(i, ""); });
          var days = dayInputs.filter(function (i) { return i.checked; }).map(function (i) { return +i.value; });
          var input = { id: s ? s.id : undefined, classId: cls.input.value, days: days, start: start.input.value, end: end.input.value,
            mode: mode.input.value, location: loc.input.value, instructions: notes.input.value, baseVersion: s ? s.version : undefined, idempotencyKey: key };
          return api.saveSchedule(ctx.token, input).then(function () { T.announce("Schedule saved."); reload(); }, function (err) {
            key = api.idempotencyKey("sch");      // a refused request may be corrected and sent again
            if (err.code === "SCHEDULE_CONFLICT") {
              conflicts.innerHTML = "";
              conflicts.appendChild(h("p", { class: "field__label" }, "Conflicts with:"));
              conflicts.appendChild(h("ul", { class: "cr-list" }, err.details.conflicts.map(function (c) {
                return h("li", null, c.reason + " — " + c.classLabel + " · " + c.text + " · " + c.location);
              })));
              conflicts.hidden = false;
            }
            if (err.details && err.details.issues) err.details.issues.forEach(function (i) {
              var inp = { start: start.input, end: end.input, location: loc.input }[i.field];
              if (inp) ui.setFieldError(inp, i.message);
            });
            if (err.code === "VERSION_CONFLICT") reload();
            throw err;
          });
        } }] });
    }

    reload().then(function () { if (T.param("new") === "1") editDialog(null); });
  });
})(window.ExamApp);
