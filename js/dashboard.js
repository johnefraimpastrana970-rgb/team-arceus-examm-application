/* ==========================================================================
   Dashboard controller — Student Panel home.

   Profile summary, in-progress attempt, exam counts, upcoming exams,
   notifications, recent announcements and activity.
   Each region loads independently with its own loading / empty / error state.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  /* Old hash views moved to their own pages. */
  var MOVED = { classes: "classes", archived: "archived", upcoming: "exams", history: "exams", home: null };
  var h = (window.location.hash || "").replace("#", "");
  if (MOVED[h]) { window.location.replace(ExamApp.config.routes[MOVED[h]] + (h === "upcoming" ? "#upcoming" : h === "history" ? "#submitted" : "")); return; }

  var C = ExamApp.classroom;
  var CUI = ExamApp.classroomUI;
  var ui = ExamApp.ui;
  var el = CUI.el;
  var routes = ExamApp.config.routes;
  var alertEl = document.getElementById("page-alert");
  var token = null;

  function region(name) { return document.querySelector('[data-region="' + name + '"]'); }

  function load(name, title, fn) {
    var box = region(name);
    ui.renderState(box, { tone: "busy", title: title, text: "One moment…" });
    fn(box).catch(function (err) {
      ui.renderState(box, { tone: "error", title: "Unable to load", text: ui.errorMessage(err) });
      var b = el("button", "btn btn--ghost btn--sm cr-retry", "Try again");
      b.type = "button";
      b.addEventListener("click", function () { load(name, title, fn); });
      box.appendChild(b);
    });
  }

  function setStat(k, v) { document.querySelector('[data-stat="' + k + '"]').textContent = v; }

  function renderProfile(p) {
    var first = (p.fullName || "").split(" ")[0];
    document.querySelector("[data-first-name]").textContent = first ? ", " + first : "";
    var vals = { studentId: p.studentId, program: p.program, yearLevel: p.yearLevel ? "Year " + p.yearLevel : "—",
      section: p.section || "—", academicYear: p.academicYear || "—", semester: p.semester || "—" };
    Object.keys(vals).forEach(function (k) { document.querySelector('[data-p="' + k + '"]').textContent = vals[k]; });
  }

  function start() {
    load("upcoming-exams", "Loading upcoming exams", function (box) {
      var from = new Date(), to = new Date(Date.now() + 14 * 864e5);
      return ExamApp.api.getCalendarEvents(token, from.toISOString(), to.toISOString()).then(function (events) {
        var list = events.filter(function (e) { return e.type === "exam-opens"; }).slice(0, 6);
        box.innerHTML = "";
        if (!list.length) { ui.renderState(box, { tone: "info", title: "No upcoming exams in the next two weeks", text: "Scheduled examinations will appear here." }); return; }
        var ul = el("ul", "cr-agenda");
        list.forEach(function (e) { ul.appendChild(CUI.eventItem(e)); });
        box.appendChild(ul);
      });
    });

    var exams = C.listExams(token, { scope: "all" });
    exams.then(function (list) {
      setStat("upcoming", list.filter(function (x) { return x.status === "upcoming"; }).length);
      setStat("available", list.filter(function (x) { return x.status === "available" || x.status === "in-progress"; }).length);
      setStat("completed", list.filter(function (x) { return x.hasSubmission; }).length);
      var active = list.filter(function (x) { return x.status === "in-progress"; });
      var box = region("resume");
      box.innerHTML = "";
      active.forEach(function (x) {
        var card = el("div", "cr-resume cut-frame");
        var t = el("div", "cr-resume__text");
        t.appendChild(el("p", "cr-eyebrow", "Examination in progress"));
        t.appendChild(el("p", "cr-resume__title", x.title));
        t.appendChild(el("p", "text-muted", x.subjectCode + " · time ends " + CUI.relative(x.activeAttempt.endsAt) + " — the timer keeps running while you are away."));
        card.appendChild(t);
        var a = el("a", "btn btn--primary", "Resume examination");
        a.href = CUI.examTakeUrl(x.id);
        card.appendChild(a);
        box.appendChild(card);
      });
    }).catch(function () { ["upcoming", "available", "completed"].forEach(function (k) { setStat(k, "–"); }); });

    C.listClasses(token, { archived: false }).then(function (l) { setStat("classes", l.length); })
      .catch(function () { setStat("classes", "–"); });

    load("notifications", "Loading notifications", function (box) {
      return C.listNotifications(token).then(function (list) {
        box.innerHTML = "";
        var show = list.filter(function (n) { return !n.read; }).concat(list.filter(function (n) { return n.read; })).slice(0, 4);
        if (!show.length) { ui.renderState(box, { tone: "info", title: "You're all caught up", text: "Possible exam dates, special examinations and face-to-face computer-lab exams will appear here." }); return; }
        var ul = el("ul", "cr-notes");
        show.forEach(function (n) { ul.appendChild(CUI.notificationItem(n, { token: token, compact: true })); });
        box.appendChild(ul);
      });
    });

    load("recent", "Loading announcements", function (box) {
      return C.listRecentPosts(token, { limit: 3 }).then(function (posts) {
        box.innerHTML = "";
        if (!posts.length) { ui.renderState(box, { tone: "info", title: "No announcements", text: "Announcements from your classes will appear here." }); return; }
        var ul = el("ul", "cr-feed cr-feed--compact");
        posts.forEach(function (p) {
          ul.appendChild(CUI.postItem(p, { showClass: true, onViewExam: function (id, btn) { CUI.openExam(token, id, { showClassLink: true }, btn); } }));
        });
        box.appendChild(ul);
      });
    });

    load("activity", "Loading activity", function (box) {
      return C.listActivity(token, { limit: 6 }).then(function (list) {
        box.innerHTML = "";
        if (!list.length) { ui.renderState(box, { tone: "info", title: "No activity yet", text: "Joining classes and taking examinations will show here." }); return; }
        var ul = el("ul", "cr-activity");
        list.forEach(function (a) {
          var li = el("li", "cr-activity__item cr-activity__item--" + a.type);
          var href = CUI.linkFor(a.link);
          var text = href ? el("a", null, a.text) : el("span", null, a.text);
          if (href) text.href = href;
          li.appendChild(text);
          var time = el("time", "cr-activity__time", CUI.relative(a.at));
          time.dateTime = a.at;
          time.title = ui.formatDate(a.at);
          li.appendChild(time);
          ul.appendChild(li);
        });
        box.appendChild(ul);
      });
    });
  }

  ExamApp.shell.init("dashboard").then(function (ctx) {
    token = ctx.session.token;
    document.getElementById("assurance-notice").hidden = ctx.session.assurance !== "mock-unverified";
    renderProfile(ctx.profile);
    var flash = CUI.takeFlash();
    if (flash) ui.showAlert(alertEl, { tone: flash.tone || "info", title: flash.title, message: flash.message, focus: false });
    start();
  }).catch(function (err) {
    ui.showAlert(alertEl, { title: "Unable to load your profile", message: ui.errorMessage(err), focus: false });
    var s = ExamApp.auth.getSession();
    if (s) { token = s.token; start(); }
  });
})(window.ExamApp);
