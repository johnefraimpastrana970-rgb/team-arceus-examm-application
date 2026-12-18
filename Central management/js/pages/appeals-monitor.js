/* ==========================================================================
   CENTRAL MANAGEMENT — Appeal Management: related problems and reports.
     ?view=related           suggestions, incidents and sections
     ?related=<key>          one suggestion: check the appeals, then link them
     ?incident=<reference>   one incident and its appeals
     ?view=reports           figures and charts, without names
   A suggestion is calculated from the appeals. It never links, changes or
   closes anything, and it says nothing about the cause: a Super Admin decides.
   Loaded before appeals.js, which creates it with its own helpers (o).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, S = ExamApp.adminShell, ui = ExamApp.ui, api = ExamApp.adminApi;
  var ISTATE = { investigating: "Being investigated", "cause-found": "Cause found", resolved: "Resolved" };
  var ICHIP = { investigating: "under-investigation", "cause-found": "approved", resolved: "resolved" };
  var SCOPE = { "class": "Same class", section: "Same section", subject: "Same subject", school: "Same problem" };
  var EVENT = { created: "Incident created", edited: "Text edited", linked: "Appeals added", unlinked: "Appeals removed", message: "Message sent to all" };
  var MESSAGES = [
    { key: "message", label: "Send a message", field: "Your message", button: "Send to all" },
    { key: "under-investigation", label: "Say that it is being investigated", field: "Your message", button: "Send to all" },
    { key: "take-over", label: "Take over from the teachers", field: "Why are you taking over?", button: "Take over all", min: 20, confirm: "From then on only a Super Admin can decide and close these appeals." },
    { key: "resolved", label: "Resolve and close", field: "How was it resolved?", button: "Resolve all", min: 20, confirm: "The appeals close. Check first that this answer is right for every one of them." },
  ];
  var PERIODS = [["30", "Last 30 days"], ["90", "Last 90 days"], ["365", "Last 12 months"], ["all", "Everything"], ["custom", "Choose dates"]];
  var DIMS = [["category", "Problem", "category"], ["program", "Program", "program"], ["yearLevel", "Year level", "yearLevel"], ["section", "Section", "section"],
              ["subject", "Subject", "subject"], ["term", "Term", "term"], ["kind", "Kind of appeal", "kind"]];

  function n(v, one, many) { return v + " " + (v === 1 ? one : many || one + "s"); }
  function some(list) { return list.length > 3 ? list.slice(0, 3).join(", ") + " and " + (list.length - 3) + " more" : list.join(", "); }
  function day(d) { return new Date(d.getTime() + 288e5).toISOString().slice(0, 10); }      // the date in the Philippines
  function shortDate(v, unit) {
    return new Intl.DateTimeFormat(undefined, unit === "month" ? { month: "short", year: "numeric", timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(v + "T00:00:00Z"));
  }
  function between(a, b) { var x = shortDate(day(new Date(a))), y = shortDate(day(new Date(b))); return x === y ? x : x + " to " + y; }
  // How much of a section reported it. "Whole" and "most" only when the class size is known.
  function reach(r) {
    if (r.people === 1) return "One student";
    if (r.students && r.people >= r.students) return "Whole section";
    return r.students && r.people * 2 >= r.students ? "Most of the section" : "Several students";
  }

  ExamApp.appealMonitor = function (o) {
    var ctx = o.ctx, view = o.view, PAGE = o.page, asked = 0;
    function failed(err) { T.showError(ctx.alert, err); }
    function url(q) { return PAGE + "?" + new URLSearchParams(q); }
    function link(q, text, run, cls) { return h("a", { href: url(q), class: cls || null, onclick: function (e) { if (o.go(e, url(q))) run(); } }, text); }
    function incidentLink(i, text) { return link({ incident: i.reference }, text || i.reference, function () { incident(i.reference); }, text ? null : "a-nowrap"); }
    function ichip(s) { return h("span", { class: "t-status t-status--" + ICHIP[s] }, ISTATE[s]); }
    function cell(main, note, warn) { return h("div", null, [main, note ? h("p", { class: "t-cell-note" + (warn ? " t-cell-note--warn" : "") }, note) : null]); }
    function states(g) { return Object.keys(g.statuses).map(function (s) { return g.statuses[s] + " " + (o.status[s] || s).toLowerCase(); }).join(", "); }
    function back(q, label, run) { return T.btn(label, { onClick: function () { history.pushState(null, "", url(q)); run(); } }); }
    function focusTitle() { var t = view.querySelector("h1"); if (t) t.focus(); }
    function shared(g) {
      return [["People", n(g.people, "person", "people") + " in " + n(g.appeals, "appeal")], ["Program", some(g.programs)], ["Year level", g.yearLevels.join(", ")], ["Section", some(g.sections)],
        ["Subject", some(g.subjects)], ["Term", some(g.terms.map(o.term))], ["Teacher", some(g.teachers)], ["Sent", g.firstAt ? between(g.firstAt, g.lastAt) : ""], ["Status", states(g)]]
        .filter(function (p) { return p[1]; });
    }
    function groupCols(first) {
      return [first,
        { label: "People", render: function (g) { return cell(n(g.people, "person", "people"), n(g.appeals, "appeal")); } },
        { label: "Program", render: function (g) { return cell(some(g.programs) || "—", g.yearLevels.length ? "Year " + g.yearLevels.join(", ") : ""); } },
        { label: "Class", render: function (g) { return cell(some(g.subjects) || "—", some(g.sections)); } },
        { label: "Teacher", render: function (g) { return some(g.teachers) || "—"; } },
        { label: "Status", render: states },
        { label: "Sent", render: function (g) { return g.firstAt ? between(g.firstAt, g.lastAt) : "—"; } }];
    }
    // Rows with checkboxes. Nothing is ticked in advance: each appeal must be read.
    function picker(items, label, onChange) {
      var chosen = {}, all = h("button", { type: "button", class: "btn btn--ghost btn--sm" }, "Select all"), wrap;
      function list() { return items.map(function (a) { return a.reference; }).filter(function (r) { return chosen[r]; }); }
      function changed() { all.textContent = list().length === items.length ? "Select none" : "Select all"; onChange(list()); }
      wrap = o.table(items, label, function (a) {
        return h("input", { type: "checkbox", "aria-label": "Select " + a.reference, onchange: function (e) { chosen[a.reference] = e.target.checked; changed(); } });
      });
      all.addEventListener("click", function () {
        var on = list().length !== items.length;
        items.forEach(function (a) { chosen[a.reference] = on; });
        wrap.querySelectorAll("input[type=checkbox]").forEach(function (c) { c.checked = on; });
        changed();
      });
      return { el: h("div", null, [items.length > 1 ? h("div", { class: "apl-tools" }, all) : null, wrap]), list: list };
    }
    // A dialog with one reason.
    function ask(title, lead, label, min, button, save, danger) {
      var why = T.field({ label: label, type: "textarea", rows: 3, maxlength: 500 });
      why.input.addEventListener("input", function () { ui.setFieldError(why.input, ""); });
      T.dialog({ title: title, eyebrow: "Appeal Management", lead: lead, body: why.wrap, actions: [{ label: "Cancel" }, { label: button, primary: !danger, danger: danger, onClick: function () {
        var v = why.input.value.trim();
        ui.setFieldError(why.input, v.length < min ? (min > 1 ? "Write at least " + min + " characters." : "Write the reason.") : "");
        if (v.length < min) { why.input.focus(); return true; }
        return save(v);
      } }] });
    }

    /* ==================================================================== *
     * A. Related problems: suggestions, incidents, sections
     * ==================================================================== */
    var part = "suggestions", state = "open", sectionDays = "90";
    function related(next) {
      var mine = o.show(view), box = h("div", { "aria-live": "polite" });
      var asks = next || T.param("part");
      part = ["incidents", "sections"].indexOf(asks) !== -1 ? asks : "suggestions";
      view.innerHTML = "";
      T.append(view, [
        T.pageHead("Related problems", "The same problem reported by several people.", [T.btn("Settings", { onClick: settings }), o.backBtn()]),
        T.chips([["suggestions", "Possibly related"], ["incidents", "Incidents"], ["sections", "Sections"]], part, function (v) {
          part = v;
          history.replaceState(null, "", url(v === "suggestions" ? { view: "related" } : { view: "related", part: v }));
          draw();
        }, "Related problems"), box]);
      function draw() {
        var my = ++asked;
        function current() { return my === asked && o.isCurrent(mine); }
        return ({ suggestions: suggestions, incidents: incidents, sections: sections })[part](box, current);
      }
      return draw();
    }

    function suggestions(box, current) {
      return S.loadRegion(box, "Looking for related appeals", function () {
        return ctx.call("listRelatedAppeals", {}).then(function (r) {
          if (!current()) return;
          box.innerHTML = "";
          var rule = "A group appears here when at least " + r.settings.minPeople + " people report the same problem within " + n(r.settings.days, "day") + ".";
          if (!r.items.length) return T.empty(box, "Nothing looks related", rule);
          box.appendChild(h("p", { class: "text-muted apl-lead" }, rule + " They may have different causes: read them before you link them."));
          box.appendChild(T.table(groupCols({ label: "Problem", cls: "apl-cell", render: function (g) {
            return cell(link({ related: g.key }, g.categories[0], function () { suggestion(g.key); }), SCOPE[g.scope] + ": " + g.label + (g.again ? ". New reports since it was dismissed" : ""), g.again);
          } }), r.items, { label: "Possibly related appeals", compact: true }));
        });
      });
    }

    function incidents(box, current, page) {
      return S.loadRegion(box, "Loading incidents", function () {
        return ctx.call("listAppealIncidents", { status: state, page: page || 1 }).then(function (r) {
          if (!current()) return;
          box.innerHTML = "";
          box.appendChild(T.chips([["open", "Open"], ["resolved", "Resolved"]], state, function (v) { state = v; incidents(box, current); }, "Incidents"));
          if (!r.items.length) return box.appendChild(h("p", { class: "text-muted" }, state === "open" ? "No open incidents. Create one from a group of related appeals." : "No resolved incidents."));
          box.appendChild(T.table(groupCols({ label: "Incident", cls: "apl-cell", render: function (g) { return h("div", null, [incidentLink(g, g.title), h("p", { class: "t-cell-note" }, g.reference), ichip(g.status)]); } }),
            r.items, { label: "Incidents", compact: true }));
          box.appendChild(T.pager(r, function (p) { incidents(box, current, p); }));
        });
      });
    }

    function range(days) { return days === "all" ? { from: "", to: "" } : { from: day(new Date(Date.now() - (Number(days) - 1) * 864e5)), to: day(new Date()) }; }
    function sections(box, current) {
      var dates = range(sectionDays);
      return S.loadRegion(box, "Loading sections", function () {
        return ctx.call("getAppealSections", dates).then(function (rows) {
          if (!current()) return;
          box.innerHTML = "";
          var period = T.field({ label: "Period", type: "select", options: PERIODS.slice(0, 4), value: sectionDays });
          var search = T.field({ label: "Search", type: "search", placeholder: "Section, program or problem", maxlength: 60 }), out = h("div");
          period.input.addEventListener("change", function () { sectionDays = period.input.value; sections(box, current); });
          search.input.addEventListener("input", draw);
          box.appendChild(h("div", { class: "t-filters" }, [search.wrap, period.wrap]));
          box.appendChild(out);
          function draw() {
            var q = search.input.value.trim().toLowerCase();
            var list = rows.filter(function (r) { return !q || (r.section + " " + r.program + " " + r.categoryLabel + " " + r.subjects.join(" ")).toLowerCase().indexOf(q) !== -1; });
            out.innerHTML = "";
            if (!list.length) return T.empty(out, rows.length ? "No match" : "No student appeals in this period", "");
            out.appendChild(T.table([
              { label: "Section", render: function (r) { return cell(r.section, [r.program, o.term(r)].filter(Boolean).join(" · ")); } },
              { label: "Problem", cls: "apl-cell", render: function (r) { return cell(r.categoryLabel, some(r.subjects)); } },
              { label: "Who is affected", render: function (r) { return cell(reach(r), (r.students ? Math.min(r.people, r.students) + " of " + n(r.students, "student") : n(r.people, "student")) + (r.otherSections ? " · also in " + n(r.otherSections, "other section") : "")); } },
              { label: "Appeals", render: function (r) {
                var q2 = Object.assign({ view: "all", section: r.section, category: r.category }, r.program ? { program: r.program } : {}, r.academicYear ? { term: r.academicYear + "|" + r.semester } : {}, dates.from ? dates : {});
                return cell(link(q2, n(r.appeals, "appeal"), function () { o.list(q2); }), r.open ? r.open + " open" + (r.overdue ? ", " + r.overdue + " overdue" : "") : "All closed", r.overdue);
              } },
              { label: "Latest", render: function (r) { return T.relative(r.lastAt); } },
            ], list, { label: "Problems by section", compact: true }));
          }
          draw();
        });
      });
    }

    function settings() {
      ctx.call("listRelatedAppeals", {}).then(function (r) {
        var people = T.field({ label: "People who report the same problem", type: "number", min: 2, max: 100, value: r.settings.minPeople, hint: "At least 2." });
        var days = T.field({ label: "Within how many days", type: "number", min: 1, max: 180, value: r.settings.days });
        T.dialog({ title: "When to suggest related appeals", eyebrow: "Appeal Management", body: h("div", { class: "apl-pair" }, [people.wrap, days.wrap]),
          actions: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: function () {
            return ctx.call("saveAppealMonitor", { minPeople: people.input.value, days: days.input.value }).then(function () { T.announce("Settings saved."); related(part); });
          } }] });
      }, failed);
    }

    /* ---- one suggestion ---- */
    function suggestion(key) {
      var mine = o.show(view);
      window.scrollTo(0, 0);
      return S.loadRegion(view, "Loading the appeals", function () {
        return Promise.all([ctx.call("listRelatedAppeals", { key: key }), ctx.call("listAppealIncidents", { status: "open" })]).then(function (r) {
          if (!o.isCurrent(mine)) return;
          drawSuggestion(r[0], r[1].items);
          focusTitle();
        }, function (err) {
          if (!o.isCurrent(mine)) return;
          if (!err || err.code !== "NOT_FOUND") throw err;
          T.empty(view, "This group is gone", "Its appeals are old, or already in an incident.");
          view.appendChild(back({ view: "related" }, "Back to related problems", function () { related("suggestions"); }));
        });
      });
    }
    function drawSuggestion(g, open) {
      view.innerHTML = "";
      T.append(view, [T.pageHead(g.categories[0] + " · " + g.label, "These appeals may have the same cause. Read them before you link them.", [
        T.btn("Not related", { onClick: function () {
          ask("Not related?", "The group is hidden until someone else reports the same. The appeals do not change.", "Why are they not related?", 1, "Hide group", function (why) {
            return ctx.call("dismissRelatedAppeals", { key: g.key, reason: why }).then(function () { T.announce("Group hidden."); history.pushState(null, "", url({ view: "related" })); related("suggestions"); });
          });
        } }), back({ view: "related" }, "Back", function () { related("suggestions"); })]),
        g.dismissed ? h("p", { class: "notice cut-frame" }, "Marked as not related by " + g.dismissed.by + " on " + ui.formatDate(g.dismissed.at) + ": " + g.dismissed.reason) : null,
        h("div", { class: "apl-shared" }, o.facts("What they share", shared(g).concat(g.words.length ? [["Words most of them use", g.words.join(", ")]] : [])))]);

      var count = h("p", { class: "text-muted", "aria-live": "polite" }, "Select the appeals that you checked.");
      var picks = picker(g.items, "Possibly related appeals", function (list) { count.textContent = list.length ? n(list.length, "appeal") + " selected." : "Select the appeals that you checked."; });
      var into = T.field({ label: "Link them to", type: "select", options: [["", "A new incident"]].concat(open.map(function (i) { return [i.reference, i.reference + " · " + i.title]; })) });
      var title = T.field({ label: "Title", maxlength: 120, value: (g.categories[0] + " · " + g.label).slice(0, 120) });
      var desc = T.field({ label: "What happened? (optional)", type: "textarea", rows: 3, maxlength: 4000 });
      var why = T.field({ label: "How did you verify that they are related?", type: "textarea", rows: 3, maxlength: 2000, hint: "Only Super Admins can read this." });
      var btn = h("button", { type: "submit", class: "btn btn--primary" }, "Create incident"), sent = null;
      function sync() { title.wrap.hidden = desc.wrap.hidden = !!into.input.value; btn.textContent = into.input.value ? "Add to incident" : "Create incident"; why.input.maxLength = into.input.value ? 500 : 2000; }
      into.wrap.hidden = !open.length;
      into.input.addEventListener("change", sync); sync();
      [title, why].forEach(function (x) { x.input.addEventListener("input", function () { ui.setFieldError(x.input, ""); }); });
      var form = h("form", { class: "apl-act", novalidate: true }, [h("h2", null, "Link the selected appeals"), h("p", { class: "text-muted" }, "Each appeal keeps its own conversation, history and decision."), count,
        into.wrap, title.wrap, desc.wrap, why.wrap, h("div", { class: "form-actions" }, btn)]);
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        if (btn.disabled) return;
        var list = picks.list(), to = into.input.value, min = to ? 1 : 2, reason = why.input.value.trim();
        ui.hideAlert(ctx.alert);
        ui.setFieldError(title.input, !to && title.input.value.trim().length < 5 ? "Write a title of at least 5 characters." : "");
        ui.setFieldError(why.input, reason.length < 20 ? "Explain it in at least 20 characters." : "");
        if (list.length < min) return failed({ code: "VALIDATION", message: "Select at least " + n(min, "appeal") + " in the table." });
        if (!to && title.input.value.trim().length < 5) return title.input.focus();
        if (reason.length < 20) return why.input.focus();
        var input = to ? { reference: to, add: list, reason: reason } : { title: title.input.value.trim(), description: desc.input.value.trim(), relationReason: reason, appeals: list };
        var json = JSON.stringify(input);
        if (!sent || sent.json !== json) sent = { json: json, key: api.idempotencyKey("inc") };       // a retry never creates it twice
        if (!to) input.idempotencyKey = sent.key;
        ui.setBusy(btn, true, "Saving");
        ctx.call(to ? "linkAppealIncident" : "saveAppealIncident", input).then(function (i) {
          history.pushState(null, "", url({ incident: i.reference }));
          o.show(view);
          drawIncident(i);
          T.announce(to ? "Appeals added." : "Incident created.");
          focusTitle();
        }, function (err) { ui.setBusy(btn, false); failed(err); });
      });
      T.append(view, [h("section", { class: "apl-block" }, [h("h2", null, "Appeals"), picks.el, g.appeals > g.items.length ? h("p", { class: "text-muted" }, "Showing the latest " + g.items.length + " of " + g.appeals + ".") : null]), form]);
    }

    /* ==================================================================== *
     * B. One incident
     * ==================================================================== */
    var tab = "appeals", drafts = {};
    function incident(ref) {
      var mine = o.show(view);
      tab = "appeals";
      window.scrollTo(0, 0);
      return S.loadRegion(view, "Loading the incident", function () {
        return ctx.call("getAppealIncident", ref).then(function (i) {
          if (!o.isCurrent(mine)) return;
          drawIncident(i);
          focusTitle();
        }, function (err) {
          if (!o.isCurrent(mine)) return;
          if (!err || err.code !== "NOT_FOUND") throw err;
          T.empty(view, "Incident not found", "Check the reference.");
          view.appendChild(back({ view: "related", part: "incidents" }, "Back to incidents", function () { related("incidents"); }));
        });
      });
    }
    function drawIncident(i) {
      var done = i.status === "resolved";
      view.innerHTML = "";
      view.appendChild(T.pageHead(i.title, null, [T.btn(done ? "Open again" : "Edit", { onClick: function () { edit(i); } }), back({ view: "related", part: "incidents" }, "Back to incidents", function () { related("incidents"); })]));
      view.querySelector(".t-page-head__text").appendChild(h("p", { class: "page-head__sub" }, [i.reference + "  ", ichip(i.status)]));

      var appeals = h("div"), actions = h("div", { class: "form-actions" });
      var remove = T.btn("Remove selected", { disabled: true, onClick: function () { change("remove", mainPick.list()); } });
      var mainPick = done ? null : picker(i.items, "Appeals in this incident", function (l) { remove.disabled = !l.length; });
      if (i.items.length) T.append(appeals, [done ? o.table(i.items, "Appeals in this incident") : mainPick.el, done ? null : T.append(actions, remove)]);
      else appeals.appendChild(h("p", { class: "text-muted" }, "No appeals are linked."));
      if (i.possible.length) {
        var add = T.btn("Add selected", { disabled: true, onClick: function () { change("add", more.list()); } });
        var more = picker(i.possible, "Appeals that may belong here", function (l) { add.disabled = !l.length; });
        appeals.appendChild(h("section", { class: "apl-block apl-possible" }, [h("h2", null, "These may belong here too"), h("p", { class: "text-muted" }, "Same problem and the same class, section or subject. Read them before you add them."), more.el, h("div", { class: "form-actions" }, add)]));
      }
      function change(how, list) {
        ask(how === "add" ? "Add " + n(list.length, "appeal") + "?" : "Remove " + n(list.length, "appeal") + "?", how === "add" ? "" : "The appeals themselves do not change.",
          how === "add" ? "How did you verify that they are related?" : "Why do they not belong here?", 10, how === "add" ? "Add" : "Remove", function (why) {
            var input = { reference: i.reference, reason: why };
            input[how] = list;
            return ctx.call("linkAppealIncident", input).then(function (fresh) { drawIncident(fresh); T.announce(how === "add" ? "Appeals added." : "Appeals removed."); });
          });
      }
      var panels = { appeals: appeals, message: messageForm(i), history: h("div", null, T.timeline(i.events.map(function (e) {
        var d = e.details, files = d.appeals ? d.appeals.join(", ") : "";
        return { title: e.action === "status" ? ISTATE[d.from] + " → " + ISTATE[d.to] : EVENT[e.action], by: e.by, at: e.at,
          note: [e.action === "message" ? n(d.sent, "appeal") + (d.skipped.length ? ", " + d.skipped.length + " skipped" : "") + ":" : "", e.note, files,
            e.action === "status" || e.action === "edited" ? [d.findings ? "Cause: " + d.findings : "", d.resolution ? "Resolution: " + d.resolution : ""].filter(Boolean).join(" ") : ""].filter(Boolean).join(" ") };
      }))) };
      function select(v) { tab = v; Object.keys(panels).forEach(function (k) { panels[k].hidden = k !== v; }); }
      var tabs = T.chips([["appeals", "Appeals (" + i.appeals + ")"], ["message", "Message to all"], ["history", "History"]], tab, select, "Parts of this incident");
      select(tab);
      function text(label, v) { return v ? [label, h("span", { class: "apl-pre" }, v)] : null; }
      view.appendChild(tabs);
      view.appendChild(h("div", { class: "apl-detail" }, [h("div", null, [panels.appeals, panels.message, panels.history]), h("div", { class: "apl-detail__side" }, [
        o.facts("Incident", [text("What happened", i.description), text("How verified", i.relationReason), text("Cause", i.findings), text("Resolution", i.resolution), ["Created", i.createdBy + ", " + ui.formatDate(i.createdAt)],
          i.resolvedAt ? ["Resolved", ui.formatDate(i.resolvedAt)] : null].filter(Boolean)),
        o.facts("What they share", shared(i))])]));
    }

    function messageForm(i) {
      var d = drafts[i.reference] = drafts[i.reference] || {};
      if (!i.open) return h("div", null, h("p", { class: "text-muted" }, "Every appeal in this incident is closed."));
      var what = T.field({ label: "What do you want to do?", type: "select", options: MESSAGES.map(function (m) { return [m.key, m.label]; }), value: d.type || (i.withTeachers === i.open ? "take-over" : "message") });
      var text = T.field({ label: " ", type: "textarea", rows: 5, maxlength: 4000, value: d.text || "", hint: "The sender and the teacher of each appeal read this. It is saved in each appeal." });
      var btn = h("button", { type: "submit", class: "btn btn--primary" }, "Send"), sent = null;
      function cur() { return MESSAGES.filter(function (m) { return m.key === what.input.value; })[0]; }
      function sync() { text.wrap.querySelector("label").textContent = cur().field; btn.textContent = cur().button; ui.setFieldError(text.input, ""); d.type = what.input.value; }
      what.input.addEventListener("change", sync); sync();
      text.input.addEventListener("input", function () { d.text = text.input.value; ui.setFieldError(text.input, ""); });
      var form = h("form", { class: "apl-act", novalidate: true }, [h("p", null, "This goes to " + n(i.open, "open appeal") + "."),
        i.withTeachers ? h("p", { class: "text-muted" }, n(i.withTeachers, "appeal") + (i.withTeachers === 1 ? " is" : " are") + " still with a teacher. Take over first to send or decide there.") : null, what.wrap, text.wrap, h("div", { class: "form-actions" }, btn)]);
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        if (btn.disabled) return;
        var m = cur(), msg = text.input.value.trim(), bad = msg.length < (m.min || 1) ? (m.min ? "Explain it in at least " + m.min + " characters." : "Write a message.") : "";
        ui.setFieldError(text.input, bad);
        if (bad) return text.input.focus();
        T.confirm({ title: m.label + " in " + n(i.open, "appeal") + "?", message: m.confirm || "Everyone in these appeals can read it.", confirmLabel: m.button }).then(function (yes) {
          if (!yes) return;
          var input = { reference: i.reference, type: m.key, message: msg }, json = JSON.stringify(input);
          if (!sent || sent.json !== json) sent = { json: json, key: api.idempotencyKey("inm") };
          input.idempotencyKey = sent.key;
          input.seenAt = i.seenAt;
          ui.hideAlert(ctx.alert);
          ui.setBusy(btn, true, "Sending");
          ctx.call("replyAppealIncident", input).then(function (r) {
            if (r.sent) delete drafts[i.reference];
            drawIncident(r.incident);
            if (r.sent) T.announce("Sent to " + n(r.sent, "appeal") + ".");
            if (r.skipped.length) {
              ui.showAlert(ctx.alert, { tone: "warning", title: n(r.skipped.length, "appeal") + " did not get it", message: r.sent ? "The others did. Open these one by one." : "Nothing was sent.",
                items: r.skipped.slice(0, 20).map(function (x) { return { message: x.reference + ": " + x.reason }; }), focus: true });
            } else focusTitle();
          }, function (err) { ui.setBusy(btn, false); failed(err); });
        });
      });
      return form;
    }

    function edit(i) {
      var done = i.status === "resolved";
      var title = T.field({ label: "Title", maxlength: 120, value: i.title }), desc = T.field({ label: "What happened?", type: "textarea", rows: 3, maxlength: 4000, value: i.description });
      var st = T.field({ label: "State", type: "select", options: Object.keys(ISTATE).filter(function (k) { return !done || k !== "resolved"; }).map(function (k) { return [k, ISTATE[k]]; }), value: done ? "investigating" : i.status });
      var find = T.field({ label: "Cause", type: "textarea", rows: 3, maxlength: 4000, value: i.findings });
      var res = T.field({ label: "How was it resolved?", type: "textarea", rows: 3, maxlength: 4000, value: i.resolution, hint: "This does not close the appeals. Use Message to all for that." });
      var note = T.field({ label: "Why is it open again?", type: "textarea", rows: 2, maxlength: 500 });
      function sync() { res.wrap.hidden = st.input.value !== "resolved" && !i.resolution; }
      st.input.addEventListener("change", sync); sync();
      note.wrap.hidden = !done;
      T.dialog({ title: (done ? "Open " : "Edit ") + i.reference + (done ? " again" : ""), eyebrow: "Appeal Management", wide: true, body: h("div", null, [note.wrap, title.wrap, desc.wrap, st.wrap, find.wrap, res.wrap]),
        actions: [{ label: "Cancel" }, { label: done ? "Open again" : "Save", primary: true, onClick: function () {
          return ctx.call("saveAppealIncident", { reference: i.reference, title: title.input.value, description: desc.input.value, status: st.input.value, findings: find.input.value, resolution: res.input.value,
            note: note.input.value, version: i.version }).then(function (fresh) { drawIncident(fresh); T.announce("Saved."); });
        } }] });
    }

    /* ---- on the page of one appeal ---- */
    function side(a, onChange) {
      var box = h("div");
      ctx.call("getAppealRelated", a.reference).then(function (r) {
        if (r.incident) return T.append(box, [h("h2", null, "Incident"), h("p", null, [incidentLink(r.incident, r.incident.title), " "]), ichip(r.incident.status)]);
        if (!r.suggestion && !r.openIncidents.length) return;
        T.append(box, [h("h2", null, "Possibly related"),
          r.suggestion ? h("p", null, link({ related: r.suggestion.key }, n(r.suggestion.people, "person", "people") + " reported something similar", function () { suggestion(r.suggestion.key); })) : null,
          r.openIncidents.length ? h("ul", { class: "apl-people" }, r.openIncidents.map(function (i) {
            return h("li", null, [incidentLink(i, i.title), T.btn("Add to it", { aria: "Add this appeal to " + i.reference, onClick: function () {
              ask("Add to " + i.reference + "?", i.title, "How did you verify that it is related?", 10, "Add", function (why) {
                return ctx.call("linkAppealIncident", { reference: i.reference, add: [a.reference], reason: why }).then(function () { T.announce("Added to the incident."); onChange(); });
              });
            } })]);
          })) : null]);
      }).catch(function (err) { if (S.isAuthError(err)) failed(err); });       // extra information: the appeal works without it
      return box;
    }

    /* ==================================================================== *
     * C. Reports
     * ==================================================================== */
    var rf = { period: "90", from: "", to: "", category: "", program: "" }, opened = {};
    function reports() {
      var mine = o.show(view), out = h("div", { "aria-live": "polite" }), data = null;
      var period = T.field({ label: "Period", type: "select", options: PERIODS, value: rf.period });
      var from = T.field({ label: "From", type: "date", value: rf.from }), to = T.field({ label: "Until", type: "date", value: rf.to });
      var cat = T.field({ label: "Problem", type: "select", options: [["", "Any"]] }), program = T.field({ label: "Program", type: "select", options: [["", "Any"]] });
      var save = T.btn("Download figures", { disabled: true, onClick: function () { csv(data); } });
      view.innerHTML = "";
      T.append(view, [T.pageHead("Appeal reports", "Figures only. No names or student numbers.", [save, o.backBtn()]),
        h("div", { class: "t-filters apl-filters" }, [period.wrap, from.wrap, to.wrap, cat.wrap, program.wrap]), out]);
      function sync() { from.wrap.hidden = to.wrap.hidden = rf.period !== "custom"; }
      period.input.addEventListener("change", function () {
        rf.period = period.input.value;
        if (rf.period === "custom" && !rf.from) { var r = range("90"); rf.from = from.input.value = r.from; rf.to = to.input.value = r.to; }
        sync(); load();
      });
      [[from, "from"], [to, "to"], [cat, "category"], [program, "program"]].forEach(function (x) { x[0].input.addEventListener("change", function () { rf[x[1]] = x[0].input.value; load(); }); });
      sync();
      ctx.call("getAppealFilters").then(function (r) {
        r.categories.forEach(function (c) { cat.input.appendChild(h("option", { value: c.key }, c.label + (c.audience === "teacher" ? " (teacher)" : ""))); });
        r.programs.forEach(function (p) { program.input.appendChild(h("option", { value: p }, p)); });
        cat.input.value = rf.category; program.input.value = rf.program;
      }, failed);

      function load() {
        var my = ++asked, d = rf.period === "custom" ? { from: rf.from, to: rf.to } : range(rf.period);
        function ask2() {
          return ctx.call("getAppealReport", Object.assign({ category: rf.category, program: rf.program }, d)).then(function (r) {
            if (my !== asked || !o.isCurrent(mine)) return;
            data = r; save.disabled = !r.totals.submitted;
            out.classList.remove("apl-stale");
            ui.hideAlert(ctx.alert);
            drawReport(out, r);
          });
        }
        if (!data) return S.loadRegion(out, "Loading the figures", ask2);
        out.classList.add("apl-stale");                  // keep the old figures until the new ones are here
        return ask2().catch(function (err) { if (my === asked) { out.classList.remove("apl-stale"); failed(err); } });
      }
      return load();
    }
    function hours(v) { return v == null ? "–" : v < 1 ? "Under 1 hour" : v < 48 ? n(Math.round(v), "hour") : n(Math.round(v / 24), "day"); }
    function totals(t) {
      return [["Sent", t.submitted], ["Open", t.open], ["Overdue", t.overdue], ["Escalated", t.escalated], ["Approved", t.approved], ["Rejected", t.rejected], ["Resolved", t.resolved], ["Reopened", t.reopened], ["Usual time to close", hours(t.medianHours)]];
    }
    function dimLabel(dim, x) { return dim === "kind" ? o.kind[x.key] || x.key : dim === "term" ? o.term({ academicYear: x.key.split("|")[0], semester: x.key.split("|")[1] }) : x.label; }
    function drawReport(out, r) {
      out.innerHTML = "";
      if (!r.totals.submitted) return T.empty(out, "No appeals in this period", "Choose other dates or filters.");
      out.appendChild(h("ul", { class: "cr-stats apl-figures apl-figures--report", "aria-label": "Figures" }, totals(r.totals).map(function (x) {
        return h("li", null, h("div", { class: "cr-stat cut-frame" }, [h("span", { class: "cr-stat__value" }, String(x[1])), h("span", { class: "cr-stat__label" }, x[0])]));
      })));
      out.appendChild(trend(r));
      out.appendChild(h("div", { class: "apl-charts" }, DIMS.map(function (d) { return r.by[d[0]] ? bars(d, r.by[d[0]], r) : null; })));
    }
    function bars(d, g, r) {
      var top = g.items[0].n, box = h("section", { class: "apl-chart cut-frame" }), open = !!opened[d[0]];
      function draw() {
        box.innerHTML = "";
        box.appendChild(h("h2", null, d[1]));
        box.appendChild(h("ul", { class: "t-bars apl-bars" }, g.items.slice(0, open ? 100 : 6).map(function (x) {
          var q = { view: "all", from: r.from, to: r.to }, label = dimLabel(d[0], x);
          if (rf.category) q.category = rf.category;
          if (rf.program) q.program = rf.program;
          q[d[2]] = x.key;
          return h("li", null, h("a", { class: "apl-bars__row", href: url(q), title: label + ": " + n(x.n, "appeal"), onclick: function (e) { if (o.go(e, url(q))) o.list(q); } }, [
            h("span", { class: "apl-bars__label" }, label), h("span", { class: "t-bars__value" }, String(x.n)), h("span", { class: "apl-bars__track", "aria-hidden": "true" }, h("span", { class: "t-bars__bar", style: "width:" + (x.n / top * 100) + "%" }))]));
        })));
        if (g.items.length > 6) box.appendChild(T.btn(open ? "Show fewer" : "Show all " + g.total, { onClick: function () { open = opened[d[0]] = !open; draw(); box.querySelector(".btn").focus(); } }));
        if (open && g.total > 100) box.appendChild(h("p", { class: "text-muted" }, "Showing the first 100 of " + g.total + "."));
      }
      draw();
      return box;
    }
    // Columns over time. One series, so one color and no legend.
    function trend(r) {
      var list = r.trend, max = Math.max.apply(null, list.map(function (x) { return x.n; })), UNIT = { day: "day", week: "week", month: "month" }[r.unit];
      var step = Math.pow(10, Math.floor(Math.log(Math.max(max, 1)) / Math.LN10)); step = [1, 2, 5, 10].map(function (m) { return m * step; }).filter(function (s) { return s * 2 >= max; })[0];
      var ceil = step * 2, active = -1, tip = h("p", { class: "apl-trend__tip", "aria-live": "polite", hidden: true });
      function name(x) { return (r.unit === "week" ? "Week from " : "") + shortDate(x.at, r.unit); }
      var cols = list.map(function (x, i) { return h("span", { class: "apl-trend__col", onpointerenter: function () { show(i); } }, x.n ? h("span", { style: "height:" + (x.n / ceil * 100) + "%" }) : null); });
      function show(i) {
        if (active >= 0) cols[active].classList.remove("is-on");
        active = i; tip.hidden = i < 0;
        if (i < 0) return;
        cols[i].classList.add("is-on");
        tip.textContent = name(list[i]) + ": " + n(list[i].n, "appeal");
        var at = (i + 0.5) / list.length * 100;
        tip.style.left = at + "%"; tip.style.transform = "translateX(-" + at + "%)";
      }
      var plot = h("div", { class: "apl-trend__plot" + (list.length > 60 ? " apl-trend__plot--many" : ""), tabindex: "0", role: "group", "aria-label": "Appeals sent per " + UNIT + ". Use the left and right arrow keys.",
        onpointerleave: function () { show(-1); }, onblur: function () { show(-1); }, onfocus: function () { if (active < 0 && plot.matches(":focus-visible")) show(list.length - 1); },
        onkeydown: function (e) {
          var to = { ArrowLeft: Math.max(active - 1, 0), ArrowRight: Math.min(active + 1, list.length - 1), Home: 0, End: list.length - 1 }[e.key];
          if (to != null) { e.preventDefault(); show(to); }
        } }, cols);
      var ticks = list.length > 2 ? [0, Math.floor((list.length - 1) / 2), list.length - 1] : list.map(function (_, i) { return i; });
      return h("section", { class: "apl-chart cut-frame" }, [h("h2", null, "Appeals sent per " + UNIT),
        h("div", { class: "apl-trend" }, [h("div", { class: "apl-trend__y", "aria-hidden": "true" }, [h("span", null, String(ceil)), h("span", null, String(step)), h("span", null, "0")]), h("div", { class: "apl-trend__area" }, [tip, plot]),
          h("div", { class: "apl-trend__x", "aria-hidden": "true" }, ticks.map(function (i) { return h("span", null, shortDate(list[i].at, r.unit)); }))]),
        h("details", { class: "apl-more" }, [h("summary", null, "Show as a table"), T.table([{ label: UNIT.charAt(0).toUpperCase() + UNIT.slice(1), render: name }, { label: "Appeals", num: true, render: function (x) { return String(x.n); } }], list, { label: "Appeals per " + UNIT, compact: true })])]);
    }
    function csv(r) {
      var rows = totals(Object.assign({}, r.totals)).slice(0, 8).map(function (x) { return ["Total", x[0], x[1]]; });
      rows.push(["Total", "Median hours to close", r.totals.medianHours == null ? "" : r.totals.medianHours]);
      r.trend.forEach(function (x) { rows.push(["Per " + r.unit, x.at, x.n]); });
      DIMS.forEach(function (d) { if (r.by[d[0]]) r.by[d[0]].items.forEach(function (x) { rows.push([d[1], dimLabel(d[0], x), x.n]); }); });
      S.download("appeal-report-" + r.from + "-to-" + r.to + ".csv", ExamApp.adminCsv.toCsv(["group", "name", "appeals"], rows));
      T.announce("Figures downloaded.");
    }

    return { related: related, suggestion: suggestion, incident: incident, reports: reports, side: side };
  };
})(window.ExamApp);
