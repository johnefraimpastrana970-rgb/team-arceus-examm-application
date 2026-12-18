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
    imports:          '<path d="M12 3v11M7 9l5 5 5-5"/><path d="M4 15v5h16v-5"/>',
    classMasterlists: '<rect x="3" y="4" width="8" height="7"/><rect x="13" y="4" width="8" height="7"/><path d="M3 15h18M3 19h12"/>',
    activity:         '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
    logout:           '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
    profile:          '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    collapse:         '<path d="M15 6l-6 6 6 6"/>',
    burger:           '<path d="M4 7h16M4 12h16M4 17h16"/>',
    key:              '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>',
    font:             '<path d="M4 20 10 4h2l6 16M7 14h8"/>',
    admins:           '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><circle cx="12" cy="10" r="2.5"/><path d="M8.5 16c.8-1.8 2-2.7 3.5-2.7s2.7.9 3.5 2.7"/>',
    academic:         '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c1.8 1.6 3.8 2.4 6 2.4s4.2-.8 6-2.4v-5"/>',
    classes:          '<rect x="3" y="5" width="18" height="12"/><path d="M8 21h8M12 17v4"/>',
    exams:            '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13l2 2 4-4"/>',
    monitoring:       '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
    incidents:        '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
    backups:          '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
    health:           '<path d="M3 12h4l2-6 4 12 2-6h6"/><path d="M4 4h16v16H4z"/>',
    security:         '<rect x="5" y="11" width="14" height="10"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    requests:         '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    settings:         '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    reports:          '<path d="M4 20V4M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
    search:           '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    bell:             '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    bolt:             '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  };

  /* Sidebar. Items with "soon" are planned modules: shown, but not links.
     Admin Profile and Notifications live in the header only (no duplicates). */
  var NAV = [
    { group: "Overview", items: [{ key: "dashboard", label: "Command Center" }] },
    { group: "Institution", items: [
      { key: "masterlist", label: "Student Masterlist" },
      { key: "teachers", label: "Teacher Masterlist" },
      { key: "imports", label: "Masterlist Imports" },
      { key: "admins", label: "Administrative Roles" },
    ] },
    { group: "Academic Oversight", items: [
      { key: "academic", label: "Academic Oversight" },
      { key: "classes", label: "Class Management" },
      { key: "classMasterlists", label: "Class Masterlists" },
    ] },
    { group: "Examination Oversight", items: [
      { key: "exams", label: "Examination Control" },
      { key: "monitoring", label: "Live Monitoring" },
    ] },
    { group: "Security & Operations", items: [
      { key: "security", label: "Security Center" },
      { key: "activity", label: "Audit & Activity Log" },
      { key: "incidents", label: "Error & Incident Center" },
      { key: "health", label: "System Health" },
      { key: "backups", label: "Backup & Recovery" },
    ] },
    { group: "Administration", items: [
      { key: "requests", label: "Appeal Management" },
      { key: "settings", label: "System Configuration" },
      { key: "reports", label: "Reports & Analytics" },
    ] },
  ];

  /* Built modules (have a route), for breadcrumbs and global search. */
  function builtPages() {
    var out = [];
    NAV.forEach(function (g) { g.items.forEach(function (it) { if (!it.soon && routes[it.key]) out.push({ key: it.key, label: it.label, group: g.group, href: routes[it.key] }); }); });
    return out;
  }

  var QUICK_ACTIONS = [
    { label: "Add a student", href: function () { return routes.masterlist + "?action=add"; } },
    { label: "Import student masterlist", href: function () { return routes.imports + "?kind=student"; } },
    { label: "Add a teacher", href: function () { return routes.teachers + "?action=add"; } },
    { label: "Import teacher masterlist", href: function () { return routes.imports + "?kind=teacher"; } },
    { label: "Manage academic assignments", href: function () { return routes.academic; } },
    { label: "Review appeals", href: function () { return routes.requests; } },
    { label: "View audit & activity log", href: function () { return routes.activity; } },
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
          '<div class="crest crest--sm"><img class="crest__img" src="' + acfg.imageBase + 'engineering-logo.png" alt="" width="40" height="40"></div>' +
          '<div class="app-header__titles">' +
            '<span class="app-header__eyebrow">ICCT Engineering · Central Management</span>' +
            '<span class="app-header__title">Super Admin</span>' +
          '</div><span class="visually-hidden">— Admin dashboard</span></a>' +
        '<div class="app-header__actions a-header-actions">' +
          '<button class="a-hbtn a-hbtn--search" type="button" data-search aria-keyshortcuts="/ Control+K" title="Search (/ or Ctrl+K)">' +
            icon("search", "a-hbtn__icon") + '<span class="a-hbtn__label">Search</span><kbd class="a-hbtn__kbd" aria-hidden="true">/</kbd></button>' +
          '<span class="a-header-status" data-status></span>' +
          '<div class="menu a-hmenu" data-dropdown="quick">' +
            '<button class="a-hbtn" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="quick-menu" title="Quick actions">' +
              icon("bolt", "a-hbtn__icon") + '<span class="a-hbtn__label">Quick actions</span></button>' +
            '<div class="menu__panel" id="quick-menu" hidden><ul class="menu__list" role="menu" aria-label="Quick actions">' +
              QUICK_ACTIONS.map(function (q) { return '<li role="none"><a class="menu__item" role="menuitem" href="' + esc(q.href()) + '"><span>' + esc(q.label) + "</span></a></li>"; }).join("") +
            "</ul></div></div>" +
          '<div class="menu a-hmenu" data-dropdown="notifications">' +
            '<button class="a-hbtn a-bell" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="notif-panel" title="Notifications">' +
              icon("bell", "a-hbtn__icon") + '<span class="visually-hidden">Notifications</span>' +
              '<span class="a-bell__count" data-notif-count hidden></span></button>' +
            '<div class="menu__panel a-notif" id="notif-panel" hidden data-notif-panel></div></div>' +
          '<div class="app-header__user"><span class="visually-hidden">Signed in as</span>' +
            '<span class="app-header__user-id">' + esc(session.adminId) + "</span>" +
            '<span class="app-header__user-email">' + esc(session.maskedEmail || "") + "</span></div>" +
          '<div class="menu" data-menu="account">' +
            '<button class="menu__button" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="account-menu">' +
              icon("profile") + '<span class="menu__button-label">Account</span>' +
              '<svg class="menu__chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button>' +
            '<div class="menu__panel" id="account-menu" hidden>' +
              '<p class="menu__who"><span>Signed in as</span><strong>' + esc(session.adminId) + '</strong><span data-who-name></span></p>' +
              '<ul class="menu__list" role="menu" aria-label="Account menu">' +
                '<li role="none"><button class="menu__item" role="menuitem" type="button" data-change-password>' + icon("key") + "<span>Change password</span></button></li>" +
                '<li role="none"><button class="menu__item" role="menuitem" type="button" data-admins>' + icon("profile") + "<span>Super Admins</span></button></li>" +
                '<li role="none"><button class="menu__item" role="menuitem" type="button" data-display>' + icon("font") + "<span>Display &amp; font</span></button></li>" +
                '<li role="none"><button class="menu__item menu__item--danger" role="menuitem" type="button" data-logout>' + icon("logout") + "<span>Log out</span></button></li>" +
              "</ul></div></div></div></div>";
  }

  function wireMenu(root) {
    var menu = root.querySelector('[data-menu="account"]'), button = menu.querySelector(".menu__button"), panel = menu.querySelector(".menu__panel");
    function close(ret) { if (panel.hidden) return; panel.hidden = true; button.setAttribute("aria-expanded", "false"); menu.classList.remove("is-open"); if (ret) button.focus(); }
    function open() { panel.hidden = false; button.setAttribute("aria-expanded", "true"); menu.classList.add("is-open"); panel.querySelector(".menu__item").focus(); }
    button.addEventListener("click", function () { if (panel.hidden) open(); else close(false); });
    button.addEventListener("keydown", function (e) { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); open(); } });
    panel.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.preventDefault(); close(true); } else if (e.key === "Tab") close(false); });
    document.addEventListener("click", function (e) { if (!menu.contains(e.target)) close(false); });
    panel.querySelector("[data-logout]").addEventListener("click", logout);
    panel.querySelector("[data-change-password]").addEventListener("click", function () { close(false); changePasswordDialog(); });
    panel.querySelector("[data-admins]").addEventListener("click", function () { close(false); adminsDialog(); });
    panel.querySelector("[data-display]").addEventListener("click", function () { close(false); T.displayDialog(); });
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
          body.appendChild(h("p", { class: "text-muted" }, "Every active Super Admin has full access. Add or turn off accounts in Administrative Roles. Send another Super Admin a password-reset link if needed; their current password remains active until they finish the reset."));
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
        }, function (err) { if (isAuthError(err)) { ExamApp.adminAuth.signOut(err); return NEVER; } throw err; });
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
        if (it.soon || !routes[it.key]) {
          html += '<li><span class="side-nav__link t-nav-soon" aria-disabled="true" title="' + esc(it.label) + " — planned (" + esc(it.soon || "later") + ')">' +
            icon(it.key, "side-nav__icon") + '<span class="side-nav__text">' + esc(it.label) + '</span><span class="t-soon">Soon</span>' +
            '<span class="visually-hidden"> (planned, ' + esc(it.soon || "later") + ")</span></span></li>";
          return;
        }
        html += '<li><a class="side-nav__link" href="' + routes[it.key] + '" title="' + esc(it.label) + '"' + (it.key === page ? ' aria-current="page"' : "") + ">" +
          icon(it.key, "side-nav__icon") + '<span class="side-nav__text">' + esc(it.label) + "</span></a></li>";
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
    var main = document.querySelector(".app-main");
    if (!main) return;
    var here = null;
    builtPages().forEach(function (p) { if (p.key === page) here = p; });
    var trail = [{ label: "Central Management", href: routes.dashboard }];
    if (here && page !== "dashboard") trail.push({ label: here.group });
    trail.push({ label: here ? here.label : document.title.split(" · ")[0] });
    var top = h("div", { class: "a-page-top" }, [ExamApp.adminUI ? ExamApp.adminUI.breadcrumbs(trail) : null]);
    if (page !== "dashboard") {
      top.appendChild(h("nav", { class: "return-nav", "aria-label": "Return" }, h("a", { class: "btn btn--ghost btn--sm return-nav__link", href: routes.dashboard }, "‹ Return to Command Center")));
    }
    main.insertBefore(top, main.firstChild);
  }

  /* ---- header dropdowns (quick actions, notifications) -------------------- */
  function wireDropdown(menu, onOpen) {
    var button = menu.querySelector("button"), panel = menu.querySelector(".menu__panel");
    function close(ret) { if (panel.hidden) return; panel.hidden = true; button.setAttribute("aria-expanded", "false"); menu.classList.remove("is-open"); if (ret) button.focus(); }
    function open() {
      panel.hidden = false; button.setAttribute("aria-expanded", "true"); menu.classList.add("is-open");
      if (onOpen) onOpen(panel);
      var first = panel.querySelector(".menu__item, button, a"); if (first) first.focus();
    }
    button.addEventListener("click", function () { if (panel.hidden) open(); else close(false); });
    panel.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.preventDefault(); close(true); } });
    document.addEventListener("click", function (e) { if (!menu.contains(e.target)) close(false); });
    return { close: close };
  }

  /* ---- notifications (hidden while the database has no notifications) ------ */
  function wireNotifications(root, token) {
    var menu = root.querySelector('[data-dropdown="notifications"]');
    var ops = ExamApp.adminOpsApi, U = ExamApp.adminUI;
    if (!menu) return;
    if (!ops || !U || ops.mode() !== "live") { menu.hidden = true; return; }
    var countEl = menu.querySelector("[data-notif-count]");
    function setCount(n) { countEl.hidden = !n; countEl.textContent = n > 9 ? "9+" : String(n); menu.querySelector("button").setAttribute("aria-label", "Notifications" + (n ? ", " + n + " unread" : "")); }
    function refreshCount() {
      return ops.listNotifications(token).then(function (r) { menu.hidden = false; setCount(r.unread); }, function (err) {
        if (err && err.code === "MIGRATION_REQUIRED") { menu.hidden = true; clearInterval(timer); }   // not switched on yet
      });
    }

    function render(panel) {
      panel.innerHTML = "";
      var head = h("div", { class: "a-notif__head" }, h("strong", null, "Notifications"));
      var list = h("ul", { class: "a-notif__list" });
      var markAll = T.btn("Mark all read", { onClick: function () {
        ops.markAllNotificationsRead(token).then(function () { render(panel); refreshCount(); });
      } });
      panel.appendChild(head);
      panel.appendChild(list);
      list.appendChild(h("li", { class: "a-notif__empty text-muted" }, "Loading…"));
      ops.listNotifications(token).then(function (r) {
        list.innerHTML = "";
        setCount(r.unread);
        if (r.overdue) list.appendChild(h("li", null, h("a", { class: "a-notif__item a-notif__item--overdue", href: routes.requests + "?view=overdue" },
          h("span", { class: "a-notif__title" }, r.overdue + (r.overdue === 1 ? " appeal is" : " appeals are") + " overdue"))));
        if (!r.items.length) { list.appendChild(h("li", { class: "a-notif__empty text-muted" }, "No notifications.")); return; }
        r.items.forEach(function (n) {
          var item = h(n.href ? "a" : "button", { type: n.href ? null : "button", href: n.href || null, class: "a-notif__item" + (n.read ? "" : " is-unread") }, [
            h("span", { class: "a-notif__row" }, [n.severity === "info" ? null : U.severityChip(n.severity), h("span", { class: "a-notif__source" }, n.source),
              h("time", { class: "a-notif__time", datetime: n.at, title: ui.formatDate(n.at) }, T.relative(n.at))]),
            h("span", { class: "a-notif__title" }, [n.title, n.read ? null : h("span", { class: "visually-hidden" }, " (unread)")]),
            h("span", { class: "a-notif__text" }, n.text),
          ]);
          item.addEventListener("click", function (e) {
            var go = n.href && !(e.ctrlKey || e.metaKey || e.shiftKey);
            if (n.read) return;
            if (go) e.preventDefault();                    // save "read" first, then open it
            ops.markNotificationRead(token, n.id).then(function () { item.classList.remove("is-unread"); if (!go) refreshCount(); }, function () {})
              .then(function () { if (go) location.href = n.href; });
          });
          list.appendChild(h("li", null, item));
        });
        if (r.unread) panel.appendChild(h("div", { class: "a-notif__foot" }, markAll));
      }, function (err) { list.innerHTML = ""; list.appendChild(h("li", { class: "a-notif__empty" }, ui.errorMessage(err))); });
    }
    wireDropdown(menu, render);
    menu.hidden = true;                                    // shown after the first answer
    var timer = setInterval(function () { if (document.visibilityState === "visible" && menu.querySelector(".menu__panel").hidden) refreshCount(); }, 60000);
    refreshCount();
  }

  /* ---- backend status: a REAL check of this browser's connection --------- */
  var STATUS_SLOW_MS = 1500, STATUS_EVERY_MS = 60000;
  function setStatus(state, ms) {
    var box = document.querySelector("[data-status]"), U = ExamApp.adminUI;
    if (!box || !U) return;
    var label = state === "ok" || state === "slow" ? "Backend · " + ms + " ms" : state === "down" ? "Backend unreachable" : "Backend · checking";
    box.innerHTML = "";
    box.appendChild(U.statusPill(state, label,
      "Measured from this browser: time for the Super Admin profile check (Supabase Auth + database). This is not full system monitoring."));
  }
  function checkBackend(token) {
    var t0 = performance.now();
    return api.getProfile(token).then(function (p) {
      var ms = Math.round(performance.now() - t0);
      setStatus(ms > STATUS_SLOW_MS ? "slow" : "ok", ms);
      return p;
    }, function (err) {
      if (!isAuthError(err)) setStatus("down");
      throw err;
    });
  }
  function watchBackend(token) {
    setInterval(function () {
      if (document.visibilityState !== "visible") return;
      checkBackend(token).catch(function (err) { if (isAuthError(err)) ExamApp.adminAuth.signOut(err); });
    }, STATUS_EVERY_MS);
  }

  /* ---- global search ------------------------------------------------------ */
  function wireSearch(root, token) {
    var btn = root.querySelector("[data-search]");
    if (!btn) return;
    if (!ExamApp.adminSearch) { btn.hidden = true; return; }
    function open() { if (!document.querySelector("dialog[open]")) ExamApp.adminSearch.open(builtPages(), caller(token), token); }
    btn.addEventListener("click", open);
    document.addEventListener("keydown", function (e) {
      var t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if ((e.key === "k" || e.key === "K") && (e.ctrlKey || e.metaKey)) { e.preventDefault(); open(); }
      else if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); open(); }
    });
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
        if (isAuthError(err)) { ExamApp.adminAuth.signOut(err); return NEVER; }
        throw err;
      });
    };
  }

  function init(page) {
    var session = ExamApp.adminAuth.requireSession();
    if (!session) return NEVER;
    var header = document.querySelector("[data-app-header]");
    var shell = header && header.closest(".app-shell");
    if (header) {
      renderHeader(header, page, session); wireMenu(header);
      var quick = header.querySelector('[data-dropdown="quick"]');
      if (quick) wireDropdown(quick);
      wireNotifications(header, session.token);
      wireSearch(header, session.token);
      setStatus("unknown");
    }
    if (shell) renderSidebar(shell, page);
    renderReturnNav(page);
    return checkBackend(session.token).then(function (profile) {
      // Server profile must be a Super Admin (route guard, deny by default).
      if (ExamApp.guard && !ExamApp.guard.admit("admin", profile)) return NEVER;
      var n = document.querySelector("[data-who-name]");
      if (n) n.textContent = profile.fullName;
      watchBackend(session.token);
      document.documentElement.removeAttribute("data-auth-pending");
      return { session: session, profile: profile, token: session.token, call: caller(session.token) };
    }, function (err) {
      if (isAuthError(err)) { ExamApp.adminAuth.signOut(err); return NEVER; }
      document.documentElement.removeAttribute("data-auth-pending");
      throw err;
    });
  }

  /* Region with busy / error / retry state (admin version of teacherUI.loadRegion). */
  function loadRegion(box, title, fn) {
    ui.renderState(box, { tone: "busy", title: title, text: "One moment…" });
    return Promise.resolve().then(function () { return fn(box); }).catch(function (err) {
      if (isAuthError(err)) { ExamApp.adminAuth.signOut(err); return; }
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
      if (isAuthError(err)) return ExamApp.adminAuth.signOut(err);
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
