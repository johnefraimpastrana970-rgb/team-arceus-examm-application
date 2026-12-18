/* ==========================================================================
   TEACHER ACCESS — app shell: header, Teacher Portal sidebar, account menu.

   Reuses the Student Portal's shell STYLES (app-header, side-nav, menu in
   ../student access/css/app.css) but not its script, so the student shell
   (js/components/app-shell.js) is untouched.

   Usage:  ExamApp.teacherShell.init("dashboard").then(function (ctx) {
             ctx.session  // local session plus optional tab-scoped Supabase identity
             ctx.profile  // from teacherApi.getProfile — server-checked role,
                          // status and permissions
           });

   • Sidebar: every portal module, grouped. Modules not built yet are shown
     disabled ("Soon") instead of linking to a missing page.
   • Account menu: who is signed in + Log out (nothing the sidebar holds).
   • Page stays hidden (html[data-auth-pending]) until the server confirms
     the session; an ended session or inactive account goes to sign-in.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var tcfg = ExamApp.teacherConfig;
  var routes = tcfg.routes;
  var api = ExamApp.teacherApi;
  var esc = ExamApp.teacherUI.esc;
  var COLLAPSE_KEY = "icct-exam.teacher-sidebar";

  var ICONS = {
    dashboard:     '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    notifications: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4Z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    subjects:      '<path d="M4 5h11a3 3 0 0 1 3 3v12H7a3 3 0 0 1-3-3Z"/><path d="M4 17a3 3 0 0 1 3-3h11"/>',
    classes:       '<rect x="3" y="4" width="8" height="7"/><rect x="13" y="4" width="8" height="7"/><rect x="3" y="13" width="8" height="7"/><rect x="13" y="13" width="8" height="7"/>',
    schedules:     '<rect x="3" y="5" width="18" height="16"/><path d="M3 10h18M8 3v4M16 3v4M8 14h3v3H8z"/>',
    students:      '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.6 3.6-5.5 6.5-5.5s5.5 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.7.8 2.9 2.5 3.5 5.2"/>',
    announcements: '<path d="M4 10v4h3l6 4V6L7 10H4Z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>',
    exams:         '<rect x="5" y="3" width="14" height="18"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    examPosts:     '<path d="M14 3H6v18h12V7Z"/><path d="M14 3v4h4"/><path d="M9 13h3v3"/><path d="M12 13l-3 3"/><rect x="13" y="15" width="4" height="4" rx="1"/>',
    uploads:       '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>',
    grades:        '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    monitoring:    '<path d="M2 12h4l3-7 4 14 3-7h6"/>',
    violations:    '<path d="M12 3 3 19h18Z"/><path d="M12 10v4M12 16.5v.5"/>',
    font:          '<path d="M4 20 10 4h2l6 16M7 14h8"/>',
    reports:       '<path d="M5 3h10l4 4v14H5Z"/><path d="M9 17v-4M12 17V10M15 17v-6"/>',
    appeals:       '<path d="M4 5h16v11H9l-5 4Z"/><path d="M12 8v3M12 13.5v.5"/>',
    studentAppeals: '<path d="M4 4h16v10H9l-5 4Z"/><circle cx="12" cy="8" r="1.6"/><path d="M9 12c.6-1.3 1.7-2 3-2s2.4.7 3 2"/>',
    activity:      '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
    logout:        '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
    profile:       '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    collapse:      '<path d="M15 6l-6 6 6 6"/>',
    burger:        '<path d="M4 7h16M4 12h16M4 17h16"/>',
  };

  var NAV = [
    { group: "Overview", items: [
      { key: "dashboard",     label: "Dashboard" },
      { key: "notifications", label: "Notifications" },
    ] },
    { group: "Academic", items: [
      { key: "subjects",      label: "My Subjects" },
      { key: "classes",       label: "Classes" },
      { key: "schedules",     label: "Schedules" },
      { key: "students",      label: "Student Directory" },
      { key: "announcements", label: "Announcements" },
    ] },
    { group: "Examinations", items: [
      { key: "exams",         label: "Examination Center" },
      { key: "monitoring",    label: "Live Monitoring" },
      { key: "violations",    label: "Violation Monitoring" },
      { key: "examPosts",     label: "Post an Exam" },
      { key: "uploads",       label: "Upload Center" },
      { key: "grades",        label: "Grades & Results" },
      { key: "reports",       label: "Reports" },
    ] },
    { group: "Support", items: [
      { key: "studentAppeals", label: "Student Appeals" },
      { key: "appeals",       label: "My Appeals" },
      { key: "activity",      label: "Activity History" },
    ] },
  ];

  function icon(name, cls) {
    return '<svg class="' + (cls || "menu__icon") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + "</svg>";
  }

  function built(key) { return tcfg.builtPages.indexOf(key) !== -1; }

  /* ---- header -------------------------------------------------------------- */

  function renderHeader(el, page, session) {
    var profileRoute = routes.profile || "profile.html";
    el.innerHTML =
      '<div class="app-header__inner">' +
        '<button class="app-header__nav-toggle" type="button" aria-controls="side-nav" aria-expanded="false" data-nav-toggle>' +
          icon("burger", "app-header__nav-icon") + '<span class="visually-hidden">Open navigation</span></button>' +
        '<a class="app-header__brand" href="' + routes.dashboard + '"' + (page === "dashboard" ? ' aria-current="page"' : "") + ">" +
          '<div class="crest crest--sm"><img class="crest__img" src="' + tcfg.imageBase + 'engineering-logo.png" alt="" width="40" height="40"></div>' +
          '<div class="app-header__titles">' +
            '<span class="app-header__eyebrow">ICCT Engineering · Teacher Portal</span>' +
            '<span class="app-header__title">Online Examination</span>' +
          "</div><span class=\"visually-hidden\">— Teacher dashboard</span></a>" +
        '<div class="app-header__actions">' +
          '<div class="app-header__user"><span class="visually-hidden">Signed in as</span>' +
            '<span class="app-header__user-id">' + esc(session.employeeId) + "</span>" +
            '<span class="app-header__user-email">' + esc(session.maskedEmail || "") + "</span></div>" +
          '<div class="menu" data-menu>' +
            '<button class="menu__button" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="account-menu">' +
              icon("profile") + '<span class="menu__button-label">Account</span>' +
              '<svg class="menu__chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button>' +
            '<div class="menu__panel" id="account-menu" hidden>' +
              '<p class="menu__who"><span>Signed in as</span><strong data-who>' + esc(session.employeeId) + "</strong><span data-who-dept></span></p>" +
              '<ul class="menu__list" role="menu" aria-label="Account menu">' +
                '<li role="none"><a class="menu__item" role="menuitem" href="' + profileRoute + '">' + icon("profile") + "<span>Profile viewer</span></a></li>" +
                '<li role="none"><button class="menu__item" role="menuitem" type="button" data-display>' + icon("font") + "<span>Display &amp; font</span></button></li>" +
                '<li role="none"><button class="menu__item menu__item--danger" role="menuitem" type="button" data-logout>' + icon("logout") + "<span>Log out</span></button></li>" +
              "</ul></div></div></div></div>";
  }

  function wireMenu(root) {
    var menu = root.querySelector("[data-menu]");
    var button = menu.querySelector(".menu__button");
    var panel = menu.querySelector(".menu__panel");
    var items = function () { return Array.prototype.slice.call(panel.querySelectorAll(".menu__item")); };
    function open(i) {
      panel.hidden = false; button.setAttribute("aria-expanded", "true"); menu.classList.add("is-open");
      if (typeof i === "number") { var l = items(); l[(i + l.length) % l.length].focus(); }
    }
    function close(ret) {
      if (panel.hidden) return;
      panel.hidden = true; button.setAttribute("aria-expanded", "false"); menu.classList.remove("is-open");
      if (ret) button.focus();
    }
    button.addEventListener("click", function () { if (panel.hidden) open(0); else close(false); });
    button.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); open(0); }
      if (e.key === "ArrowUp") { e.preventDefault(); open(-1); }
    });
    panel.addEventListener("keydown", function (e) {
      var l = items(), i = l.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); l[(i + 1) % l.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); l[(i - 1 + l.length) % l.length].focus(); }
      else if (e.key === "Escape") { e.preventDefault(); close(true); }
      else if (e.key === "Tab") { close(false); }
    });
    document.addEventListener("click", function (e) { if (!menu.contains(e.target)) close(false); });
    panel.querySelector("[data-logout]").addEventListener("click", logout);
    panel.querySelector("[data-display]").addEventListener("click", function () { close(false); ExamApp.teacherUI.displayDialog(); });
  }

  /* ---- sidebar --------------------------------------------------------------- */

  function isCollapsed() { try { return localStorage.getItem(COLLAPSE_KEY) === "collapsed"; } catch (e) { return false; } }

  function renderSidebar(shell, page) {
    var nav = document.createElement("nav");
    nav.className = "side-nav";
    nav.id = "side-nav";
    nav.setAttribute("aria-label", "Teacher portal");
    var html = '<div class="side-nav__head"><p class="side-nav__label">Teacher portal</p>' +
      '<button class="side-nav__collapse" type="button" data-collapse aria-controls="side-nav">' +
      icon("collapse", "side-nav__collapse-icon") + '<span class="visually-hidden" data-collapse-label></span></button></div>';
    NAV.forEach(function (g) {
      html += '<p class="t-nav-group">' + g.group + '</p><ul class="side-nav__list">';
      g.items.forEach(function (it) {
        var inner = icon(it.key, "side-nav__icon") + '<span class="side-nav__text">' + it.label + "</span>";
        if (built(it.key)) {
          html += '<li><a class="side-nav__link" href="' + routes[it.key] + '" title="' + it.label + '"' +
            (it.key === page ? ' aria-current="page"' : "") + ">" + inner +
            (it.key === "notifications" ? '<span class="side-nav__badge" data-unread hidden></span>' : "") + "</a></li>";
        } else {
          html += '<li><span class="side-nav__link t-nav-soon" aria-disabled="true" title="' + it.label + ' — not available yet">' +
            inner + '<span class="t-soon">Soon</span><span class="visually-hidden"> (not available yet)</span></span></li>';
        }
      });
      html += "</ul>";
    });
    nav.innerHTML = html;

    var scrim = document.createElement("div");
    scrim.className = "side-nav__scrim";
    scrim.hidden = true;
    var header = shell.querySelector("[data-app-header]");
    shell.insertBefore(nav, header.nextSibling);
    shell.appendChild(scrim);
    shell.classList.add("app-shell--nav");
    if (isCollapsed()) shell.classList.add("app-shell--collapsed");
    wireSidebar(shell, nav, scrim);
  }

  function wireSidebar(shell, nav, scrim) {
    var toggle = shell.querySelector("[data-nav-toggle]");
    var collapseBtn = nav.querySelector("[data-collapse]");
    var collapseLabel = nav.querySelector("[data-collapse-label]");
    var mq = window.matchMedia("(max-width: 960px)");

    function syncCollapse() {
      var c = shell.classList.contains("app-shell--collapsed");
      collapseBtn.setAttribute("aria-expanded", String(!c));
      collapseLabel.textContent = collapseBtn.title = c ? "Expand sidebar" : "Collapse sidebar";
    }
    collapseBtn.addEventListener("click", function () {
      var c = shell.classList.toggle("app-shell--collapsed");
      try { localStorage.setItem(COLLAPSE_KEY, c ? "collapsed" : "expanded"); } catch (e) { /* per page */ }
      syncCollapse();
    });
    syncCollapse();

    function links() { return Array.prototype.slice.call(nav.querySelectorAll("a.side-nav__link")); }
    function openDrawer() {
      shell.classList.add("app-shell--drawer-open"); scrim.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      toggle.querySelector(".visually-hidden").textContent = "Close navigation";
      var first = nav.querySelector('[aria-current="page"]') || links()[0];
      if (first) first.focus();
    }
    function closeDrawer(ret) {
      if (!shell.classList.contains("app-shell--drawer-open")) return;
      shell.classList.remove("app-shell--drawer-open"); scrim.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      toggle.querySelector(".visually-hidden").textContent = "Open navigation";
      if (ret) toggle.focus();
    }
    toggle.addEventListener("click", function () {
      if (shell.classList.contains("app-shell--drawer-open")) closeDrawer(true); else openDrawer();
    });
    scrim.addEventListener("click", function () { closeDrawer(true); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && shell.classList.contains("app-shell--drawer-open")) closeDrawer(true);
    });
    nav.addEventListener("keydown", function (e) {
      if (e.key !== "Tab" || !shell.classList.contains("app-shell--drawer-open")) return;
      var l = links(), first = l[0], last = l[l.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); toggle.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); closeDrawer(true); }
    });
    var onChange = function () { if (!mq.matches) closeDrawer(false); };
    if (mq.addEventListener) mq.addEventListener("change", onChange); else mq.addListener(onChange);
  }

  function refreshUnread(token) {
    var badge = document.querySelector("[data-unread]");
    if (!badge) return;
    api.getUnreadCount(token).then(function (r) {
      badge.textContent = r.unread > 99 ? "99+" : String(r.unread);
      badge.hidden = !r.unread;
      badge.closest("a").setAttribute("aria-label", "Notifications" + (r.unread ? ", " + r.unread + " unread" : ""));
    }).catch(function () { badge.hidden = true; });
  }

  /* ---- Return to Dashboard bar --------------------------------------------- */

  function renderReturnNav(page) {
    if (page === "dashboard") return;
    var main = document.querySelector(".app-main");
    if (!main || main.querySelector("[data-return-nav]")) return;
    var nav = document.createElement("nav");
    nav.className = "return-nav";
    nav.setAttribute("aria-label", "Return");
    nav.setAttribute("data-return-nav", "");
    nav.innerHTML = '<a class="btn btn--ghost btn--sm return-nav__link" href="' + routes.dashboard + '">' +
      '<svg class="return-nav__icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      "<span>Return to Dashboard</span></a>";
    main.insertBefore(nav, main.firstChild);
  }

  /* ---- session ----------------------------------------------------------------- */

  function logout() {
    var s = ExamApp.teacherAuth.getSession();
    var done = function () { ExamApp.teacherAuth.signOut(); };
    if (!s) return done();
    return api.endSession(s.token).then(done, done);
  }

  function init(page) {
    var session = ExamApp.teacherAuth.requireSession();
    if (!session) return new Promise(function () {});   // redirecting

    var header = document.querySelector("[data-app-header]");
    var shell = header && header.closest(".app-shell");
    if (header) { renderHeader(header, page, session); wireMenu(header); }
    if (shell) { renderSidebar(shell, page); refreshUnread(session.token); }
    renderReturnNav(page);

    return api.getProfile(session.token).then(function (profile) {
      // Server profile must be an active teacher (route guard, deny by default).
      if (ExamApp.guard && !ExamApp.guard.admit("teacher", profile)) return new Promise(function () {});
      var dept = document.querySelector("[data-who-dept]");
      if (dept) dept.textContent = profile.fullName;
      document.documentElement.removeAttribute("data-auth-pending");
      return { session: session, profile: profile };
    }, function (err) {
      if (ExamApp.teacherAuth.isAuthError(err)) {
        ExamApp.teacherAuth.signOut(err);
        return new Promise(function () {});
      }
      document.documentElement.removeAttribute("data-auth-pending");
      throw err;
    });
  }

  ExamApp.teacherShell = Object.freeze({
    init: init,
    logout: logout,
    refreshUnread: function () { var s = ExamApp.teacherAuth.getSession(); if (s) refreshUnread(s.token); },
  });
})(window.ExamApp);
