/* ==========================================================================
   CENTRAL MANAGEMENT — global search (header search button, "/" or Ctrl+K).

   Sources, each searched independently so one failure never hides the rest:
     Pages     the Central Management modules that exist
     Students  LIVE — admin_list_students (Supabase, Super Admin only)
     Teachers  LIVE — admin_list_teachers (Supabase, Super Admin only)
     Demo      ExamApp.adminOpsApi.searchDemo — always labelled DEMO DATA
   Opening a student/teacher goes through the existing (audited) detail view.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, U = ExamApp.adminUI, ui = ExamApp.ui;
  var R = ExamApp.adminConfig.routes;
  var MIN_CHARS = 2, DEBOUNCE_MS = 250, LIMIT = 5;

  function enc(v) { return encodeURIComponent(v); }

  function group(label, opts) {
    opts = opts || {};
    var list = h("ul", { class: "a-search__list" });
    var status = h("p", { class: "a-search__status text-muted" }, "Searching…");
    var head = h("h3", { class: "a-search__group-title" }, [label, opts.live ? h("span", { class: "a-search__tag" }, "Live") : null, opts.demo ? U.demoBadge() : null]);
    var box = h("section", { class: "a-search__group" }, [head, status, list]);
    return {
      el: box,
      show: function (items) {
        list.innerHTML = "";
        status.hidden = items.length > 0;
        status.textContent = "No matches.";
        items.forEach(function (it) {
          list.appendChild(h("li", null, h("a", { class: "a-search__item", href: it.href }, [
            h("span", { class: "a-search__title" }, it.title),
            it.meta ? h("span", { class: "a-search__meta" }, it.meta) : null,
          ])));
        });
      },
      fail: function (err) { list.innerHTML = ""; status.hidden = false; status.textContent = "Could not search: " + ui.errorMessage(err); },
    };
  }

  /* pages: [{ label, href }] — built modules only. call: shell caller (adds the token). */
  function open(pages, call, token) {
    var input = h("input", { class: "input a-search__input", type: "search", placeholder: "Search pages, Student IDs, names, Employee IDs, Gmail…",
      "aria-label": "Search Central Management", autocomplete: "off", spellcheck: "false", maxlength: "80" });
    var results = h("div", { class: "a-search__results", "aria-live": "polite" },
      h("p", { class: "text-muted" }, "Type at least " + MIN_CHARS + " characters."));
    var closeBtn = h("button", { type: "button", class: "a-drawer__close", "aria-label": "Close search" }, "×");
    var dlg = h("dialog", { class: "a-search", "aria-label": "Search" }, [
      h("div", { class: "a-search__bar" }, [input, closeBtn]),
      results,
    ]);
    var opener = document.activeElement, timer = null, seq = 0;

    function run(q) {
      var my = ++seq;
      results.innerHTML = "";
      if (q.length < MIN_CHARS) { results.appendChild(h("p", { class: "text-muted" }, "Type at least " + MIN_CHARS + " characters.")); return; }
      var lq = q.toLowerCase();

      var gPages = group("Pages");
      gPages.show(pages.filter(function (p) { return p.label.toLowerCase().indexOf(lq) !== -1; })
        .map(function (p) { return { title: p.label, meta: p.group, href: p.href }; }));
      var gStudents = group("Students", { live: true });
      var gTeachers = group("Teachers", { live: true });
      [gPages, gStudents, gTeachers].forEach(function (g) { results.appendChild(g.el); });

      call("listMasterlist", { q: q, page: 1, pageSize: LIMIT }).then(function (res) {
        if (my !== seq) return;
        gStudents.show(res.items.slice(0, LIMIT).map(function (s) {
          return { title: s.fullName, meta: s.studentId + " · " + s.section + " · " + s.statusLabel, href: R.masterlist + "?id=" + enc(s.studentId) };
        }).concat(res.total > LIMIT ? [{ title: "See all " + res.total + " matching students", href: R.masterlist + "?q=" + enc(q) }] : []));
      }, function (err) { if (my === seq) gStudents.fail(err); });

      call("listTeachers", { q: q, page: 1, pageSize: LIMIT }).then(function (res) {
        if (my !== seq) return;
        gTeachers.show(res.items.slice(0, LIMIT).map(function (t) {
          return { title: t.fullName, meta: t.employeeId + " · " + t.department + " · " + t.statusLabel, href: R.teachers + "?id=" + enc(t.employeeId) };
        }).concat(res.total > LIMIT ? [{ title: "See all " + res.total + " matching teachers", href: R.teachers + "?q=" + enc(q) }] : []));
      }, function (err) { if (my === seq) gTeachers.fail(err); });

      var ops = ExamApp.adminOpsApi;
      if (ops) ops.searchDemo(token, q).then(function (res) {
        if (my !== seq) return;
        res.groups.forEach(function (gr) {
          var g = group(gr.label, { demo: true });
          g.show(gr.items);
          results.appendChild(g.el);
        });
      }, function () { /* demo search is optional */ });
    }

    input.addEventListener("input", function () {
      clearTimeout(timer);
      var q = input.value.trim();
      timer = setTimeout(function () { run(q); }, DEBOUNCE_MS);
    });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); var first = results.querySelector(".a-search__item"); if (first) first.click(); }
    });
    closeBtn.addEventListener("click", function () { dlg.close(); });
    dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener("close", function () { seq++; clearTimeout(timer); dlg.remove(); if (opener && opener.focus) opener.focus(); });
    document.body.appendChild(dlg);
    dlg.showModal();
    input.focus();
  }

  ExamApp.adminSearch = Object.freeze({ open: open });
})(window.ExamApp);
