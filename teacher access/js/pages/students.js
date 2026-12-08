/* ==========================================================================
   TEACHER ACCESS — Student Directory.
   Only students enrolled in the teacher's own classes, and only the fields
   the policy allows (student number, name, Gmail, section, program, year,
   enrollment status; phone only with the institutional contact permission).
   Never: passwords, hashes, tokens, recovery e-mails, biometric data or
   identity documents. Opening a profile is recorded in the activity log.
   Search, filters, sorting and paging run on the SERVER.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var R = ExamApp.teacherConfig.routes;

  T.page("students", function (ctx) {
    var state = { q: "", classId: T.param("class"), status: "", sort: "name", page: 1 };
    ctx.root.appendChild(T.pageHead("Student Directory", "Students enrolled in your classes. Personal security data is never shown here."));
    var search = T.field({ label: "Search", type: "search", placeholder: "Name, student number, Gmail or section" });
    var cls = T.field({ label: "Class", type: "select", options: [["", "All my classes"]] });
    var st = T.field({ label: "Enrollment", type: "select", options: [["", "Any status"], ["enrolled", "Enrolled"], ["dropped", "Dropped"], ["inactive", "Inactive"]] });
    var sort = T.field({ label: "Sort by", type: "select", options: [["name", "Last name"], ["studentNo", "Student number"], ["section", "Section"], ["average", "Average (highest first)"]] });
    ctx.root.appendChild(h("div", { class: "t-filters" }, [search.wrap, cls.wrap, st.wrap, sort.wrap]));
    var status = h("p", { class: "visually-hidden", role: "status", "aria-live": "polite" });
    var box = h("div");
    ctx.root.appendChild(status);
    ctx.root.appendChild(box);
    var req = 0, timer;

    api.listClasses(ctx.token).then(function (list) {
      list.forEach(function (c) { cls.input.appendChild(h("option", { value: c.id }, c.subjectCode + " · " + c.section)); });
      if (state.classId) cls.input.value = state.classId;
    });

    search.input.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(function () { state.q = search.input.value; state.page = 1; load(); }, 250); });
    [[cls, "classId"], [st, "status"], [sort, "sort"]].forEach(function (p) {
      p[0].input.addEventListener("change", function () { state[p[1]] = p[0].input.value; state.page = 1; if (p[1] === "classId") T.setParam("class", state.classId); load(); });
    });

    function load() {
      var mine = ++req;
      T.loadRegion(box, "Loading students", function () {
        return api.listStudents(ctx.token, state).then(function (res) {
          if (mine !== req) return;
          box.innerHTML = "";
          status.textContent = res.total + " student" + (res.total === 1 ? "" : "s") + " found.";
          if (!res.items.length) return T.empty(box, "No students found", state.q ? "Try a different search." : "No students match these filters.");
          var cols = [
            { label: "Student no.", render: function (s) { return h("button", { type: "button", class: "link-btn", onclick: function () { profile(s.studentNo); } }, s.studentNo); } },
            { label: "Name", render: function (s) { return s.fullName; } },
            { label: "Section", render: function (s) { return s.section; } },
            { label: "Program", render: function (s) { return s.program + " · Y" + s.yearLevel; } },
            { label: "Gmail", render: function (s) { return s.gmail; } },
            { label: "Classes", render: function (s) { var out = []; s.classes.forEach(function (c, i) { if (i) out.push(", "); out.push(h("a", { href: T.links.cls(c.classId) }, c.label)); }); return h("span", null, out); } },
            { label: "Exams taken", num: true, render: function (s) { return s.participation.taken + " / " + s.participation.total; } },
            { label: "Average", num: true, render: function (s) { return s.participation.average == null ? "—" : s.participation.average + "%"; } },
            { label: "Status", render: function (s) { return T.statusChip(s.enrollmentStatus); } },
          ];
          if ("phone" in res.items[0]) cols.splice(5, 0, { label: "Phone", render: function (s) { return s.phone; } });
          box.appendChild(T.table(cols, res.items, { label: "Students" }));
          box.appendChild(T.pager(res, function (p) { state.page = p; load(); }));
        });
      });
    }

    function profile(no) {
      api.getStudent(ctx.token, no).then(function (d) {
        var s = d.student;
        T.dialog({ title: s.fullName, eyebrow: s.studentNo + " · recorded in your activity history", wide: true,
          body: h("div", { class: "stack" }, [
            T.kv([["Student number", s.studentNo], ["Program", s.program], ["Year level", String(s.yearLevel)], ["Section", s.section],
              ["Gmail", s.gmail], s.phone ? ["Phone", s.phone] : null, ["Enrollment", T.statusChip(s.enrollmentStatus)]]),
            h("div", null, d.subjects.map(function (sub) {
              return h("section", { class: "t-subhist" }, [
                h("h3", { class: "t-subhist__title" }, [h("a", { href: T.links.cls(sub.classId) }, sub.classLabel), " — " + sub.subjectTitle + (sub.classArchived ? " (archived)" : "")]),
                h("p", { class: "text-muted" }, "Exams taken " + sub.summary.taken + " of " + sub.summary.total + " · average " + (sub.summary.average == null ? "—" : sub.summary.average + "%")),
                sub.exams.length ? T.table([
                  { label: "Examination", render: function (e) { return h("a", { href: e.state === "submitted" ? T.links.grades(e.examId) : T.links.examPreview(e.examId) }, e.title); } },
                  { label: "Date", render: function (e) { return T.dayTime(e.availableAt); } },
                  { label: "State", render: function (e) { return T.statusChip(e.state === "submitted" ? e.gradeStatus : e.state); } },
                  { label: "Score", num: true, render: function (e) { return e.score == null ? "—" : e.score + " / " + e.total + " (" + e.percentage + "%)"; } },
                ], sub.exams, { label: "Examination history", compact: true }) : h("p", { class: "text-muted" }, "No published examinations yet."),
              ]);
            })),
            h("a", { class: "btn btn--ghost btn--sm", href: R.appeals + "?new=enrollment" }, "Report an enrollment problem"),
          ]) });
      }, function (err) { T.showError(ctx.alert, err); });
    }

    load();
  });
})(window.ExamApp);
