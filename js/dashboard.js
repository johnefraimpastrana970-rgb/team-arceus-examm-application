/* ==========================================================================
   Dashboard controller — Student Panel home.

   Profile summary, in-progress attempt, exam counts, exams open now,
   recent results, upcoming exams, notifications, recent announcements,
   my classes and activity.
   Each region loads independently with its own loading placeholder /
   empty / error state.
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
    CUI.skeleton(box, { label: title + "…", count: name === "recent" ? 2 : 3 });
    fn(box).catch(function (err) {
      if (err && err.code === "FEATURE_UNAVAILABLE") {
        ui.renderState(box, { tone: "info", title: "Not available yet", text: "This panel is not connected to the database yet." });
        return;
      }
      ui.renderState(box, { tone: "error", title: "Unable to load", text: ui.errorMessage(err) });
      var b = el("button", "btn btn--ghost btn--sm cr-retry", "Try again");
      b.type = "button";
      b.addEventListener("click", function () { load(name, title, fn); });
      box.appendChild(b);
    });
  }

  function setStat(k, v) { document.querySelector('[data-stat="' + k + '"]').textContent = v; }

  /* One compact row: meta line, title (optional link), optional right side. */
  function miniItem(kind, meta, title, href, side) {
    var li = el("li", "cr-mini__item cr-mini__item--" + kind);
    var main = el("div", "cr-mini__main");
    main.appendChild(el("p", "cr-mini__meta", meta));
    var t = el("p", "cr-mini__title");
    if (href) { var a = el("a", null, title); a.href = href; t.appendChild(a); } else t.textContent = title;
    main.appendChild(t);
    li.appendChild(main);
    if (side) { var s = el("div", "cr-mini__side"); s.appendChild(side); li.appendChild(s); }
    return li;
  }

  function renderAvailable(box, list) {
    var open = list.filter(function (x) { return x.status === "available"; })
      .sort(function (a, b) { return Date.parse(a.deadline) - Date.parse(b.deadline); });
    box.innerHTML = "";
    if (!open.length) { ui.renderState(box, { tone: "info", title: "No examinations open right now", text: "When an examination opens for one of your classes, it will appear here." }); return; }
    var ul = el("ul", "cr-mini");
    open.slice(0, 4).forEach(function (x) {
      var side = null;
      if (x.canStart) {
        side = el("a", "btn btn--primary btn--sm", x.hasSubmission ? "Retake" : "Take");
        side.href = CUI.examTakeUrl(x.id);
        side.setAttribute("aria-label", (x.hasSubmission ? "Retake " : "Take ") + x.title);
      }
      ul.appendChild(miniItem("open", x.subjectCode + " · " + CUI.whenLine(x), x.title, CUI.classUrl(x.classId, "classwork"), side));
    });
    box.appendChild(ul);
  }

  function renderResults(box, r) {
    box.innerHTML = "";
    if (!r.released.length) {
      var n = r.pending.length;
      ui.renderState(box, { tone: "info", title: "No released results yet",
        text: n ? n + " submitted examination" + (n === 1 ? " is" : "s are") + " awaiting release by the instructor." : "Scores appear here once your instructor releases them." });
      return;
    }
    var ul = el("ul", "cr-mini");
    r.released.slice(0, 3).forEach(function (x) {
      var score = el("span", "cr-mini__score", x.score + " / " + x.total);
      score.title = x.percentage + "%";
      score.setAttribute("aria-label", "Score " + x.score + " out of " + x.total + ", " + x.percentage + " percent");
      ul.appendChild(miniItem("result", x.subjectCode + " · " + x.percentage + "% · released " + CUI.relative(x.releasedAt || x.completedAt), x.title, null, score));
    });
    box.appendChild(ul);
  }

  function renderClasses(box, list) {
    box.innerHTML = "";
    if (!list.length) {
      ui.renderState(box, { tone: "info", title: "No classes yet", text: "Join a class with the code from your instructor to see its examinations." });
      return;
    }
    var ul = el("ul", "cr-mini");
    list.slice(0, 4).forEach(function (c) {
      var next = c.nextExam
        ? (c.nextExam.status === "upcoming" ? "Next exam opens " + CUI.relative(c.nextExam.availableAt) : c.openExamCount + " open exam" + (c.openExamCount === 1 ? "" : "s"))
        : "No open examinations";
      ul.appendChild(miniItem("class", c.subjectCode + " · " + c.section + " · " + next, c.title, CUI.classUrl(c.id)));
    });
    box.appendChild(ul);
  }

  function renderProfile(p) {
    var first = (p.fullName || "").split(" ")[0];
    document.querySelector("[data-first-name]").textContent = first ? ", " + first : "";
    var vals = { studentId: p.studentId, program: p.program, yearLevel: p.yearLevel ? "Year " + p.yearLevel : "—",
      section: p.section || "—", academicYear: p.academicYear || "—", semester: p.semester || "—" };
    Object.keys(vals).forEach(function (k) { document.querySelector('[data-p="' + k + '"]').textContent = vals[k]; });
  }

  function start() {
    var exams = C.listExams(token, { scope: "all" });
    var firstUpcoming = exams;

    load("upcoming-exams", "Loading upcoming exams", function (box) {
      // Built from the student's own examinations (the live database has no calendar feed).
      var p = firstUpcoming || C.listExams(token, { scope: "all" });
      firstUpcoming = null;
      return p.then(function (all) {
        var now = Date.now(), until = now + 14 * 864e5;
        var list = all.filter(function (x) {
          var t = Date.parse(x.availableAt);
          return x.status === "upcoming" && t >= now && t <= until;
        }).sort(function (a, b) { return Date.parse(a.availableAt) - Date.parse(b.availableAt); })
          .slice(0, 6)
          .map(function (x) {
            return { id: "exam-" + x.id, type: "exam-opens", title: x.title, start: x.availableAt, examId: x.id, classId: x.classId };
          });
        box.innerHTML = "";
        if (!list.length) { ui.renderState(box, { tone: "info", title: "No upcoming exams in the next two weeks", text: "Scheduled examinations will appear here." }); return; }
        var ul = el("ul", "cr-agenda");
        list.forEach(function (e) { ul.appendChild(CUI.eventItem(e)); });
        box.appendChild(ul);
      });
    });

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
    /* First load reuses the request above; "Try again" asks the server afresh. */
    var firstExams = exams;
    load("available", "Loading open examinations", function (box) {
      var p = firstExams || C.listExams(token, { scope: "all" });
      firstExams = null;
      return p.then(function (list) { renderAvailable(box, list); });
    });

    var classes = C.listClasses(token, { archived: false });
    classes.then(function (l) { setStat("classes", l.length); }).catch(function () { setStat("classes", "–"); });
    var firstClasses = classes;
    load("classes", "Loading classes", function (box) {
      var p = firstClasses || C.listClasses(token, { archived: false });
      firstClasses = null;
      return p.then(function (l) { renderClasses(box, l); });
    });

    load("results", "Loading results", function (box) {
      return C.listResults(token).then(function (r) { renderResults(box, r); });
    });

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
