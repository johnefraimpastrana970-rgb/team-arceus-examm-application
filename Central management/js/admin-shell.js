/* ==========================================================================
   CENTRAL MANAGEMENT — app shell: header, sidebar, account menu, page boot.

   Reuses the shared shell STYLES (app-header, side-nav, menu) and the
   Teacher Portal's UI kit (ExamApp.teacherUI: h, btn, table, dialog…) but
   none of the teacher session code. An ended admin session answers
   ADMIN_SESSION_INVALID and sends the user back to the admin sign-in.

   Usage:  ExamApp.adminShell.page("masterlist", function (ctx) {
             ctx.call("listMasterlist", { page: 1 })   // token added for you
           });
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var acfg = ExamApp.adminConfig, routes = acfg.routes, api = ExamApp.adminApi;
  var T = ExamApp.teacherUI, ui = ExamApp.ui, esc = T.esc, h = T.h;
  var COLLAPSE_KEY = "icct-exam.admin-sidebar";

  var ICONS = {
    dashboard:        '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    masterlist:       '<path d="M5 3h14v18H5Z"/><path d="M9 7h6M9 11h6M9 15h4"/><circle cx="7" cy="7" r=".5"/><circle cx="7" cy="11" r=".5"/><circle cx="7" cy="15" r=".5"/>',
    teachers:         '<circle cx="9" cy="7" r="3.5"/><path d="M2.5 19c1-3.5 3.6-5.5 6.5-5.5s5.5 2 6.5 5.5"/><path d="M15 4h6v5h-6z"/><path d="M18 9v3"/>',
    classMasterlists: '<rect x="3" y="4" width="8" height="7"/><rect x="13" y="4" width="8" height="7"/><path d="M3 15h18M3 19h12"/>',
    activity:         '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
    logout:           '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
    profile:          '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    collapse:         '<path d="M15 6l-6 6 6 6"/>',
    burger:           '<path d="M4 7h16M4 12h16M4 17h16"/>',
    key:              '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>',
  };

  var NAV = [
    { group: "Overview", items: [{ key: "dashboard", label: "Dashboard" }] },
    { group: "Records", items: [
      { key: "masterlist", label: "Student Masterlist" },
      { key: "teachers", label: "Teacher Masterlist" },
      { key: "classMasterlists", label: "Class Masterlists" },
    ] },
    { group: "Security", items: [{ key: "activity", label: "Admin Activity" }] },
  ];

  function icon(name, cls) {
    return '<svg class="' + (cls || "menu__icon") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + "</svg>";
  }

  function renderHeader(el, page, session) {
    el.innerHTML =
      '<div class="app-header__inner">' +
        '<button class="app-header__nav-toggle" type="button" aria-controls="side-nav" aria-expanded="false" data-nav-toggle>' +
          icon("burger", "app-header__nav-icon") + '<span class="visually-hidden">Open navigation</span></button>' +
        '<a class="app-header__brand" href="' + routes.dashboard + '"' + (page === "dashboard" ? ' aria-current="page"' : "") + ">" +
          '<div class="crest crest--sm"><img class="crest__img" src="' + acfg.imageBase + 'crest-placeholder.svg" alt="" width="40" height="40"></div>' +
          '<div class="app-header__titles">' +
            '<span class="app-header__eyebrow">ICCT Engineering · Central Management</span>' +
            '<span class="app-header__title">Super Admin</span>' +
          '</div><span class="visually-hidden">— Admin dashboard</span></a>' +
        '<div class="app-header__actions">' +
          '<div class="app-header__user"><span class="visually-hidden">Signed in as</span>' +
            '<span class="app-header__user-id">' + esc(session.adminId) + "</span>" +
            '<span class="app-header__user-email">' + esc(session.maskedEmail || "") + "</span></div>" +
          '<div class="menu" data-menu>' +
            '<button class="menu__button" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="account-menu">' +
              icon("profile") + '<span class="menu__button-label">Account</span>' +
              '<svg class="menu__chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button>' +
            '<div class="menu__panel" id="account-menu" hidden>' +
              '<p class="menu__who"><span>Signed in as</span><strong>' + esc(session.adminId) + '</strong><span data-who-name></span></p>' +
              '<ul class="menu__list" role="menu" aria-label="Account menu">' +
                '<li role="none"><button class="menu__item" role="menuitem" type="button" data-change-password>' + icon("key") + "<span>Change password</span></button></li>" +
                '<li role="none"><button class="menu__item" role="menuitem" type="button" data-admins>' + icon("profile") + "<span>Super Admins</span></button></li>" +
                '<li role="none"><button class="menu__item menu__item--danger" role="menuitem" type="button" data-logout>' + icon("logout") + "<span>Log out</span></button></li>" +
              "</ul></div></div></div></div>";
  }

  function wireMenu(root) {
    var menu = root.querySelector("[data-menu]"), button = menu.querySelector(".menu__button"), panel = menu.querySelector(".menu__panel");
    function close(ret) { if (panel.hidden) return; panel.hidden = true; button.setAttribute("aria-expanded", "false"); menu.classList.remove("is-open"); if (ret) button.focus(); }
    function open() { panel.hidden = false; button.setAttribute("aria-expanded", "true"); menu.classList.add("is-open"); panel.querySelector(".menu__item").focus(); }
    button.addEventListener("click", function () { if (panel.hidden) open(); else close(false); });
    button.addEventListener("keydown", function (e) { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); open(); } });
    panel.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.preventDefault(); close(true); } else if (e.key === "Tab") close(false); });
    document.addEventListener("click", function (e) { if (!menu.contains(e.target)) close(false); });
    panel.querySelector("[data-logout]").addEventListener("click", logout);
    panel.querySelector("[data-change-password]").addEventListener("click", function () { close(false); changePasswordDialog(); });
    panel.querySelector("[data-admins]").addEventListener("click", function () { close(false); adminsDialog(); });
  }

  /* The Super Admin accounts; reset the OTHER admin's forgotten password. */
  function adminsDialog() {
    var s = ExamApp.adminAuth.getSession();
    if (!s) return;
    var body = h("div");
    var call = caller(s.token);
    T.dialog({ title: "Super Admins", eyebrow: "Account", wide: true, body: body });
    function render() {
      loadRegion(body, "Loading", function () {
        return call("listAdmins").then(function (list) {
          body.innerHTML = "";
          body.appendChild(h("p", { class: "text-muted" }, "Both accounts have full access. Send the other Super Admin a password-reset link if needed; their current password remains active until they finish the reset."));
          body.appendChild(T.table([
            { label: "Gmail", render: function (a) { return a.email + (a.isMe ? " (you)" : ""); } },
            { label: "Password", render: function (a) { return a.passwordSet ? "Set " + ui.formatDate(a.passwordSetAt) : "Not created yet"; } },
            { label: "", render: function (a) {
              if (a.isMe || !a.passwordSet) return "";
              return T.btn("Send reset link", { danger: true, onClick: function () {
                T.confirm({ title: "Email a reset link to " + a.email + "?", message: "Their current password remains active until they use the email link.", confirmLabel: "Send reset link" })
                  .then(function (yes) { if (yes) return call("resetAdminPassword", a.adminId).then(function () { T.announce("Password reset email sent to " + a.email + "."); render(); }, function (err) { T.announce(ui.errorMessage(err), "error"); }); });
              } });
            } },
          ], list, { label: "Super Admins", compact: true }));
        });
      });
    }
    render();
  }

  /* Change password (current password required; other sessions end). */
  function changePasswordDialog() {
    var s = ExamApp.adminAuth.getSession();
    if (!s) return;
    var cur = T.field({ label: "Current password", type: "password", required: true, maxlength: 128 });
    var next = T.field({ label: "New password", type: "password", required: true, maxlength: 128, hint: "At least " + acfg.passwordMinLength + " characters. A passphrase of several words is easiest to remember." });
    var again = T.field({ label: "Repeat new password", type: "password", required: true, maxlength: 128 });
    [cur, next, again].forEach(function (f) { f.input.setAttribute("autocomplete", f === cur ? "current-password" : "new-password"); });
    T.dialog({ title: "Change password", eyebrow: "Account", body: h("div", null, [cur.wrap, next.wrap, again.wrap]),
      actions: [{ label: "Cancel" }, { label: "Change password", primary: true, busyLabel: "Saving…", onClick: function () {
        if (next.input.value !== again.input.value) return Promise.reject(new ExamApp.ApiError("VALIDATION", "The new passwords do not match."));
        return api.changePassword(s.token, cur.input.value, next.input.value).then(function () {
          T.announce("Password changed. Other signed-in sessions of this account were signed out.");
        }, function (err) { if (isAuthError(err)) { ExamApp.adminAuth.signOut(); return NEVER; } throw err; });
      } }] });
  }

  function isCollapsed() { try { return localStorage.getItem(COLLAPSE_KEY) === "collapsed"; } catch (e) { return false; } }

  function renderSidebar(shell, page) {
    var nav = document.createElement("nav");
    nav.className = "side-nav"; nav.id = "side-nav";
    nav.setAttribute("aria-label", "Central Management");
    var html = '<div class="side-nav__head"><p class="side-nav__label">Central Management</p>' +
      '<button class="side-nav__collapse" type="button" data-collapse aria-controls="side-nav">' +
      icon("collapse", "side-nav__collapse-icon") + '<span class="visually-hidden" data-collapse-label></span></button></div>';
    NAV.forEach(function (g) {
      html += '<p class="t-nav-group">' + g.group + '</p><ul class="side-nav__list">';
      g.items.forEach(function (it) {
        html += '<li><a class="side-nav__link" href="' + routes[it.key] + '" title="' + it.label + '"' + (it.key === page ? ' aria-current="page"' : "") + ">" +
          icon(it.key, "side-nav__icon") + '<span class="side-nav__text">' + it.label + "</span></a></li>";
      });
      html += "</ul>";
    });
    nav.innerHTML = html;
    var scrim = document.createElement("div");
    scrim.className = "side-nav__scrim"; scrim.hidden = true;
    shell.insertBefore(nav, shell.querySelector("[data-app-header]").nextSibling);
    shell.appendChild(scrim);
    shell.classList.add("app-shell--nav");
    if (isCollapsed()) shell.classList.add("app-shell--collapsed");

    var toggle = shell.querySelector("[data-nav-toggle]"), collapseBtn = nav.querySelector("[data-collapse]"), label = nav.querySelector("[data-collapse-label]");
    function sync() { var c = shell.classList.contains("app-shell--collapsed"); collapseBtn.setAttribute("aria-expanded", String(!c)); label.textContent = collapseBtn.title = c ? "Expand sidebar" : "Collapse sidebar"; }
    collapseBtn.addEventListener("click", function () {
      var c = shell.classList.toggle("app-shell--collapsed");
      try { localStorage.setItem(COLLAPSE_KEY, c ? "collapsed" : "expanded"); } catch (e) { /* per page */ }
      sync();
    });
    sync();
    function setDrawer(open, ret) {
      shell.classList.toggle("app-shell--drawer-open", open); scrim.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.querySelector(".visually-hidden").textContent = open ? "Close navigation" : "Open navigation";
      if (open) { var f = nav.querySelector('[aria-current="page"]') || nav.querySelector("a"); if (f) f.focus(); } else if (ret) toggle.focus();
    }
    toggle.addEventListener("click", function () { setDrawer(!shell.classList.contains("app-shell--drawer-open"), true); });
    scrim.addEventListener("click", function () { setDrawer(false, true); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && shell.classList.contains("app-shell--drawer-open")) setDrawer(false, true); });
  }

  function renderReturnNav(page) {
    if (page === "dashboard") return;
    var main = document.querySelector(".app-main");
    if (!main) return;
    var nav = h("nav", { class: "return-nav", "aria-label": "Return" }, h("a", { class: "btn btn--ghost btn--sm return-nav__link", href: routes.dashboard }, "‹ Return to Dashboard"));
    main.insertBefore(nav, main.firstChild);
  }

  function isAuthError(err) { return !!err && err.code === "ADMIN_SESSION_INVALID"; }
  var NEVER = new Promise(function () {});

  function logout() {
    var s = ExamApp.adminAuth.getSession();
    var done = function () { ExamApp.adminAuth.signOut(); };
    if (!s) return done();
    return api.endSession(s.token).then(done, done);
  }

  /* Calls adminApi with the session token; an ended session signs out. */
  function caller(token) {
    return function (method) {
      var args = [token].concat(Array.prototype.slice.call(arguments, 1));
      return api[method].apply(api, args).catch(function (err) {
        if (isAuthError(err)) { ExamApp.adminAuth.signOut(); return NEVER; }
        throw err;
      });
    };
  }

  function init(page) {
    var session = ExamApp.adminAuth.requireSession();
    if (!session) return NEVER;
    var header = document.querySelector("[data-app-header]");
    var shell = header && header.closest(".app-shell");
    if (header) { renderHeader(header, page, session); wireMenu(header); }
    if (shell) renderSidebar(shell, page);
    renderReturnNav(page);
    return api.getProfile(session.token).then(function (profile) {
      var n = document.querySelector("[data-who-name]");
      if (n) n.textContent = profile.fullName;
      document.documentElement.removeAttribute("data-auth-pending");
      return { session: session, profile: profile, token: session.token, call: caller(session.token) };
    }, function (err) {
      if (isAuthError(err)) { ExamApp.adminAuth.signOut(); return NEVER; }
      document.documentElement.removeAttribute("data-auth-pending");
      throw err;
    });
  }

  /* Region with busy / error / retry state (admin version of teacherUI.loadRegion). */
  function loadRegion(box, title, fn) {
    ui.renderState(box, { tone: "busy", title: title, text: "One moment…" });
    return Promise.resolve().then(function () { return fn(box); }).catch(function (err) {
      if (isAuthError(err)) { ExamApp.adminAuth.signOut(); return; }
      var tone = err && err.code === "NOT_FOUND" ? "warning" : "error";
      ui.renderState(box, { tone: tone, title: tone === "warning" ? "Not available" : "Unable to load", text: ui.errorMessage(err) });
      box.appendChild(T.btn("Try again", { cls: "cr-retry", onClick: function () { loadRegion(box, title, fn); } }));
    });
  }

  function page(key, fn) {
    var alertEl = document.getElementById("page-alert");
    var root = document.querySelector("[data-page-root]");
    init(key).then(function (ctx) {
      ctx.alert = alertEl; ctx.root = root;
      return fn(ctx);
    }).catch(function (err) {
      if (isAuthError(err)) return ExamApp.adminAuth.signOut();
      T.showError(alertEl, err, { title: "This page could not be loaded" });
    });
  }

  /* Save a text file (CSV) in the browser. */
  function download(fileName, text, type) {
    var blob = new Blob(["﻿" + text], { type: type || "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = h("a", { href: url, download: fileName, hidden: true });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  ExamApp.adminShell = Object.freeze({ init: init, page: page, logout: logout, loadRegion: loadRegion, isAuthError: isAuthError, download: download });
})(window.ExamApp);
