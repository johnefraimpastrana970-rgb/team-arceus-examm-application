/* ==========================================================================
   Academic calendar — Month, Week and Agenda views (hash: #month|#week|#agenda).
   Events come from api.getCalendarEvents(): exam openings and deadlines,
   class sessions, announcements and academic events (Demo-tagged in mock
   mode). Type filters, a selected-day list and an event details panel with
   links to the related class or examination.
   Month keyboard: arrows (±1 day / ±1 week), Home/End (week start/end),
   PageUp/PageDown (month), Enter/Space (select).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.api;
  var ui = ExamApp.ui;
  var CUI = ExamApp.classroomUI;
  var el = CUI.el;

  var VIEWS = ["month", "week", "agenda"];
  var TYPE_GROUP = { "exam-opens": "exam", "exam-due": "exam", "class": "class", "announcement": "announcement", "academic": "academic" };

  var viewBox = document.querySelector("[data-cal-view]");
  var rangeLabel = document.getElementById("cal-range");
  var dayTitle = document.getElementById("cal-day-title");
  var dayEvents = document.getElementById("cal-day-events");
  var detail = document.querySelector("[data-detail]");
  var detailBody = document.querySelector("[data-detail-body]");
  var alertEl = document.getElementById("page-alert");

  var today = startOfDay(new Date());
  var focused = today, selected = today;
  var view = "month";
  var events = [];
  var loadedKey = "";
  var token = null, loadSeq = 0;
  var shown = { exam: true, "class": true, announcement: true, academic: true };

  var fmtMonth = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
  var fmtLong = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  var fmtShort = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  var fmtWeekShort = new Intl.DateTimeFormat(undefined, { weekday: "short" });
  var fmtWeekLong = new Intl.DateTimeFormat(undefined, { weekday: "long" });
  var fmtTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function addMonths(d, n) {
    var t = new Date(d.getFullYear(), d.getMonth() + n, 1);
    var last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    return new Date(t.getFullYear(), t.getMonth(), Math.min(d.getDate(), last));
  }
  function same(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function key(d) { return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); }
  function monthStart(d) { var f = new Date(d.getFullYear(), d.getMonth(), 1); return addDays(f, -f.getDay()); }
  function weekStart(d) { return addDays(d, -d.getDay()); }

  function visible(e) { return shown[TYPE_GROUP[e.type] || "academic"]; }
  function eventsOn(d) {
    var s = d.getTime(), en = addDays(d, 1).getTime();
    return events.filter(function (e) {
      var a = Date.parse(e.start), b = e.end ? Date.parse(e.end) : a;
      return visible(e) && a < en && b >= s;
    });
  }

  function range() {
    if (view === "month") { var s = monthStart(focused); return { from: s, to: addDays(s, 42) }; }
    if (view === "week") { var w = weekStart(focused); return { from: w, to: addDays(w, 7) }; }
    return { from: focused, to: addDays(focused, 30) };
  }

  /* ---- views --------------------------------------------------------------- */

  function renderMonth(moveFocus) {
    rangeLabel.textContent = fmtMonth.format(focused);
    viewBox.innerHTML = "";
    var table = el("table", "cal__grid cal__grid--rich");
    table.setAttribute("aria-labelledby", "cal-range");
    table.setAttribute("aria-describedby", "cal-help");
    var thead = el("thead"), hr = el("tr");
    var sunday = weekStart(today);
    for (var i = 0; i < 7; i++) {
      var th = el("th");
      th.scope = "col";
      th.innerHTML = '<abbr title="' + fmtWeekLong.format(addDays(sunday, i)) + '">' + fmtWeekShort.format(addDays(sunday, i)) + "</abbr>";
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);
    var tb = el("tbody");
    var d = monthStart(focused);
    for (var w = 0; w < 6; w++) {
      var tr = el("tr");
      for (var j = 0; j < 7; j++) {
        var td = el("td");
        var b = el("button", "cal__day");
        b.type = "button";
        b.dataset.date = key(d);
        b.tabIndex = same(d, focused) ? 0 : -1;
        b.setAttribute("aria-pressed", String(same(d, selected)));
        var list = eventsOn(d);
        b.setAttribute("aria-label", fmtLong.format(d) + (same(d, today) ? ", today" : "") +
          (list.length ? ", " + list.length + (list.length === 1 ? " event" : " events") + ": " + list.map(function (e) { return e.title; }).join("; ") : ""));
        if (d.getMonth() !== focused.getMonth()) b.classList.add("is-outside");
        if (same(d, today)) { b.classList.add("is-today"); b.setAttribute("aria-current", "date"); }
        b.appendChild(el("span", "cal__num", String(d.getDate())));
        if (list.length) {
          var chips = el("span", "cal__chips");
          chips.setAttribute("aria-hidden", "true");
          list.slice(0, 2).forEach(function (e) {
            chips.appendChild(el("span", "cal__chip cal__chip--" + (CUI.EVENT_TYPES[e.type] || {}).cls, e.title.replace(/^(Opens|Due): /, "")));
          });
          if (list.length > 2) chips.appendChild(el("span", "cal__more", "+" + (list.length - 2) + " more"));
          b.appendChild(chips);
        }
        td.appendChild(b);
        tr.appendChild(td);
        d = addDays(d, 1);
      }
      tb.appendChild(tr);
    }
    table.appendChild(tb);
    viewBox.appendChild(table);
    tb.addEventListener("click", function (e) {
      var btn = e.target.closest(".cal__day");
      if (!btn) return;
      var p = btn.dataset.date.split("-");
      selectDay(new Date(+p[0], +p[1] - 1, +p[2]));
    });
    tb.addEventListener("keydown", onGridKey);
    if (moveFocus) { var f = tb.querySelector('[tabindex="0"]'); if (f) f.focus(); }
  }

  function renderWeek() {
    var s = weekStart(focused), e = addDays(s, 6);
    rangeLabel.textContent = fmtShort.format(s) + " – " + fmtShort.format(e) + ", " + e.getFullYear();
    viewBox.innerHTML = "";
    var wrap = el("div", "cal-week");
    for (var i = 0; i < 7; i++) {
      var d = addDays(s, i);
      var col = el("section", "cal-week__day" + (same(d, today) ? " is-today" : "") + (same(d, selected) ? " is-selected" : ""));
      var head = el("button", "cal-week__head");
      head.type = "button";
      head.setAttribute("aria-pressed", String(same(d, selected)));
      head.appendChild(el("span", "cal-week__dow", fmtWeekShort.format(d)));
      head.appendChild(el("span", "cal-week__date", String(d.getDate())));
      head.setAttribute("aria-label", fmtLong.format(d) + (same(d, today) ? ", today" : ""));
      (function (day) { head.addEventListener("click", function () { selectDay(day); }); })(d);
      col.appendChild(head);
      var list = eventsOn(d);
      if (!list.length) col.appendChild(el("p", "cal-week__empty", "—"));
      else {
        var ul = el("ul", "cr-agenda cr-agenda--tight");
        list.forEach(function (ev) { ul.appendChild(CUI.eventItem(ev, { onSelect: showDetail })); });
        col.appendChild(ul);
      }
      wrap.appendChild(col);
    }
    viewBox.appendChild(wrap);
  }

  function renderAgenda() {
    var r = range();
    rangeLabel.textContent = fmtShort.format(r.from) + " – " + fmtShort.format(addDays(r.to, -1)) + " · agenda";
    viewBox.innerHTML = "";
    var any = false;
    for (var d = r.from; d < r.to; d = addDays(d, 1)) {
      var list = eventsOn(d);
      if (!list.length) continue;
      any = true;
      var sec = el("section", "cal-agenda__day");
      sec.appendChild(el("h3", "cal-agenda__date" + (same(d, today) ? " is-today" : ""), fmtLong.format(d) + (same(d, today) ? " · Today" : "")));
      var ul = el("ul", "cr-agenda");
      list.forEach(function (ev) { ul.appendChild(CUI.eventItem(ev, { onSelect: showDetail })); });
      sec.appendChild(ul);
      viewBox.appendChild(sec);
    }
    if (!any) ui.renderState(viewBox, { tone: "info", title: "Nothing scheduled", text: "No events in the next 30 days for the selected types." });
  }

  function renderView(moveFocus) {
    VIEWS.forEach(function (v) {
      var b = document.querySelector('[data-view="' + v + '"]');
      b.setAttribute("aria-pressed", String(v === view));
    });
    var unit = view === "month" ? "month" : view === "week" ? "week" : "30 days";
    document.querySelector("[data-prev-label]").textContent = "Previous " + unit;
    document.querySelector("[data-next-label]").textContent = "Next " + unit;
    if (view === "month") renderMonth(moveFocus);
    else if (view === "week") renderWeek();
    else renderAgenda();
  }

  /* ---- side panels -------------------------------------------------------- */

  function renderDay() {
    dayTitle.textContent = fmtLong.format(selected);
    dayEvents.innerHTML = "";
    var list = eventsOn(selected);
    if (!list.length) {
      var empty = el("div", "cal__empty");
      empty.appendChild(el("p", null, "Nothing scheduled."));
      empty.appendChild(el("p", "text-muted", "Pick another day or turn on more event types."));
      dayEvents.appendChild(empty);
      return;
    }
    var ul = el("ul", "cr-agenda");
    list.forEach(function (e) { ul.appendChild(CUI.eventItem(e, { onSelect: showDetail })); });
    dayEvents.appendChild(ul);
  }

  function showDetail(e, trigger) {
    detailBody.innerHTML = "";
    var t = CUI.EVENT_TYPES[e.type] || { label: e.type };
    var head = el("div", "cal-detail__head");
    head.appendChild(el("span", "badge badge--info", t.label));
    if (e.demo) head.appendChild(el("span", "badge badge--mock", "Demo"));
    detailBody.appendChild(head);
    detailBody.appendChild(el("p", "cal-detail__title", e.title));
    var kv = el("dl", "kv cut-frame");
    [["When", CUI.eventWhen(e)], ["Where", e.location || "—"]].forEach(function (r) {
      kv.appendChild(el("dt", null, r[0])); kv.appendChild(el("dd", null, r[1]));
    });
    detailBody.appendChild(kv);
    if (e.description) detailBody.appendChild(el("p", "cal-detail__desc", e.description));
    var actions = el("div", "form-actions");
    if (e.examId) {
      var v = el("button", "btn btn--primary btn--sm", "View examination");
      v.type = "button";
      v.addEventListener("click", function () { CUI.openExam(token, e.examId, { showClassLink: true }, v); });
      actions.appendChild(v);
    }
    if (e.classId) {
      var a = el("a", "btn btn--ghost btn--sm", "Open class");
      a.href = CUI.eventHref(e) || CUI.classUrl(e.classId);
      actions.appendChild(a);
    }
    if (actions.childNodes.length) detailBody.appendChild(actions);
    detail.focus();
    if (trigger) detail._trigger = trigger;
  }

  /* ---- data --------------------------------------------------------------- */

  function load(moveFocus) {
    if (!token) return;
    var r = range();
    var k = view + r.from.toISOString();
    if (k === loadedKey) { renderView(moveFocus); renderDay(); return; }
    var seq = ++loadSeq;
    api.getCalendarEvents(token, r.from.toISOString(), r.to.toISOString()).then(function (list) {
      if (seq !== loadSeq) return;
      events = list || [];
      loadedKey = k;
      ui.hideAlert(alertEl);
      renderView(moveFocus);
      renderDay();
    }).catch(function (err) {
      if (seq !== loadSeq) return;
      ui.showAlert(alertEl, { title: "Unable to load the calendar", message: ui.errorMessage(err), focus: false });
    });
  }

  function moveTo(d, focus) {
    focused = d;
    var r = range();
    if (view === "month" && loadedKey === view + r.from.toISOString()) { renderMonth(focus); return; }
    renderView(focus);
    load(focus);
  }

  function selectDay(d) {
    selected = d;
    focused = d;
    load(view === "month");
    renderDay();
  }

  function onGridKey(e) {
    var next = null;
    switch (e.key) {
      case "ArrowLeft":  next = addDays(focused, -1); break;
      case "ArrowRight": next = addDays(focused, 1); break;
      case "ArrowUp":    next = addDays(focused, -7); break;
      case "ArrowDown":  next = addDays(focused, 7); break;
      case "Home":       next = addDays(focused, -focused.getDay()); break;
      case "End":        next = addDays(focused, 6 - focused.getDay()); break;
      case "PageUp":     next = addMonths(focused, -1); break;
      case "PageDown":   next = addMonths(focused, 1); break;
      case "Enter":
      case " ":
        e.preventDefault();
        selectDay(focused);
        return;
      default: return;
    }
    e.preventDefault();
    moveTo(next, true);
  }

  function step(dir) {
    if (view === "month") moveTo(addMonths(focused, dir), false);
    else moveTo(addDays(focused, dir * (view === "week" ? 7 : 30)), false);
  }

  document.getElementById("cal-prev").addEventListener("click", function () { step(-1); });
  document.getElementById("cal-next").addEventListener("click", function () { step(1); });
  document.getElementById("cal-today").addEventListener("click", function () { selected = today; moveTo(today, false); renderDay(); });

  function setView(v) {
    view = v;
    if (("#" + v) !== window.location.hash) history.replaceState(null, "", "#" + v);
    renderView(false);
    load(false);
  }
  document.querySelectorAll("[data-view]").forEach(function (b) { b.addEventListener("click", function () { setView(b.dataset.view); }); });
  window.addEventListener("hashchange", function () { var h = location.hash.replace("#", ""); if (VIEWS.indexOf(h) !== -1 && h !== view) setView(h); });

  document.querySelectorAll("[data-type]").forEach(function (cb) {
    cb.addEventListener("change", function () { shown[cb.dataset.type] = cb.checked; renderView(false); renderDay(); });
  });

  var h0 = (window.location.hash || "").replace("#", "");
  if (VIEWS.indexOf(h0) !== -1) view = h0;
  renderView(false);
  renderDay();

  ExamApp.shell.init("calendar").then(function (ctx) {
    token = ctx.session.token;
    load(false);
  }).catch(function (err) {
    ui.showAlert(alertEl, { title: "Unable to load", message: ui.errorMessage(err), focus: false });
    var s = ExamApp.auth.getSession(); if (s) { token = s.token; load(false); }
  });
})(window.ExamApp);
