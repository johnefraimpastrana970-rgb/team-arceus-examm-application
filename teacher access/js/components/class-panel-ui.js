/* ==========================================================================
   TEACHER ACCESS — class panel (live): classes.html?id=<classId>

   One class at a glance, the way its students see it:
     banner (colour, symbol, title, tagline) · about · stream (this class's
     announcements) · classwork (this class's examinations) · students.
   "Customize class" edits the design students see on their class page
   (teacher_save_class_profile). The database checks ownership, values and
   versions; this file only shows and sends.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var R = ExamApp.teacherConfig.routes;
  var SEM = { first: "1st semester", second: "2nd semester", summer: "Summer" };
  var THEME_LABEL = { orange: "Orange", gold: "Gold", blue: "Blue", green: "Green", teal: "Teal", purple: "Purple", red: "Red", slate: "Slate" };

  function live() { return ExamApp.portalAcademicApi && ExamApp.portalAcademicApi.teacher; }

  function banner(p, title, sub) {
    var glyph = h("span", { class: "cr-banner__glyph", "aria-hidden": "true" });
    glyph.textContent = p.glyph || "Σ";
    var text = h("div", { class: "cr-hero__text" }, [
      h("h2", { class: "cr-hero__title" }, title),
      h("p", { class: "cr-hero__sub" }, sub),
      p.tagline ? h("p", { class: "cr-hero__tagline" }, p.tagline) : null,
    ]);
    return h("div", { class: "cr-banner cr-banner--lg cr-banner--" + (p.theme || "orange") }, [glyph, h("span", { class: "cr-banner__grid", "aria-hidden": "true" }), text]);
  }

  function render(ctx, classId) {
    var A = live();
    var box = h("div", { class: "stack t-class-panel" });
    ctx.root.appendChild(box);
    if (!A || typeof A.getClassPanel !== "function") {
      T.empty(box, "Class panel unavailable", "Sign in to the live portal to open a class.");
      return;
    }

    function reload() {
      T.loadRegion(box, "Opening class", function () {
        return A.getClassPanel(classId).then(function (c) { draw(c); });
      });
    }

    function draw(c) {
      box.innerHTML = "";
      var title = c.subjectName + " · " + c.section;
      var term = [c.program, "Year " + c.yearLevel, c.academicYear, SEM[c.semester] || c.semester].filter(Boolean).join(" · ");
      document.title = title + " · Classes · Teacher Portal";
      var cls = { classId: c.classId, subjectCode: c.subjectCode, subjectTitle: c.subjectName, section: c.section,
        program: c.program, yearLevel: c.yearLevel, academicYear: c.academicYear, semester: c.semester };

      box.appendChild(T.pageHead(title, term, [
        h("a", { class: "btn btn--ghost btn--sm", href: R.classes }, "All classes"),
        c.editable ? T.btn("Customize class", { primary: true, onClick: function () { designDialog(c, reload); } }) : null,
        ExamApp.teacherTransfer ? T.btn("Students", { onClick: function () { ExamApp.teacherTransfer.classStudents(ctx, cls); } }) : null,
      ]));
      if (!c.editable) box.appendChild(h("p", { class: "t-note text-muted" }, "This class is closed. Its records are kept; it can't be changed."));

      box.appendChild(h("div", { class: "cr-hero" }, banner(c.profile, title, c.subjectCode + " · " + c.section)));
      box.appendChild(T.kv([
        ["Students", String(c.counts.students)],
        ["Examinations", c.counts.published + " posted of " + c.counts.exams],
        ["Term", term],
      ]));

      var about = c.profile.description
        ? h("p", { class: "t-class-panel__about" }, c.profile.description)
        : h("p", { class: "text-muted" }, c.editable ? "No description yet. Use “Customize class” to tell students what this class is about." : "No description.");
      box.appendChild(T.section("About this class", about));

      var stream = h("div");
      box.appendChild(T.section("Stream", stream, { actions: c.editable ? [h("a", { class: "btn btn--ghost btn--sm", href: R.announcements + "?new=1&class=" + encodeURIComponent(c.classId) }, "Post announcement")] : null }));
      T.loadRegion(stream, "Loading announcements", function () {
        return ExamApp.teacherApi.listAnnouncements(ctx.token).then(function (all) {
          var mine = (all || []).filter(function (a) { return a.classId === c.classId && a.status !== "archived"; }).slice(0, 8);
          stream.innerHTML = "";
          if (!mine.length) return T.empty(stream, "No announcements yet", "Announcements you post to this class appear here and on your students' class page.");
          stream.appendChild(h("ul", { class: "t-class-panel__list" }, mine.map(function (a) {
            return h("li", { class: "t-class-panel__item" }, [
              h("div", { class: "t-class-panel__line" }, [h("strong", null, a.title), " ", T.statusChip(a.status), a.pinned ? h("span", { class: "badge" }, "Pinned") : null]),
              h("p", { class: "text-muted t-cell-note" }, [a.publishAt ? T.dayTime(a.publishAt) : T.dayTime(a.createdAt),
                a.status === "published" ? " · Read by " + a.reads + " of " + a.recipients : "",
                a.attachments && a.attachments.length ? " · " + a.attachments.length + (a.attachments.length === 1 ? " file" : " files") : ""].join("")),
            ]);
          })));
          stream.appendChild(h("p", null, h("a", { href: R.announcements }, "All announcements")));
        });
      });

      var work = h("div");
      box.appendChild(T.section("Classwork", work, { actions: c.editable ? [
        h("a", { class: "btn btn--ghost btn--sm", href: R.examEditor + "?class=" + encodeURIComponent(c.classId) + "&type=Quiz" }, "New quiz"),
        h("a", { class: "btn btn--ghost btn--sm", href: R.examEditor + "?class=" + encodeURIComponent(c.classId) + "&type=" + encodeURIComponent("Prelim Examination") }, "New examination"),
        ExamApp.teacherTransfer ? T.btn("Import examination", { onClick: function () {
          ExamApp.teacherTransfer.importExam(ctx, { classId: c.classId, onDone: function (exam) { window.location.href = R.examEditor + "?id=" + encodeURIComponent(exam.id); } });
        } }) : null] : null }));
      T.loadRegion(work, "Loading examinations", function () {
        return ExamApp.teacherApi.listExams(ctx.token, {}).then(function (all) {
          var mine = (all || []).filter(function (e) { return e.classId === c.classId && e.status !== "archived"; });
          work.innerHTML = "";
          if (!mine.length) return T.empty(work, "No examinations yet", "Create or import an examination for this class.");
          work.appendChild(T.table([
            { label: "Title", render: function (e) { return h("a", { href: T.links.exam(e) }, e.title); } },
            { label: "Type", render: function (e) { return e.type; } },
            { label: "Opens", render: function (e) { return e.availableAt ? T.dayTime(e.availableAt) : "Not set"; } },
            { label: "Status", render: function (e) { return T.statusChip(e.status); } },
            { label: "Grades", render: function (e) { return e.status === "published" ? h("a", { href: T.links.grades(e.id) }, "Grades & warnings") : "—"; } },
          ], mine, { label: "Examinations of this class" }));
        });
      });

      box.appendChild(T.section("What students see", h("p", { class: "text-muted" },
        "Students of this class see the banner colour, symbol, tagline and description on their class page and class card. Only students enrolled in this class can open it.")));
    }

    reload();
  }

  /* ---- Customize class ------------------------------------------------------ */

  function designDialog(c, done) {
    var A = live();
    var p = c.profile;
    var themes = A.CLASS_THEMES || ["orange"], glyphs = A.CLASS_GLYPHS || ["Σ"];
    var state = { theme: p.theme, glyph: p.glyph };
    var preview = h("div", { class: "cr-hero t-design__preview" });
    var tagline = T.field({ label: "Tagline (optional)", maxlength: 120, value: p.tagline, hint: "One short line under the class name, e.g. “Beams, trusses and frames”." });
    var desc = T.field({ label: "Description (optional)", type: "textarea", rows: 5, maxlength: 2000, value: p.description,
      hint: "What students should know about this class: goals, rules, how examinations work. Up to 2,000 characters." });

    function swatches(name, values, labelOf, cls) {
      var group = h("div", { class: "t-design__group " + cls, role: "radiogroup", "aria-label": name });
      values.forEach(function (v) {
        var id = "dz-" + cls + "-" + values.indexOf(v);
        var input = h("input", { type: "radio", name: cls, id: id, value: v });
        input.checked = state[cls === "t-design__themes" ? "theme" : "glyph"] === v;
        input.addEventListener("change", function () {
          state[cls === "t-design__themes" ? "theme" : "glyph"] = v;
          drawPreview();
        });
        var lab = h("label", { for: id, class: "t-design__opt", title: labelOf(v) }, cls === "t-design__themes"
          ? [h("span", { class: "t-design__swatch cr-banner--" + v, "aria-hidden": "true" }), h("span", { class: "visually-hidden" }, labelOf(v))]
          : [h("span", { "aria-hidden": "true" }, v), h("span", { class: "visually-hidden" }, "Symbol " + v)]);
        group.appendChild(h("span", { class: "t-design__item" }, [input, lab]));
      });
      return group;
    }

    function drawPreview() {
      preview.innerHTML = "";
      preview.appendChild(banner({ theme: state.theme, glyph: state.glyph, tagline: tagline.input.value.trim() },
        c.subjectName + " · " + c.section, c.subjectCode + " · " + c.section));
    }
    tagline.input.addEventListener("input", drawPreview);
    drawPreview();

    T.dialog({
      title: "Customize class", eyebrow: c.subjectCode + " · " + c.section, wide: true,
      lead: "Choose how this class looks to its students. Changes show on their class page right away.",
      body: h("div", { class: "stack" }, [
        h("p", { class: "field__label" }, "Preview"), preview,
        h("fieldset", { class: "t-design__set" }, [h("legend", { class: "field__label" }, "Banner colour"), swatches("Banner colour", themes, function (v) { return THEME_LABEL[v] || v; }, "t-design__themes")]),
        h("fieldset", { class: "t-design__set" }, [h("legend", { class: "field__label" }, "Banner symbol"), swatches("Banner symbol", glyphs, function (v) { return v; }, "t-design__glyphs")]),
        tagline.wrap, desc.wrap,
      ]),
      actions: [{ label: "Cancel" }, { label: "Save design", primary: true, busyLabel: "Saving…", onClick: function () {
        var tl = tagline.input.value.replace(/[\r\n]+/g, " ").trim().normalize("NFC");
        var ds = desc.input.value.replace(/\r\n/g, "\n").trim().normalize("NFC");
        ui.setFieldError(tagline.input, tl.length > 120 ? "At most 120 characters." : "");
        ui.setFieldError(desc.input, ds.length > 2000 ? "At most 2,000 characters." : "");
        if (tl.length > 120 || ds.length > 2000) return Promise.reject(new ExamApp.ApiError("VALIDATION", "Check the highlighted fields."));
        return A.saveClassProfile(c.classId, { theme: state.theme, glyph: state.glyph, tagline: tl, description: ds, baseVersion: p.version })
          .then(function () { T.announce("Class design saved. Students see it now."); done(); });
      } }],
    });
  }

  ExamApp.teacherClassPanel = Object.freeze({ render: render, designDialog: designDialog });
})(window.ExamApp);
