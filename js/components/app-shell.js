/* ==========================================================================
   App shell — shared header, Student Panel sidebar and account menu for
   every signed-in page.

   Markup on the page:  <div class="app-shell">
                          <header class="app-header" data-app-header></header>
                          <main class="app-main">…</main>
                        </div>
   Usage:               ExamApp.shell.init("calendar").then(function (ctx) {
                          ctx.session  // from sessionStorage
                          ctx.profile  // from api.getProfile (server-checked)
                        });
                        ExamApp.shell.init("exam", { chrome: "none" })  // exam page: session check only

   • Sidebar (main navigation): the ten Student Panel pages. Collapsible on
     desktop (remembered on this device), a slide-out drawer on small screens.
   • Header account menu: Profile, Log out. Vault appears only when enabled.
     Help articles open from Help & Appeals (sidebar).
   • "Return to Dashboard" bar at the top of <main> on every page except the
     dashboard (vault sub-pages also get "Back to Vault overview").

   The page stays hidden (html[data-auth-pending]) until the server confirms
   the session. An invalid/ended session is cleared and sent to sign-in.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var routes = ExamApp.config.routes;
  var COLLAPSE_KEY = "icct-exam.sidebar";

  var ICONS = {
    dashboard:     '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    classes:       '<rect x="3" y="4" width="8" height="7"/><rect x="13" y="4" width="8" height="7"/><rect x="3" y="13" width="8" height="7"/><rect x="13" y="13" width="8" height="7"/>',
    exams:         '<rect x="5" y="3" width="14" height="18"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    answerExam:    '<rect x="3" y="8" width="18" height="10" rx="1"/><path d="M7 13h.01M10.5 13h.01M14 13h.01M17.5 13h.01"/><path d="M8 8V6a4 4 0 0 1 8 0v2"/>',
    calendar:      '<rect x="3" y="5" width="18" height="16"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    results:       '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    notifications: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4Z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    archived:      '<rect x="3" y="4" width="18" height="5"/><path d="M5 9v11h14V9M10 13h4"/>',
    profile:       '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    settings:      '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
    help:          '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7v.5M12 17v.5"/>',
    appeals:       '<path d="M4 5h16v11H9l-5 4Z"/><path d="M12 8v3M12 13.5v.5"/>',
    vault:         '<path d="M12 3 20 6v6c0 4.5-3.2 7.6-8 9-4.8-1.4-8-4.5-8-9V6Z"/><path d="M9.5 13.5a2.5 2.5 0 0 1 5 0M12 10v.01M10 16.5c.6-.8 1-1.8 1-3"/>',
    logout:        '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
    collapse:      '<path d="M15 6l-6 6 6 6"/>',
    burger:        '<path d="M4 7h16M4 12h16M4 17h16"/>',
  };

  /* Sidebar — the Student Panel pages, in order. */
  var NAV = [
    { key: "dashboard",     label: "Dashboard",       href: routes.dashboard },
    { key: "classes",       label: "My Classes",      href: routes.classes },
    { key: "exams",         label: "Examinations",    href: routes.exams },
    { key: "answerExam",    label: "Enter Exam Code", href: routes.answerExam },
    { key: "calendar",      label: "Calendar",        href: routes.calendar },
    { key: "results",       label: "My Results",      href: routes.results },
    { key: "notifications", label: "Notifications",   href: routes.notifications },
    { key: "archived",      label: "Archived Classes", href: routes.archived },
    { key: "appeals",       label: "Help & Appeals",  href: routes.appeals },
    { key: "settings",      label: "Settings",        href: routes.settings },
  ];

  /* Header account menu — only what the sidebar does not already hold. */
  var MENU = [
    { key: "profile", label: "Profile settings", href: routes.profile },
  ];
  if (ExamApp.config.vault.enabled) {
    MENU.unshift({ key: "vault", label: "Biometric Vault", href: routes.vault });
  }

  function icon(name, cls) {
    return '<svg class="' + (cls || "menu__icon") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + "</svg>";
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---- header ------------------------------------------------------------ */

  function renderHeader(el, page, session) {
    var items = MENU.map(function (it) {
      return '<li role="none"><a class="menu__item" role="menuitem" href="' + it.href + '"' +
        (it.key === page ? ' aria-current="page"' : "") + ">" + icon(it.key) + "<span>" + it.label + "</span></a></li>";
    }).join("");

    el.innerHTML =
      '<div class="app-header__inner">' +
        '<button class="app-header__nav-toggle" type="button" aria-controls="side-nav" aria-expanded="false" data-nav-toggle>' +
          icon("burger", "app-header__nav-icon") + '<span class="visually-hidden">Open navigation</span>' +
        "</button>" +
        '<a class="app-header__brand" href="' + routes.dashboard + '"' + (page === "dashboard" ? ' aria-current="page"' : "") + ">" +
          '<div class="crest crest--sm"><img class="crest__img" src="' + ExamApp.config.imageBase + 'engineering-logo.png" alt="" width="40" height="40"></div>' +
          '<div class="app-header__titles">' +
            '<span class="app-header__eyebrow">ICCT Engineering</span>' +
            '<span class="app-header__title">Online Examination</span>' +
          "</div>" +
          '<span class="visually-hidden">— Dashboard</span>' +
        "</a>" +
        '<div class="app-header__actions">' +
          '<div class="app-header__user">' +
            '<span class="visually-hidden">Signed in as</span>' +
            '<span class="app-header__user-id">' + esc(session.studentId) + "</span>" +
            '<span class="app-header__user-email">' + esc(session.maskedEmail || "") + "</span>" +
          "</div>" +
          '<div class="menu" data-menu>' +
            '<button class="menu__button" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="account-menu">' +
              icon("profile") + '<span class="menu__button-label">Account</span>' +
              '<svg class="menu__chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>' +
            "</button>" +
            '<div class="menu__panel" id="account-menu" hidden>' +
              '<p class="menu__who"><span>Signed in as</span><strong>' + esc(session.studentId) + "</strong></p>" +
              '<ul class="menu__list" role="menu" aria-label="Account menu">' + items +
                '<li class="menu__sep" role="separator"></li>' +
                '<li role="none"><button class="menu__item menu__item--danger" role="menuitem" type="button" data-logout>' + icon("logout") + "<span>Log out</span></button></li>" +
              "</ul>" +
            "</div>" +
          "</div>" +
        "</div>" +
      "</div>";
  }

  /* Menu button pattern: Enter/Space/ArrowDown open + focus first item,
     arrows move, Home/End jump, Escape closes and returns focus, Tab or
     an outside click closes. */
  function wireMenu(root) {
    var menu = root.querySelector("[data-menu]");
    var button = menu.querySelector(".menu__button");
    var panel = menu.querySelector(".menu__panel");
    var items = function () { return Array.prototype.slice.call(panel.querySelectorAll(".menu__item")); };

    function open(focusIndex) {
      panel.hidden = false;
      button.setAttribute("aria-expanded", "true");
      menu.classList.add("is-open");
      if (typeof focusIndex === "number") {
        var list = items();
        list[(focusIndex + list.length) % list.length].focus();
      }
    }

    function close(returnFocus) {
      if (panel.hidden) return;
      panel.hidden = true;
      button.setAttribute("aria-expanded", "false");
      menu.classList.remove("is-open");
      if (returnFocus) button.focus();
    }

    button.addEventListener("click", function () { if (panel.hidden) open(0); else close(false); });
    button.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); open(0); }
      if (e.key === "ArrowUp") { e.preventDefault(); open(-1); }
    });
    panel.addEventListener("keydown", function (e) {
      var list = items();
      var i = list.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); list[(i + 1) % list.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
      else if (e.key === "Home") { e.preventDefault(); list[0].focus(); }
      else if (e.key === "End") { e.preventDefault(); list[list.length - 1].focus(); }
      else if (e.key === "Escape") { e.preventDefault(); close(true); }
      else if (e.key === "Tab") { close(false); }
    });
    document.addEventListener("click", function (e) { if (!menu.contains(e.target)) close(false); });
    panel.querySelector("[data-logout]").addEventListener("click", function () { logout(); });
  }

  /* ---- sidebar ------------------------------------------------------------ */

  function isCollapsed() { try { return localStorage.getItem(COLLAPSE_KEY) === "collapsed"; } catch (e) { return false; } }

  function renderSidebar(shell, page) {
    var nav = document.createElement("nav");
    nav.className = "side-nav";
    nav.id = "side-nav";
    nav.setAttribute("aria-label", "Student panel");
    nav.innerHTML =
      '<div class="side-nav__head">' +
        '<p class="side-nav__label">Student panel</p>' +
        '<button class="side-nav__collapse" type="button" data-collapse aria-controls="side-nav">' +
          icon("collapse", "side-nav__collapse-icon") + '<span class="visually-hidden" data-collapse-label></span>' +
        "</button>" +
      "</div>" +
      '<ul class="side-nav__list">' +
        NAV.map(function (it) {
          return '<li><a class="side-nav__link" href="' + it.href + '" data-nav-key="' + it.key + '"' +
            (it.key === page || (it.key === "appeals" && page === "help") ? ' aria-current="page"' : "") + ' title="' + esc(it.label) + '">' +
            icon(it.key, "side-nav__icon") + '<span class="side-nav__text">' + esc(it.label) + "</span>" +
            (it.key === "notifications" ? '<span class="side-nav__badge" data-unread hidden></span>' : "") +
            "</a></li>";
        }).join("") +
      "</ul>";

    var scrim = document.createElement("div");
    scrim.className = "side-nav__scrim";
    scrim.hidden = true;

    var header = shell.querySelector("[data-app-header]");
    shell.insertBefore(nav, header.nextSibling);
    shell.appendChild(scrim);
    shell.classList.add("app-shell--nav");
    if (isCollapsed()) shell.classList.add("app-shell--collapsed");

    wireSidebar(shell, nav, scrim);
    return nav;
  }

  function wireSidebar(shell, nav, scrim) {
    var toggle = shell.querySelector("[data-nav-toggle]");
    var collapseBtn = nav.querySelector("[data-collapse]");
    var collapseLabel = nav.querySelector("[data-collapse-label]");
    var mq = window.matchMedia("(max-width: 960px)");

    function syncCollapse() {
      var c = shell.classList.contains("app-shell--collapsed");
      collapseBtn.setAttribute("aria-expanded", String(!c));
      collapseLabel.textContent = c ? "Expand sidebar" : "Collapse sidebar";
      collapseBtn.title = c ? "Expand sidebar" : "Collapse sidebar";
    }
    collapseBtn.addEventListener("click", function () {
      var c = shell.classList.toggle("app-shell--collapsed");
      try { localStorage.setItem(COLLAPSE_KEY, c ? "collapsed" : "expanded"); } catch (e) { /* per page */ }
      syncCollapse();
    });
    syncCollapse();

    function openDrawer() {
      shell.classList.add("app-shell--drawer-open");
      scrim.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      toggle.querySelector(".visually-hidden").textContent = "Close navigation";
      var first = nav.querySelector('[aria-current="page"]') || nav.querySelector(".side-nav__link");
      if (first) first.focus();
    }
    function closeDrawer(returnFocus) {
      if (!shell.classList.contains("app-shell--drawer-open")) return;
      shell.classList.remove("app-shell--drawer-open");
      scrim.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      toggle.querySelector(".visually-hidden").textContent = "Open navigation";
      if (returnFocus) toggle.focus();
    }
    toggle.addEventListener("click", function () {
      if (shell.classList.contains("app-shell--drawer-open")) closeDrawer(true); else openDrawer();
    });
    scrim.addEventListener("click", function () { closeDrawer(true); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && shell.classList.contains("app-shell--drawer-open")) closeDrawer(true);
    });
    // Keep keyboard focus inside the open drawer.
    nav.addEventListener("keydown", function (e) {
      if (e.key !== "Tab" || !shell.classList.contains("app-shell--drawer-open")) return;
      var links = Array.prototype.slice.call(nav.querySelectorAll(".side-nav__link"));
      var first = links[0], last = links[links.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); toggle.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); closeDrawer(true); }
    });
    var onChange = function () { if (!mq.matches) closeDrawer(false); };
    if (mq.addEventListener) mq.addEventListener("change", onChange); else mq.addListener(onChange);
  }

  /* Unread notifications badge (only when the classroom module is loaded). */
  function refreshUnread(token) {
    var badge = document.querySelector("[data-unread]");
    if (!badge || !ExamApp.classroom) return;
    ExamApp.classroom.listNotifications(token).then(function (list) {
      var n = list.filter(function (x) { return !x.read; }).length;
      badge.textContent = n > 99 ? "99+" : String(n);
      badge.hidden = !n;
      var link = badge.closest("a");
      link.setAttribute("aria-label", "Notifications" + (n ? ", " + n + " unread" : ""));
    }).catch(function () { badge.hidden = true; });
  }

  /* ---- Return to Dashboard bar ------------------------------------------- */

  var BACK_ARROW = '<svg class="return-nav__icon" viewBox="0 0 16 16" aria-hidden="true">' +
    '<path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function currentFile() {
    return (window.location.pathname.split("/").pop() || "").toLowerCase();
  }

  function renderReturnNav(page) {
    if (page === "dashboard") return;
    var main = document.querySelector(".app-main");
    if (!main || main.querySelector("[data-return-nav]")) return;

    var links = '<a class="btn btn--ghost btn--sm return-nav__link" href="' + routes.dashboard + '">' +
      BACK_ARROW + "<span>Return to Dashboard</span></a>";
    if (page === "vault" && currentFile() !== routes.vault) {
      links += '<a class="btn btn--ghost btn--sm return-nav__link" href="' + routes.vault + '">' +
        BACK_ARROW + "<span>Back to Vault overview</span></a>";
    }

    var nav = document.createElement("nav");
    nav.className = "return-nav";
    nav.setAttribute("aria-label", "Return");
    nav.setAttribute("data-return-nav", "");
    nav.innerHTML = links;
    main.insertBefore(nav, main.firstChild);
  }

  /* ---- session ------------------------------------------------------------- */

  /* Revoke the session on the server, then clear it locally. */
  function logout() {
    var session = ExamApp.auth.getSession();
    var done = function () { ExamApp.auth.signOut(); };
    if (!session) return done();
    return ExamApp.api.endSession(session.token).then(done, done);
  }

  function init(page, opts) {
    opts = opts || {};
    var session = ExamApp.auth.requireSession();
    if (!session) return new Promise(function () {});   // redirecting

    if (opts.chrome !== "none") {
      var header = document.querySelector("[data-app-header]");
      var shell = header && header.closest(".app-shell");
      if (header) {
        renderHeader(header, page, session);
        wireMenu(header);
      }
      if (shell) {
        renderSidebar(shell, page);
        refreshUnread(session.token);
        window.addEventListener("notifications:changed", function () { refreshUnread(session.token); });
      }
      renderReturnNav(page);
    }

    return ExamApp.api.getProfile(session.token).then(function (profile) {
      // Server profile must be an active student (route guard, deny by default).
      if (ExamApp.guard && !ExamApp.guard.admit("student", profile)) return new Promise(function () {});
      document.documentElement.removeAttribute("data-auth-pending");
      return { session: session, profile: profile };
    }, function (err) {
      if (ExamApp.auth.isAuthError(err)) {
        ExamApp.auth.signOut(err);
        return new Promise(function () {});
      }
      /* Not an authorization answer (network, server error): the page opens
         in a degraded mode and shows the error. Every data request it makes
         is still checked by the server with this token, and an auth error
         there signs out — so nothing is shown that the server did not
         authorize. The exam page relies on this to recover offline. */
      if (ExamApp.securityLog) ExamApp.securityLog.record("network.unverified", { env: "student", code: err && err.code });
      document.documentElement.removeAttribute("data-auth-pending");
      throw err;
    });
  }

  ExamApp.shell = Object.freeze({ init: init, logout: logout, refreshUnread: function () {
    var s = ExamApp.auth.getSession(); if (s) refreshUnread(s.token);
  } });
})(window.ExamApp);
