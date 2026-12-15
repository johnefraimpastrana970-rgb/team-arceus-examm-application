/* ==========================================================================
   Class page controller — class.html?id=<classId>#stream|classwork|people|info

   Tabs follow the WAI-ARIA tabs pattern (arrow keys, Home/End) and are kept
   in the URL hash. Each tab loads on first open; errors show per tab with
   a retry. Data comes from ExamApp.classroom.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var C = ExamApp.classroom;
  var CUI = ExamApp.classroomUI;
  var ui = ExamApp.ui;
  var el = CUI.el;
  var routes = ExamApp.config.routes;

  var TABS = ["stream", "classwork", "people", "about"];
  var classId = new URLSearchParams(window.location.search).get("id");
  var alertEl = document.getElementById("page-alert");
  var stateBox = document.querySelector('[data-region="class-state"]');
  var classRoot = document.querySelector("[data-class]");
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));

  var token = null;
  var cls = null;              // ClassDetail
  var loaded = {};             // tab -> true once rendered
  var classwork = null;        // cached exam list
  var filter = "all";

  function region(name) { return document.querySelector('[data-region="' + name + '"]'); }

  function failed(box, err, retry, unavailableText) {
    if (err && err.code === "FEATURE_UNAVAILABLE") {
      ui.renderState(box, { tone: "info", title: "Not available yet", text: unavailableText || "This part of the class is not connected to the database yet." });
      return;
    }
    ui.renderState(box, { tone: "error", title: "Unable to load", text: ui.errorMessage(err) });
    var b = el("button", "btn btn--ghost btn--sm cr-retry", "Try again");
    b.type = "button";
    b.addEventListener("click", retry);
    box.appendChild(b);
  }

  function viewExam(examId, trigger) {
    CUI.openExam(token, examId, { showClassLink: false }, trigger);
  }

  /* ---- page-level states ------------------------------------------------- */

  function showState(opts, actions) {
    classRoot.hidden = true;
    ui.renderState(stateBox, opts);
    if (actions && actions.length) {
      var row = el("div", "form-actions");
      actions.forEach(function (a) { row.appendChild(a); });
      stateBox.appendChild(row);
    }
  }

  function linkBtn(label, href, primary) {
    var a = el("a", "btn btn--sm " + (primary ? "btn--primary" : "btn--ghost"), label);
    a.href = href;
    return a;
  }

  function notMember(err) {
    var join = el("button", "btn btn--primary btn--sm", "Join with a class code");
    join.type = "button";
    join.addEventListener("click", function () {
      CUI.openJoin(token, { onJoined: function (s) { if (s.id === classId) start(); } }, join);
    });
    if (ExamApp.securityLog) ExamApp.securityLog.record("permission.denied", { env: "student", reason: err.code === "NOT_ENROLLED" ? "class" : "resource", code: err.code });
    var title = err.code === "NOT_ENROLLED" ? "You are not in this class" : "Class not found";
    showState({ tone: err.code === "NOT_ENROLLED" ? "warning" : "error", title: title, text: err.message },
      [err.code === "NOT_ENROLLED" ? join : null, linkBtn("Back to My Classes", routes.classes)].filter(Boolean));
  }

  /* ---- hero -------------------------------------------------------------- */

  function renderHero() {
    var hero = region("hero");
    hero.innerHTML = "";
    var b = CUI.banner(cls, { large: true });
    var text = el("div", "cr-hero__text");
    var badges = el("div", "cr-hero__badges");
    if (cls.demo) badges.appendChild(CUI.demoBadge());
    if (cls.membership.archived) badges.appendChild(el("span", "badge", "Archived"));
    text.appendChild(badges);
    var h = el("h1", "cr-hero__title", cls.title);
    h.tabIndex = -1;
    text.appendChild(h);
    text.appendChild(el("p", "cr-hero__sub", cls.subjectCode + " · " + cls.section));
    if (cls.tagline) text.appendChild(el("p", "cr-hero__tagline", cls.tagline));
    text.appendChild(el("p", "cr-hero__inst", cls.instructor.name));
    b.appendChild(text);
    hero.appendChild(b);

    if (cls.membership.archived) {
      var note = el("div", "notice cut-frame cr-hero__note");
      var p = el("p");
      p.appendChild(el("strong", null, "This class is archived. "));
      p.appendChild(document.createTextNode("It is hidden from My Classes and its exams are not in Upcoming Examinations. "));
      var r = el("button", "link-btn", "Restore class");
      r.type = "button";
      r.addEventListener("click", function () { setArchived(false, r); });
      p.appendChild(r);
      note.appendChild(p);
      hero.appendChild(note);
    }

    // Live classes do not send the join code to students (only the teacher can reveal it).
    document.querySelector("[data-class-code]").textContent = cls.code || "Ask your instructor";
    document.querySelector("[data-copy-code]").hidden = !cls.code;
    document.title = cls.title + " · ICCT Engineering Online Examination";
  }

  /* ---- tabs -------------------------------------------------------------- */

  function tabFromHash() {
    var t = (window.location.hash || "").replace("#", "");
    if (t === "info") t = "about";            // old links
    return TABS.indexOf(t) !== -1 ? t : "stream";
  }

  function selectTab(name, focusTab) {
    tabs.forEach(function (t) {
      var on = t.dataset.tab === name;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
      if (on && focusTab) t.focus();
    });
    if (!loaded[name]) LOAD[name]();
  }

  function goTab(name, focusTab) {
    if (tabFromHash() !== name) history.replaceState(null, "", "#" + name);
    selectTab(name, focusTab);
  }

  tabs.forEach(function (t, i) {
    t.addEventListener("click", function () { goTab(t.dataset.tab, false); });
    t.addEventListener("keydown", function (e) {
      var j = null;
      if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
      else if (e.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = tabs.length - 1;
      if (j === null) return;
      e.preventDefault();
      goTab(tabs[j].dataset.tab, true);
    });
  });

  window.addEventListener("hashchange", function () { if (cls) selectTab(tabFromHash(), false); });

  document.querySelectorAll("[data-goto-tab]").forEach(function (b) {
    b.addEventListener("click", function () {
      goTab(b.dataset.gotoTab, true);
    });
  });

  /* ---- data per tab ------------------------------------------------------- */

  function getClasswork() {
    if (!classwork) {
      classwork = C.getClasswork(token, classId).catch(function (err) { classwork = null; throw err; });
    }
    return classwork;
  }

  var LOAD = {
    stream: function () {
      var feed = region("stream"), side = region("stream-upcoming");
      ui.renderState(feed, { tone: "busy", title: "Loading stream", text: "One moment…" });
      ui.renderState(side, { tone: "busy", title: "Loading", text: "" });

      C.getStream(token, classId).then(function (posts) {
        loaded.stream = true;
        feed.innerHTML = "";
        if (!posts.length) { ui.renderState(feed, { tone: "info", title: "No posts yet", text: "Announcements from your instructor will appear here." }); return; }
        var ul = el("ul", "cr-feed");
        posts.forEach(function (p) { ul.appendChild(CUI.postItem(p, { onViewExam: viewExam })); });
        feed.appendChild(ul);
      }).catch(function (err) {
        failed(feed, err, LOAD.stream, "Class announcements are not available yet. This class's examinations are under Classwork.");
      });

      getClasswork().then(function (list) {
        side.innerHTML = "";
        var next = list.filter(function (x) { return x.status === "available" || x.status === "in-progress" || x.status === "upcoming"; }).slice(0, 3);
        if (!next.length) { side.appendChild(el("p", "text-muted", "No examinations due soon.")); return; }
        var ul = el("ul", "cr-mini-list");
        next.forEach(function (x) {
          var li = el("li");
          var b = el("button", "cr-mini-list__btn");
          b.type = "button";
          b.appendChild(el("span", "cr-mini-list__when",
            (x.status === "upcoming" ? "Opens " + CUI.relative(x.availableAt) : "Due " + CUI.relative(x.deadline))));
          b.appendChild(el("span", "cr-mini-list__title", x.title));
          b.addEventListener("click", function () { viewExam(x.id, b); });
          li.appendChild(b);
          ul.appendChild(li);
        });
        side.appendChild(ul);
      }).catch(function (err) {
        side.innerHTML = "";
        side.appendChild(el("p", "text-muted", ui.errorMessage(err)));
      });
    },

    classwork: function () {
      var box = region("classwork");
      ui.renderState(box, { tone: "busy", title: "Loading classwork", text: "One moment…" });
      getClasswork().then(function () { loaded.classwork = true; renderClasswork(); })
        .catch(function (err) { failed(box, err, LOAD.classwork); });
    },

    people: function () {
      var box = region("people");
      ui.renderState(box, { tone: "busy", title: "Loading people", text: "One moment…" });
      C.getPeople(token, classId).then(function (p) {
        loaded.people = true;
        renderPeople(box, p);
      }).catch(function (err) { failed(box, err, LOAD.people, "The class member list is not available yet."); });
    },

    about: function () {
      loaded.about = true;
      renderInfo();
    },
  };

  /* ---- classwork ---------------------------------------------------------- */

  var GROUPS = [
    { key: "open",      title: "Open now",  match: function (x) { return x.status === "available" || x.status === "in-progress"; } },
    { key: "upcoming",  title: "Upcoming",  match: function (x) { return x.status === "upcoming"; } },
    { key: "completed", title: "Completed", match: function (x) { return x.status === "submitted" || x.status === "released" || x.status === "expired"; } },
  ];

  function renderClasswork() {
    var box = region("classwork");
    getClasswork().then(function (list) {
      box.innerHTML = "";
      if (!list.length) { ui.renderState(box, { tone: "info", title: "No examinations yet", text: "Your instructor has not posted any examinations." }); return; }
      var shown = 0;
      GROUPS.forEach(function (g) {
        if (filter !== "all" && filter !== g.key) return;
        var items = list.filter(g.match);
        if (g.key === "completed") items.reverse();         // most recent first
        if (!items.length) return;
        shown += items.length;
        var h = el("h3", "cr-group-title", g.title);
        h.appendChild(el("span", "cr-group-title__count", String(items.length)));
        box.appendChild(h);
        var grid = el("div", "cr-exam-grid");
        items.forEach(function (x) { grid.appendChild(CUI.examCard(x, { onView: function (ex, btn) { viewExam(ex.id, btn); } })); });
        box.appendChild(grid);
      });
      if (!shown) {
        var label = { open: "open", upcoming: "upcoming", completed: "completed" }[filter];
        ui.renderState(box, { tone: "info", title: "No " + label + " examinations", text: "Choose another filter to see the rest of the classwork." });
      }
    });
  }

  document.querySelectorAll("[data-filter]").forEach(function (b) {
    b.addEventListener("click", function () {
      filter = b.dataset.filter;
      document.querySelectorAll("[data-filter]").forEach(function (o) { o.setAttribute("aria-pressed", String(o === b)); });
      if (loaded.classwork) renderClasswork();
    });
  });

  /* ---- people ------------------------------------------------------------- */

  function initials(name) {
    var parts = name.replace(",", "").split(/\s+/).filter(Boolean);
    return ((parts[0] || "")[0] || "") + ((parts[1] || "")[0] || "");
  }

  function person(name, sub, tag) {
    var li = el("li", "cr-person");
    var av = el("span", "cr-avatar", initials(name).toUpperCase());
    av.setAttribute("aria-hidden", "true");
    li.appendChild(av);
    var t = el("div", "cr-person__text");
    var n = el("p", "cr-person__name", name);
    if (tag) n.appendChild(el("span", "badge badge--info cr-person__tag", tag));
    t.appendChild(n);
    if (sub) t.appendChild(el("p", "cr-person__sub", sub));
    li.appendChild(t);
    return li;
  }

  function renderPeople(box, p) {
    box.innerHTML = "";

    var teach = el("section", "cr-people-section");
    var th = el("h3", "cr-people-title", "Instructor");
    teach.appendChild(th);
    p.instructors.forEach(function (i) {
      var card = el("div", "cr-instructor cut-frame");
      var ul = el("ul", "cr-people-list");
      ul.appendChild(person(i.name, [i.role, i.department].filter(Boolean).join(" · ")));
      card.appendChild(ul);
      if (i.email || i.officeHours) {
        var kv = el("dl", "cr-exam__meta");
        if (i.email) {
          kv.appendChild(el("dt", null, "E-mail"));
          var dd = el("dd");
          var mail = el("a", null, i.email);
          mail.href = "mailto:" + i.email;
          dd.appendChild(mail);
          kv.appendChild(dd);
        }
        if (i.officeHours) {
          kv.appendChild(el("dt", null, "Consultation"));
          kv.appendChild(el("dd", null, i.officeHours));
        }
        card.appendChild(kv);
      }
      teach.appendChild(card);
    });
    box.appendChild(teach);

    var studs = el("section", "cr-people-section");
    var sh = el("h3", "cr-people-title", "Students");
    sh.appendChild(el("span", "cr-group-title__count", String(p.total)));
    studs.appendChild(sh);
    if (cls.demo) studs.appendChild(el("p", "text-muted cr-people-note", "Classmates in this demo class are fictional sample accounts."));
    var list = el("ul", "cr-people-list cr-people-list--cols");
    p.students.forEach(function (s) { list.appendChild(person(s.name, s.isYou ? s.studentId : null, s.isYou ? "You" : null)); });
    studs.appendChild(list);
    box.appendChild(studs);

    var mem = el("section", "cr-people-section");
    mem.appendChild(el("h3", "cr-people-title", "Your membership"));
    var kv = el("dl", "kv cut-frame");
    [["Role", cls.membership.role || "Student"], ["Joined", cls.membership.joinedAt ? ui.formatDate(cls.membership.joinedAt) : "—"], ["Joined via", cls.membership.via || "—"],
     ["Status", cls.membership.archived ? "Archived (hidden from My Classes)" : "Active"], ["Class size", p.total + " students"]]
      .forEach(function (r) { kv.appendChild(el("dt", null, r[0])); kv.appendChild(el("dd", null, r[1])); });
    mem.appendChild(kv);
    box.appendChild(mem);
  }

  /* ---- class info --------------------------------------------------------- */

  function renderInfo() {
    var box = region("about");
    box.innerHTML = "";
    var grid = el("div", "cr-info-grid");

    var card = el("section", "card cut-frame");
    card.appendChild(el("h3", "card__title", "Course details"));
    var kv = el("dl", "kv cut-frame");
    function row(k, v) { kv.appendChild(el("dt", null, k)); var dd = el("dd"); if (typeof v === "string") dd.textContent = v; else dd.appendChild(v); kv.appendChild(dd); }
    row("Course title", cls.title);
    row("Subject code", cls.subjectCode);
    if (cls.code) {
      var codeWrap = el("span", "cr-inline");
      codeWrap.appendChild(el("code", "cr-code cr-code--sm", cls.code));
      var copy = el("button", "link-btn", "Copy");
      copy.type = "button";
      copy.setAttribute("aria-label", "Copy class code " + cls.code);
      copy.addEventListener("click", function () { copyCode(copy); });
      codeWrap.appendChild(copy);
      row("Class code", codeWrap);
    } else {
      row("Class code", "Ask your instructor");
    }
    row("Instructor", cls.instructor.name);
    row("Section", cls.section);
    if (cls.units) row("Units", String(cls.units));
    row("Term", cls.term);
    if (cls.schedule) row("Schedule", cls.schedule);
    if (cls.room) row("Room", cls.room);
    card.appendChild(kv);
    if (cls.description) {
      card.appendChild(el("h3", "section-title cr-info-desc-title", "Course description"));
      card.appendChild(el("p", "cr-info-desc", cls.description));
    }
    if (cls.demo) {
      var n = el("div", "notice notice--mock cut-frame cr-info-demo");
      n.innerHTML = '<p><span class="badge badge--mock">Demo class</span> Sample content for testing. Announcements, exams, dates and classmates are not real.</p>';
      card.appendChild(n);
    }
    grid.appendChild(card);

    // Archive / leave are not part of the live database yet.
    if (cls.live) {
      box.appendChild(grid);
      return;
    }

    var actions = el("section", "card cut-frame");
    actions.appendChild(el("h3", "card__title", "Manage membership"));
    actions.appendChild(el("p", "text-muted", cls.membership.archived
      ? "Restore the class to show it in My Classes and make its examinations available to you again."
      : "Archive hides the class from My Classes without leaving it. Leaving removes it from your account; you can rejoin with the class code."));
    var row2 = el("div", "form-actions");
    var arch = el("button", "btn btn--ghost btn--sm", cls.membership.archived ? "Restore class" : "Archive class");
    arch.type = "button";
    arch.addEventListener("click", function () { setArchived(!cls.membership.archived, arch); });
    var leave = el("button", "btn btn--danger btn--sm", "Leave class");
    leave.type = "button";
    leave.addEventListener("click", function () { leaveClass(leave); });
    row2.appendChild(arch);
    row2.appendChild(leave);
    actions.appendChild(row2);
    grid.appendChild(actions);

    box.appendChild(grid);
  }

  /* ---- actions ------------------------------------------------------------ */

  function copyCode(trigger) {
    var status = document.querySelector(".cr-copy-status");
    function done(ok) {
      var msg = ok ? "Class code copied." : "Copy failed — select the code and copy it manually.";
      status.textContent = msg;
      if (trigger && trigger.textContent !== "Copy code") {
        var old = trigger.textContent;
        trigger.textContent = ok ? "Copied" : "Copy failed";
        setTimeout(function () { trigger.textContent = old; }, 1600);
      }
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(cls.code).then(function () { done(true); }, function () { done(false); });
    } else {
      var ta = document.createElement("textarea");
      ta.value = cls.code;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      done(ok);
    }
  }

  document.querySelector("[data-copy-code]").addEventListener("click", function (e) { copyCode(e.currentTarget); });

  function setArchived(archived, btn) {
    ui.setBusy(btn, true, archived ? "Archiving" : "Restoring");
    C.setClassArchived(token, classId, archived).then(function () {
      return C.getClass(token, classId);
    }).then(function (detail) {
      cls = detail;
      renderHero();
      loaded.people = false;
      renderInfo();
      ui.showAlert(alertEl, { tone: "success", title: archived ? "Class archived" : "Class restored",
        message: archived ? cls.title + " moved to Archived Classes." : cls.title + " is back in My Classes.", focus: false });
    }).catch(function (err) {
      if (btn.isConnected) ui.setBusy(btn, false);
      ui.showAlert(alertEl, { title: "Unable to update the class", message: ui.errorMessage(err) });
    });
  }

  function leaveClass(btn) {
    CUI.confirm({
      title: "Leave " + cls.title + "?",
      text: "The class is removed from your dashboard and its exams disappear from your lists. You can rejoin later with the class code " + cls.code + ".",
      confirmLabel: "Leave class",
      danger: true,
    }, btn).then(function (yes) {
      if (!yes) return;
      ui.setBusy(btn, true, "Leaving");
      C.leaveClass(token, classId).then(function (r) {
        CUI.setFlash({ tone: "success", title: "You left " + r.title,
          message: "To rejoin, choose Join class and enter the code " + r.code + "." });
        window.location.href = routes.classes;
      }).catch(function (err) {
        ui.setBusy(btn, false);
        ui.showAlert(alertEl, { title: "Unable to leave the class", message: ui.errorMessage(err) });
      });
    });
  }

  /* ---- start -------------------------------------------------------------- */

  function start() {
    loaded = {};
    classwork = null;
    showState({ tone: "busy", title: "Opening class", text: "Loading class details…" });
    C.getClass(token, classId).then(function (detail) {
      cls = detail;
      stateBox.innerHTML = "";
      classRoot.hidden = false;
      renderHero();
      selectTab(tabFromHash(), false);
    }).catch(function (err) {
      if (err && (err.code === "NOT_ENROLLED" || err.code === "CLASS_NOT_FOUND")) { notMember(err); return; }
      var retry = el("button", "btn btn--primary btn--sm", "Try again");
      retry.type = "button";
      retry.addEventListener("click", start);
      showState({ tone: "error", title: "Unable to open the class", text: ui.errorMessage(err) },
        [retry, linkBtn("Back to My Classes", routes.classes)]);
    });
  }

  function begin(sessionToken) {
    token = sessionToken;
    if (!classId) {
      showState({ tone: "info", title: "No class selected", text: "Open a class from My Classes." },
        [linkBtn("Go to My Classes", routes.classes, true)]);
      return;
    }
    start();
  }

  ExamApp.shell.init("classes").then(function (ctx) {
    begin(ctx.session.token);
  }).catch(function (err) {
    ui.showAlert(alertEl, { title: "Unable to load your profile", message: ui.errorMessage(err), focus: false });
    var s = ExamApp.auth.getSession();
    if (s) begin(s.token);
  });
})(window.ExamApp);
