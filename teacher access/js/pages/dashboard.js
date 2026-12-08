/* ==========================================================================
   TEACHER ACCESS — dashboard.

   ONE request (teacherApi.getDashboard) returns every figure and list,
   computed by the server from this teacher's authorized data only, so the
   page never makes repeated calls. The optional subject filter is sent as a
   lookup; the server re-authorizes it (an unassigned or forged subject ID
   answers NOT_FOUND). The filter is kept in the URL (?subject=<id>) so it
   survives reloads and can be bookmarked.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi;
  var ui = ExamApp.ui;
  var T = ExamApp.teacherUI;
  var el = T.el;
  var alertEl = document.getElementById("page-alert");
  var select = document.getElementById("subject-filter");
  var status = document.getElementById("filter-status");
  var REGIONS = ["upcoming", "approvals", "schedule", "notifications", "announcements", "activity"];
  var token = null;
  var requestNo = 0;

  function region(name) { return document.querySelector('[data-region="' + name + '"]'); }
  function setStat(k, v) { document.querySelector('[data-stat="' + k + '"]').textContent = v; }

  function subjectFromUrl() {
    try { return new URLSearchParams(window.location.search).get("subject") || ""; } catch (e) { return ""; }
  }
  function setSubjectInUrl(id) {
    var url = new URL(window.location.href);
    if (id) url.searchParams.set("subject", id); else url.searchParams.delete("subject");
    window.history.replaceState(null, "", url.pathname + url.search);
  }

  /* ---- profile ---------------------------------------------------------------- */

  function renderProfile(p) {
    document.querySelector("[data-name]").textContent = p.fullName;
    var vals = { employeeId: p.employeeId, title: p.title, department: p.department, academicYear: p.academicYear, semester: p.semester };
    Object.keys(vals).forEach(function (k) { document.querySelector('[data-p="' + k + '"]').textContent = vals[k] || "—"; });
  }

  /* ---- list renderers ---------------------------------------------------------- */

  /* Every item opens the module it belongs to (title is the link). */
  function agendaItem(accent, meta, title, sub, chip, href) {
    var li = el("li", "cr-agenda__item cr-agenda__item--" + accent + (href ? " t-agenda--link" : ""));
    var main = el("div", "cr-agenda__main");
    var m = el("p", "cr-agenda__meta");
    meta.forEach(function (x, i) { m.appendChild(el("span", i === 0 ? "cr-agenda__type" : null, x)); });
    main.appendChild(m);
    var t = el("p", "cr-agenda__title");
    if (href) { var a = el("a", "t-agenda__a", title); a.href = href; t.appendChild(a); } else t.textContent = title;
    main.appendChild(t);
    if (sub) main.appendChild(el("p", "cr-agenda__loc", sub));
    li.appendChild(main);
    if (chip) li.appendChild(chip);
    return li;
  }

  function list(name, items, emptyTitle, emptyText, render, cls) {
    var box = region(name);
    box.innerHTML = "";
    if (!items.length) { T.empty(box, emptyTitle, emptyText); return; }
    var ul = el("ul", cls || "cr-agenda");
    items.forEach(function (x) { ul.appendChild(render(x)); });
    box.appendChild(ul);
  }

  function render(d) {
    setStat("subjects", d.stats.subjects);
    setStat("classes", d.stats.activeClasses);
    setStat("students", d.stats.students);
    setStat("upcoming", d.stats.upcomingExams);
    setStat("approvals", d.stats.pendingApprovals);
    /* Keep the chosen subject when jumping to modules that can filter by it. */
    var sid = select.value;
    document.querySelector('[data-link="subjects"]').href = sid ? T.links.subject(sid) : "subjects.html";
    document.querySelector('[data-link="reports"]').href = T.links.report(sid);

    list("upcoming", d.upcomingExams, "No upcoming examinations", "Examinations opening in the next two weeks appear here.", function (x) {
      return agendaItem("exam", [x.type, T.dayTime(x.availableAt), T.relative(x.availableAt)], x.title, x.subjectCode + " · " + x.section, T.statusChip(x.status), T.links.exam(x));
    });

    list("approvals", d.approvals, "Nothing awaiting approval", "Examinations you submit for approval are tracked here.", function (x) {
      var when = x.status === "returned" ? "Returned " + T.relative(x.decidedAt) : "Submitted " + T.relative(x.submittedAt);
      var li = agendaItem(x.status === "returned" ? "due" : "announce", [x.type, when], x.title,
        x.subjectCode + " · " + x.section + (x.reviewNote ? " — " + x.reviewNote : ""), T.statusChip(x.status), T.links.exam(x));
      return li;
    });

    list("schedule", d.schedule, "No class meetings this week", "Your class schedules appear here once they are set.", function (x) {
      return agendaItem("class", [x.mode === "online" ? "Online" : "On campus", T.timeRange(x.start, x.end)], x.classLabel + " — " + x.subjectTitle, x.location, null, T.links.cls(x.classId));
    });

    list("notifications", d.notifications, "You're all caught up", "Approval decisions, submissions and institutional notices appear here.", function (n) {
      var li = el("li", "cr-note" + (n.read ? "" : " is-unread"));
      var body = el("div", "cr-note__body");
      var meta = el("p", "cr-note__meta");
      meta.appendChild(el("span", "cr-note__kind", n.priority === "high" ? "Important" : "Notice"));
      var time = el("time", null, T.relative(n.at));
      time.dateTime = n.at;
      time.title = ui.formatDate(n.at);
      meta.appendChild(time);
      body.appendChild(meta);
      var nt = el("p", "cr-note__title");
      T.append(nt, T.notificationTitle(n, token));       // opens the related exam / class / appeal and marks it read
      body.appendChild(nt);
      if (n.body) body.appendChild(el("p", "cr-note__text", n.body));
      li.appendChild(body);
      return li;
    }, "cr-notes");

    list("announcements", d.announcements, "No announcements yet", "Announcements you post to your classes appear here.", function (a) {
      var when = a.status === "draft" ? "Not scheduled" : a.status === "scheduled" ? "Publishes " + T.relative(a.publishAt) : "Published " + T.relative(a.publishAt);
      return agendaItem("announce", [a.pinned ? "Pinned" : "Announcement", when], a.title, a.classLabel, T.statusChip(a.status), "announcements.html" + (a.status === "published" ? "" : "?status=" + a.status));
    });

    list("activity", d.activity, "No activity yet", "Your actions in the portal are recorded here.", function (a) {
      var ok = a.result === "success";
      var li = el("li", "cr-activity__item t-act" + (ok ? "" : " t-act--denied"));
      var text = el("a", "t-act__a", a.label + ": " + a.target + (ok ? "" : " (" + a.result + ")"));
      text.href = T.links.activity(a.action.split(".")[0]);
      li.appendChild(text);
      var time = el("time", "cr-activity__time", T.relative(a.at));
      time.dateTime = a.at;
      time.title = ui.formatDate(a.at);
      li.appendChild(time);
      return li;
    }, "cr-activity");
  }

  /* ---- loading ------------------------------------------------------------------ */

  function loadDashboard() {
    var mine = ++requestNo;     // ignore answers to superseded requests
    ui.hideAlert(alertEl);
    REGIONS.forEach(function (r) { ui.renderState(region(r), { tone: "busy", title: "Loading", text: "One moment…" }); });
    ["subjects", "classes", "students", "upcoming", "approvals"].forEach(function (k) { setStat(k, "–"); });

    return api.getDashboard(token, { subjectId: select.value || null }).then(function (d) {
      if (mine !== requestNo) return;
      render(d);
    }).catch(function (err) {
      if (mine !== requestNo) return;
      if (err && (err.code === "SESSION_INVALID" || err.code === "ACCOUNT_INACTIVE")) { ExamApp.teacherAuth.signOut(); return; }
      var forged = err && err.code === "NOT_FOUND";
      REGIONS.forEach(function (r) {
        ui.renderState(region(r), { tone: forged ? "warning" : "error", title: forged ? "Not available" : "Unable to load", text: ui.errorMessage(err) });
      });
      var retry = el("button", "btn btn--ghost btn--sm", forged ? "Show all my subjects" : "Try again");
      retry.type = "button";
      retry.addEventListener("click", function () {
        if (forged) { select.value = ""; setSubjectInUrl(""); }
        loadDashboard();
      });
      ui.showAlert(alertEl, {
        tone: forged ? "warning" : "error",
        title: forged ? "Subject not available" : "Dashboard unavailable",
        message: forged ? "That subject is not assigned to you, so its data cannot be shown." : ui.errorMessage(err) + " Nothing you saved was affected.",
        focus: false,
      });
      alertEl.appendChild(retry);
    });
  }

  function loadSubjects() {
    return api.listSubjects(token).then(function (subs) {
      var wanted = subjectFromUrl();
      subs.forEach(function (s) {
        var o = document.createElement("option");
        o.value = s.id;
        o.textContent = s.code + " — " + s.title;
        select.appendChild(o);
      });
      /* A subject ID in the URL is only a request. If it is not one of the
         teacher's subjects it is still SENT so the server can refuse it —
         the page never decides access by itself. */
      if (wanted) {
        if (!subs.some(function (s) { return s.id === wanted; })) {
          var o = document.createElement("option");
          o.value = wanted;
          o.textContent = "Unassigned subject (" + wanted + ")";
          select.appendChild(o);
        }
        select.value = wanted;
      }
    }).catch(function () { /* the filter just stays at "All subjects" */ });
  }

  select.addEventListener("change", function () {
    setSubjectInUrl(select.value);
    status.textContent = select.value ? "Showing " + select.options[select.selectedIndex].text + "." : "Showing all assigned subjects.";
    loadDashboard();
  });

  ExamApp.teacherShell.init("dashboard").then(function (ctx) {
    token = ctx.session.token;
    renderProfile(ctx.profile);
    return loadSubjects().then(loadDashboard);
  }).catch(function (err) {
    ui.showAlert(alertEl, { title: "Unable to load your profile", message: ui.errorMessage(err), focus: false });
    var s = ExamApp.teacherAuth.getSession();
    if (s) { token = s.token; loadSubjects().then(loadDashboard); }
  });
})(window.ExamApp);
