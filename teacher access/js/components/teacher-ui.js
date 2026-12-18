/* ==========================================================================
   TEACHER ACCESS — shared UI helpers (built on the shared ExamApp.ui).

   Every value from the API is inserted with textContent; markup strings
   only ever contain constants or esc()-escaped values.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var rtf = typeof Intl.RelativeTimeFormat === "function" ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }) : null;

  function relative(isoStr) {
    var diff = Date.parse(isoStr) - Date.now();
    var abs = Math.abs(diff);
    var units = [["day", 864e5], ["hour", 36e5], ["minute", 6e4]];
    for (var i = 0; i < units.length; i++) {
      if (abs >= units[i][1] || units[i][0] === "minute") {
        if (!rtf) return ui.formatDate(isoStr);
        return rtf.format(Math.round(diff / units[i][1]), units[i][0]);
      }
    }
    return ui.formatDate(isoStr);
  }

  var fmtDay = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
  var fmtTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  function dayTime(isoStr) { var d = new Date(isoStr); return fmtDay.format(d) + " · " + fmtTime.format(d); }
  function timeRange(a, b) { return fmtDay.format(new Date(a)) + " · " + fmtTime.format(new Date(a)) + "–" + fmtTime.format(new Date(b)); }

  /* Content lifecycle statuses. One visual system for every module so
     draft / pending / approved / published / archived always look alike. */
  var STATUS = {
    draft:     "Draft",
    pending:   "Pending approval",
    returned:  "Returned",
    approved:  "Approved",
    scheduled: "Scheduled",
    published: "Published",
    archived:  "Archived",
    active:    "Active",
    cancelled: "Cancelled",
    inactive:  "Inactive",
    revoked:   "Revoked",
    expired:   "Expired",
    used:      "Used up",
    "needs-grading": "Needs grading",
    ready:     "Auto-graded",
    final:     "Final",
    missing:   "Missing",
    "not-yet": "Not submitted",
    submitted: "Submitted",
    "under-review": "Under review",
    "info-requested": "Needs information",
    rejected:  "Rejected",
    resolved:  "Resolved",
    enrolled:  "Enrolled",
    dropped:   "Dropped",
    open:      "Open",
    closed:    "Closed",
    unlocked:  "Answering",
    graded:    "Graded",
    "under-teacher-review": "Under teacher review",
    "awaiting-student": "Waiting for student",
    escalated: "Sent to Super Admin",
    "under-investigation": "Under investigation",
    "awaiting-teacher": "Waiting for you",
    "awaiting-admin": "Waiting for Super Admin",
    reopened:  "Reopened",
  };

  function statusChip(status) {
    var s = el("span", "t-status t-status--" + status, STATUS[status] || status);
    return s;
  }

  /* Load one page region with its own busy / error / retry state. */
  function loadRegion(box, title, fn) {
    ui.renderState(box, { tone: "busy", title: title, text: "One moment…" });
    return fn(box).catch(function (err) {
      if (ExamApp.teacherAuth.isAuthError(err)) { ExamApp.teacherAuth.signOut(err); return; }
      var tone = err && err.code === "NOT_FOUND" ? "warning" : "error";
      ui.renderState(box, { tone: tone, title: tone === "warning" ? "Not available" : "Unable to load", text: ui.errorMessage(err) });
      var b = el("button", "btn btn--ghost btn--sm cr-retry", "Try again");
      b.type = "button";
      b.addEventListener("click", function () { loadRegion(box, title, fn); });
      box.appendChild(b);
    });
  }

  function empty(box, title, text) { ui.renderState(box, { tone: "info", title: title, text: text }); }

  /* ---- element builder ------------------------------------------------------
     h("button", { class: "btn", type: "button", onclick: fn }, ["Label"])
     Strings become text nodes (never HTML).                                   */
  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k.indexOf("on") === 0 && typeof v === "function") e.addEventListener(k.slice(2), v);
      else if (k === "dataset") Object.keys(v).forEach(function (d) { e.dataset[d] = v[d]; });
      else if (k in e && typeof v !== "string") e[k] = v;
      else e.setAttribute(k, v === true ? "" : v);
    });
    append(e, kids);
    return e;
  }
  function append(e, kids) {
    (Array.isArray(kids) ? kids : kids == null ? [] : [kids]).forEach(function (c) {
      if (c == null || c === false) return;
      e.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    });
    return e;
  }

  function btn(label, opts) {
    opts = opts || {};
    var b = h("button", { type: opts.submit ? "submit" : "button", class: "btn " + (opts.primary ? "btn--primary" : opts.danger ? "btn--ghost t-btn--danger" : "btn--ghost") + (opts.small === false ? "" : " btn--sm") + (opts.cls ? " " + opts.cls : ""),
      onclick: opts.onClick, disabled: !!opts.disabled, title: opts.title, "aria-label": opts.aria }, label);
    return b;
  }

  var uid = 0;
  /* Form field: { label, type, value, options:[[v,l]], hint, required, rows, min, max, step, placeholder } */
  function field(o) {
    var id = o.id || "tf-" + (++uid);
    var input;
    if (o.type === "select") {
      input = h("select", { class: "input input--select", id: id });
      (o.options || []).forEach(function (p) { input.appendChild(h("option", { value: p[0] }, p[1])); });
      if (o.value != null) input.value = o.value;
    } else if (o.type === "textarea") {
      input = h("textarea", { class: "input input--textarea", id: id, rows: o.rows || 4, maxlength: o.maxlength, placeholder: o.placeholder });
      input.value = o.value || "";
    } else if (o.type === "checkbox") {
      input = h("input", { type: "checkbox", id: id });
      input.checked = !!o.value;
      var lab = h("label", { class: "check", for: id }, [input, h("span", null, o.label)]);
      return { wrap: h("div", { class: "field t-field--check" }, [lab, o.hint ? h("p", { class: "field__hint" }, o.hint) : null]), input: input };
    } else {
      input = h("input", { class: "input", id: id, type: o.type || "text", min: o.min, max: o.max, step: o.step, placeholder: o.placeholder, maxlength: o.maxlength, autocomplete: "off" });
      if (o.value != null) input.value = o.value;
    }
    if (o.required) input.required = true;
    input.setAttribute("aria-describedby", id + "-error" + (o.hint ? " " + id + "-hint" : ""));
    var wrap = h("div", { class: "field" + (o.cls ? " " + o.cls : "") }, [
      h("label", { class: "field__label", for: id }, o.label),
      h("div", { class: "field__glow" }, h("div", { class: "input-frame cut-frame cut-frame--sm" }, input)),
      o.hint ? h("p", { class: "field__hint", id: id + "-hint" }, o.hint) : null,
      h("p", { class: "field__error", id: id + "-error", hidden: true }),
    ]);
    return { wrap: wrap, input: input };
  }

  /* ---- dialog ------------------------------------------------------------------ */
  function dialog(o) {
    var alertBox = h("div", { class: "alert cut-frame", role: "alert", hidden: true, tabindex: "-1" });
    var title = h("h2", { class: "cr-dialog__title", tabindex: "-1" }, o.title);
    var actions = h("div", { class: "form-actions cr-dialog__actions" });
    var body = h("div", { class: "t-dialog__content" }, o.body);
    var dlg = h("dialog", { class: "cr-dialog" + (o.wide ? " cr-dialog--wide" : "") + (o.xwide ? " t-dialog--xwide" : ""), "aria-labelledby": "" }, [
      h("form", { class: "cr-dialog__body", method: "dialog", novalidate: true }, [
        h("div", { class: "cr-dialog__head" }, [o.eyebrow ? h("p", { class: "cr-dialog__eyebrow" }, o.eyebrow) : null, title, o.lead ? h("p", { class: "cr-dialog__lead text-muted" }, o.lead) : null]),
        alertBox, body, actions,
      ]),
    ]);
    title.id = "dlg-t-" + (++uid);
    dlg.setAttribute("aria-labelledby", title.id);
    var api = {
      el: dlg, body: body, alert: alertBox,
      close: function () { if (dlg.open) dlg.close(); },
      error: function (err, title2) { ui.showAlert(alertBox, { tone: "error", title: title2 || "Not saved", message: typeof err === "string" ? err : ui.errorMessage(err) }); alertBox.hidden = false; alertBox.focus(); },
      clearError: function () { alertBox.hidden = true; },
      busy: function (b, label) { var p = actions.querySelector(".btn--primary"); if (p) ui.setBusy(p, b, label); },
    };
    (o.actions || [{ label: "Close" }]).forEach(function (a) {
      actions.appendChild(btn(a.label, { primary: a.primary, danger: a.danger, small: false, onClick: function (e) {
        e.preventDefault();
        if (!a.onClick) return api.close();
        api.clearError();
        var r = a.onClick(api);
        if (r && r.then) {
          api.busy(true, a.busyLabel || "Saving…");
          r.then(function (keep) { api.busy(false); if (keep !== true) api.close(); },
            function (err) { api.busy(false); if (!handleAuth(err)) api.error(err); });
        } else if (r !== true) api.close();
      } }));
    });
    dlg.addEventListener("close", function () { dlg.remove(); if (o.onClose) o.onClose(); if (opener && opener.focus) opener.focus(); });
    var opener = document.activeElement;
    document.body.appendChild(dlg);
    dlg.showModal();
    title.focus();
    return api;
  }

  function confirmDialog(o) {
    return new Promise(function (resolve) {
      var done = false;
      dialog({ title: o.title, eyebrow: o.eyebrow || "Please confirm", body: o.message ? h("p", null, o.message) : null,
        onClose: function () { if (!done) resolve(false); },
        actions: [{ label: "Cancel" }, { label: o.confirmLabel || "Confirm", primary: true, onClick: function () { done = true; resolve(true); } }] });
    });
  }

  /* ---- tables, pager, tabs, kv ---------------------------------------------- */
  /* cols: [{ label, num, render(row) -> node|string }] */
  function table(cols, rows, opts) {
    opts = opts || {};
    var thead = h("thead", null, h("tr", null, cols.map(function (c) { return h("th", { scope: "col", class: c.num ? "num" : null }, c.label); })));
    var tbody = h("tbody", null, rows.map(function (r) {
      var tr = h("tr", { class: opts.rowClass ? opts.rowClass(r) : null });
      cols.forEach(function (c, i) {
        var v = c.render(r);
        tr.appendChild(h(i === 0 && opts.rowHeader !== false ? "th" : "td", { scope: i === 0 && opts.rowHeader !== false ? "row" : null, class: c.num ? "num" : c.cls || null }, v == null ? "—" : v));
      });
      return tr;
    }));
    return h("div", { class: "cr-table-wrap t-table-wrap", tabindex: "0", role: "region", "aria-label": opts.label || "Table" },
      h("table", { class: "cr-table t-table" + (opts.compact ? " t-table--compact" : "") }, [opts.caption ? h("caption", { class: "visually-hidden" }, opts.caption) : null, thead, tbody]));
  }

  function pager(res, go) {
    if (res.pages <= 1) return h("p", { class: "t-pager__info text-muted" }, res.total + " total");
    return h("nav", { class: "t-pager", "aria-label": "Pages" }, [
      btn("Previous", { disabled: res.page <= 1, onClick: function () { go(res.page - 1); } }),
      h("span", { class: "t-pager__info", "aria-live": "polite" }, "Page " + res.page + " of " + res.pages + " · " + res.total + " total"),
      btn("Next", { disabled: res.page >= res.pages, onClick: function () { go(res.page + 1); } }),
    ]);
  }

  /* Filter chips (aria-pressed buttons). items: [[value, label]] */
  function chips(items, value, onChange, label) {
    var box = h("div", { class: "cr-filter", role: "group", "aria-label": label || "Filter" });
    items.forEach(function (it) {
      box.appendChild(h("button", { type: "button", class: "cr-filter__btn", "aria-pressed": String(it[0] === value), onclick: function () {
        box.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-pressed", "false"); });
        this.setAttribute("aria-pressed", "true");
        onChange(it[0]);
      } }, it[1]));
    });
    return box;
  }

  function kv(pairs) {
    var dl = h("dl", { class: "kv cut-frame" });
    pairs.forEach(function (p) { if (p) { dl.appendChild(h("dt", null, p[0])); dl.appendChild(h("dd", null, p[1] == null || p[1] === "" ? "—" : p[1])); } });
    return dl;
  }

  function timeline(items) {
    return h("ol", { class: "timeline" }, items.map(function (x) {
      return h("li", { class: "timeline__item" }, [
        h("p", { class: "timeline__title" }, x.title),
        h("p", { class: "timeline__meta" }, [x.by ? x.by + " · " : "", h("time", { datetime: x.at, title: ui.formatDate(x.at) }, ui.formatDate(x.at))]),
        x.note ? h("p", { class: "timeline__note" }, x.note) : null,
      ]);
    }));
  }

  function pageHead(title, sub, actions) {
    return h("div", { class: "t-page-head" }, [
      h("div", { class: "t-page-head__text" }, [h("h1", { class: "app-main__title t-page-title", id: "page-title", tabindex: "-1" }, title), sub ? h("p", { class: "page-head__sub text-muted" }, sub) : null]),
      actions && actions.length ? h("div", { class: "t-page-head__actions" }, actions) : null,
    ]);
  }

  function section(title, kids, opts) {
    opts = opts || {};
    var id = "sec-" + (++uid);
    return h("section", { class: "cr-block t-section", "aria-labelledby": id }, [
      h("div", { class: "cr-block__head" }, [h("h2", { class: "cr-block__title", id: id }, title), opts.actions ? h("div", { class: "t-section__actions" }, opts.actions) : null]),
      kids,
    ]);
  }

  /* ---- errors + status -------------------------------------------------------- */
  function handleAuth(err) {
    if (ExamApp.adminShell && ExamApp.adminShell.isAuthError(err)) {
      ExamApp.adminAuth.signOut(err);
      return true;
    }
    if (ExamApp.teacherAuth && ExamApp.teacherAuth.isAuthError(err)) {
      ExamApp.teacherAuth.signOut(err);
      return true;
    }
    return false;
  }

  var ERROR_TITLE = {
    FORBIDDEN: "Permission required", NOT_FOUND: "Not available", VERSION_CONFLICT: "Changed somewhere else",
    SERVICE_UNAVAILABLE: "Server unavailable", TIMEOUT: "No answer from the server", VALIDATION: "Check the form",
    STORAGE_FULL: "Storage full", SCHEDULE_CONFLICT: "Schedule conflict", APPROVAL_REQUIRED: "Approval required",
  };

  function showError(alertEl, err, extra) {
    if (handleAuth(err)) return;
    var msg = ui.errorMessage(err);
    if (err && err.code === "TIMEOUT") msg += " The change may or may not have been saved — reload the page to check before trying again.";
    if (err && err.details && err.details.issues && err.details.issues.length > 1) {
      ui.showAlert(alertEl, { tone: "error", title: ERROR_TITLE[err.code] || "Not saved", message: msg, items: err.details.issues.map(function (i) { return { message: i.message }; }), focus: true });
    } else {
      ui.showAlert(alertEl, { tone: err && err.code === "NOT_FOUND" ? "warning" : "error", title: (extra && extra.title) || ERROR_TITLE[err && err.code] || "Something went wrong", message: msg, focus: true });
    }
    alertEl.hidden = false;
  }

  var live;
  function announce(msg, tone) {
    if (!live) {
      live = h("div", { class: "t-toast", role: "status", "aria-live": "polite" });
      document.body.appendChild(live);
    }
    live.textContent = "";
    live.className = "t-toast t-toast--" + (tone || "success");
    setTimeout(function () { live.textContent = msg; live.classList.add("is-shown"); }, 30);
    clearTimeout(live._t);
    live._t = setTimeout(function () { live.classList.remove("is-shown"); }, 4200);
  }

  function param(name) { try { return new URLSearchParams(window.location.search).get(name) || ""; } catch (e) { return ""; } }
  function setParam(name, v) {
    var url = new URL(window.location.href);
    if (v) url.searchParams.set(name, v); else url.searchParams.delete(name);
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }

  function bytes(n) { return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB"; }

  /* <input type="datetime-local"> value ↔ ISO */
  function toLocalInput(isoStr) {
    if (!isoStr) return "";
    var d = new Date(isoStr); if (isNaN(d)) return "";
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function fromLocalInput(v) { if (!v) return ""; var d = new Date(v); return isNaN(d) ? "" : d.toISOString(); }

  /* ---- cross-module links (one place, so every page routes the same way) ---- */
  var R = ExamApp.teacherConfig.routes;
  function q(v) { return encodeURIComponent(v); }
  var links = {
    exam: function (e) {           // the most useful page for an examination in its current state
      if ((e.status === "draft" || e.status === "returned") && !e.classArchived) return R.examEditor + "?id=" + q(e.id);
      return R.examPreview + "?id=" + q(e.id);
    },
    examPreview: function (id) { return R.examPreview + "?id=" + q(id); },
    examEditor: function (id) { return R.examEditor + "?id=" + q(id); },
    grades: function (id) { return R.grades + "?exam=" + q(id); },
    violations: function (id, studentId) { return R.violations + (id ? "?exam=" + q(id) + (studentId ? "&student=" + q(studentId) : "") : ""); },
    codes: function (id) { return R.examCodes + "?exam=" + q(id); },
    uploads: function (id) { return R.uploads + "?exam=" + q(id); },
    cls: function (id) { return R.classes + "?id=" + q(id); },
    subject: function (id) { return R.subjects + "?id=" + q(id); },
    students: function (classId) { return R.students + (classId ? "?class=" + q(classId) : ""); },
    schedules: function (classId) { return R.schedules + (classId ? "?class=" + q(classId) : ""); },
    report: function (subjectId) { return R.reports + (subjectId ? "?subject=" + q(subjectId) : ""); },
    appeal: function (ref) { return R.appeals + (ref ? "?ref=" + q(ref) : ""); },
    studentAppeal: function (ref) { return R.studentAppeals + (ref ? "?ref=" + q(ref) : ""); },
    activity: function (group) { return R.activity + (group ? "?group=" + q(group) : ""); },
    examPost: function (id) { return R.examPosts + (id ? "?id=" + q(id) : ""); },
    notification: function (n) {
      if (n.postId) return links.examPost(n.postId);
      if (n.examId) return n.type === "submission" ? links.grades(n.examId) : n.type === "approval" ? links.exam({ id: n.examId, status: /returned/i.test(n.title) ? "returned" : "x" }) : links.examPreview(n.examId);
      if (n.appealRef) return n.appealKind === "student" ? links.studentAppeal(n.appealRef) : links.appeal(n.appealRef);
      if (n.classId) return n.type === "schedule" ? links.schedules() : n.type === "announcement" ? R.announcements : links.cls(n.classId);
      if (n.type === "admin") return R.notifications + "?type=admin";
      return null;
    },
  };

  /* Notification title as a link that also marks it read. */
  function notificationTitle(n, token) {
    var href = links.notification(n);
    if (!href) return n.title;
    return h("a", { href: href, onclick: function () { if (!n.read && token) ExamApp.teacherApi.markNotificationsRead(token, [n.id]).catch(function () {}); } }, n.title);
  }

  /* Page bootstrap: shell + profile, then fn(ctx). */
  function page(key, fn) {
    var alertEl = document.getElementById("page-alert");
    var root = document.querySelector("[data-page-root]");
    ExamApp.teacherShell.init(key).then(function (ctx) {
      ctx.alert = alertEl; ctx.root = root; ctx.token = ctx.session.token;
      return fn(ctx);
    }).catch(function (err) {
      if (handleAuth(err)) return;
      showError(alertEl, err, { title: "This page could not be loaded" });
    });
  }

  /* Display & font (account menu in the Teacher Portal and Central
     Management). Same per-device preferences as the student Settings page
     (js/preferences.js); every change applies at once. */
  function displayDialog() {
    var P = ExamApp.prefs;
    if (!P) return;
    var cur = P.get();
    var uid0 = ++uid;
    function radio(name, value, checked, onChange) {
      var i = h("input", { type: "radio", name: name, value: value });
      i.checked = checked;
      i.addEventListener("change", function () { if (i.checked) onChange(value); });
      return i;
    }
    var fontBox = h("fieldset", { class: "t-display__set" }, [h("legend", { class: "field__label" }, "Font"),
      h("p", { class: "field__hint" }, "If the letters are hard to read, pick the font that is easiest for you. It changes every page on this device.")]);
    var list = h("div", { class: "font-choice" });
    (P.FONTS || []).forEach(function (f) {
      list.appendChild(h("label", { class: "font-choice__opt" }, [
        radio("dz-font-" + uid0, f.id, cur.font === f.id, function (v) { P.set("font", v); announce(f.label + " font on.", "info"); }),
        h("span", { class: "font-choice__text" }, [h("span", { class: "font-choice__name" }, f.label),
          h("span", { class: "font-choice__sample font-choice__sample--" + f.id }, "The quick brown fox 0123456789"),
          h("span", { class: "font-choice__hint" }, f.hint)]),
      ]));
    });
    fontBox.appendChild(list);
    var themeBox = h("fieldset", { class: "t-display__set" }, [h("legend", { class: "field__label" }, "Theme"),
      h("div", { class: "t-row-actions" }, [["dark", "Dark"], ["light", "Light"]].map(function (t) {
        return h("label", { class: "check" }, [radio("dz-theme-" + uid0, t[0], cur.theme === t[0], function (v) { P.set("theme", v); }), h("span", null, t[1])]);
      }))]);
    var big = field({ label: "Larger text", type: "checkbox", value: cur.textSize === "large" });
    big.input.addEventListener("change", function () { P.set("textSize", big.input.checked ? "large" : "default"); });
    var calm = field({ label: "Reduce motion (no animations)", type: "checkbox", value: cur.motion === "reduce" });
    calm.input.addEventListener("change", function () { P.set("motion", calm.input.checked ? "reduce" : "system"); });
    dialog({ title: "Display & font", eyebrow: "This device", wide: true,
      body: h("div", { class: "stack" }, [fontBox, themeBox, big.wrap, calm.wrap,
        h("p", { class: "text-muted t-cell-note" }, "Saved on this device only, for every portal opened here.")]),
      actions: [{ label: "Reset to defaults", onClick: function () { P.reset(); announce("Display reset to defaults.", "info"); } },
                { label: "Done", primary: true }] });
  }

  ExamApp.teacherUI = Object.freeze({
    el: el,
    displayDialog: displayDialog,
    esc: esc,
    relative: relative,
    dayTime: dayTime,
    timeRange: timeRange,
    STATUS: STATUS,
    statusChip: statusChip,
    loadRegion: loadRegion,
    empty: empty,
    h: h, append: append, btn: btn, field: field, dialog: dialog, confirm: confirmDialog,
    table: table, pager: pager, chips: chips, kv: kv, timeline: timeline, pageHead: pageHead, section: section,
    handleAuth: handleAuth, showError: showError, announce: announce, param: param, setParam: setParam,
    bytes: bytes, toLocalInput: toLocalInput, fromLocalInput: fromLocalInput, page: page,
    links: links, notificationTitle: notificationTitle,
  });
})(window.ExamApp);
