/* CENTRAL MANAGEMENT — Class Masterlists (read-only oversight).
   Every class masterlist a teacher uploaded, with students who are no longer
   enrolled flagged. Teachers manage their own lists in the Teacher Portal. */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui, S = ExamApp.adminShell, R = ExamApp.adminConfig.routes;
  var STATUSES = ExamApp.adminCsv.STATUSES;

  S.page("classMasterlists", function (ctx) {
    ctx.root.appendChild(T.pageHead("Class Masterlists",
      "Masterlists teachers uploaded for their classes. Every row was checked against the central masterlist when it was uploaded; only students on a class's list can join it or use its exam codes. Students who have since left enrollment are flagged — they are blocked automatically."));
    var box = h("div");
    ctx.root.appendChild(box);

    S.loadRegion(box, "Loading class masterlists", function () {
      return ctx.call("listClassMasterlists").then(function (list) {
        box.innerHTML = "";
        if (!list.length) { T.empty(box, "No class masterlists yet", "Teachers upload them from Classes → Class masterlist in the Teacher Portal. Classes without one are open to any student with the class code."); return; }
        box.appendChild(T.table([
          { label: "Class", render: function (r) { return h("button", { type: "button", class: "link-btn", onclick: function () { open(r); } }, r.classLabel); } },
          { label: "Teacher", render: function (r) {
            return h("span", null, [h("a", { href: R.teachers + "?id=" + encodeURIComponent(r.teacherId) }, r.teacherName || r.teacherId),
              r.teacherStatus && r.teacherStatus !== "active" ? h("span", { class: "t-status t-status--inactive a-chip-gap" }, "Cannot sign in") : null]);
          } },
          { label: "Students", num: true, render: function (r) { return String(r.count); } },
          { label: "Needs attention", render: function (r) { return r.notEnrolledNow ? h("span", { class: "t-status t-status--returned" }, r.notEnrolledNow + " not enrolled") : h("span", { class: "t-status t-status--active" }, "OK"); } },
          { label: "File", render: function (r) { return r.fileName; } },
          { label: "Uploaded", render: function (r) { return T.dayTime(r.uploadedAt); } },
        ], list, { label: "Class masterlists", compact: true }));
      });
    });

    function open(r) {
      var body = h("div");
      T.dialog({ title: r.classLabel, eyebrow: "Class masterlist", wide: true, body: body });
      S.loadRegion(body, "Loading", function () {
        return ctx.call("getClassMasterlist", r.classId).then(function (res) {
          body.innerHTML = "";
          body.appendChild(T.kv([["Teacher", (res.masterlist.teacherName ? res.masterlist.teacherName + " · " : "") + res.masterlist.teacherId], ["File", res.masterlist.fileName], ["Uploaded", ui.formatDate(res.masterlist.uploadedAt)], ["Students", String(res.masterlist.count)]]));
          body.appendChild(T.table([
            { label: "Student ID", render: function (s) { return h("a", { href: R.masterlist + "?id=" + encodeURIComponent(s.studentId) }, s.studentId); } },
            { label: "Name", render: function (s) { return s.fullName; } },
            { label: "Section", render: function (s) { return s.section; } },
            { label: "Status", render: function (s) {
              return s.status === "enrolled" ? h("span", { class: "t-status t-status--active" }, "Enrolled")
                : h("span", { class: "t-status t-status--returned" }, (STATUSES[s.status] || "Not on masterlist") + " — blocked");
            } },
          ], res.students, { label: "Students on this class masterlist", compact: true }));
        });
      });
    }
  });
})(window.ExamApp);
