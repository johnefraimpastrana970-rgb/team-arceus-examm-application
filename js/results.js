/* ==========================================================================
   My Results — released results only (score, %, feedback), a performance
   chart, history table and the list of submissions awaiting release.
   The server never sends answer keys or per-question grading.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var C = ExamApp.classroom;
  var CUI = ExamApp.classroomUI;
  var ui = ExamApp.ui;
  var el = CUI.el;
  var alertEl = document.getElementById("page-alert");
  var SVGNS = "http://www.w3.org/2000/svg";
  var BAR = "#f2620f";           // validated against the dark chart surface (dataviz check)
  var token = null, released = [];

  function region(n) { return document.querySelector('[data-region="' + n + '"]'); }
  function setStat(k, v) { document.querySelector('[data-stat="' + k + '"]').textContent = v; }
  function short(title) { return title.split(" — ")[0]; }
  function svg(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }

  /* ---- chart: one series, vertical bars, 0–100 % ------------------------ */

  function drawChart(box) {
    box.innerHTML = "";
    if (!released.length) {
      ui.renderState(box, { tone: "info", title: "No released results yet", text: "The chart fills in as your instructor releases results." });
      return;
    }
    var data = released.slice().sort(function (a, b) { return a.completedAt.localeCompare(b.completedAt); });
    var W = Math.max(280, box.clientWidth || 600), H = 240;
    var m = { t: 26, r: 12, b: 44, l: 40 };
    var iw = W - m.l - m.r, ih = H - m.t - m.b;
    var band = iw / data.length;
    var bw = Math.min(48, band * 0.56);
    var y = function (p) { return m.t + ih - (p / 100) * ih; };

    var chart = svg("svg", { viewBox: "0 0 " + W + " " + H, width: "100%", height: H, role: "img",
      "aria-label": "Bar chart of released examination scores in percent, oldest to newest. The same values are in the history table below." });
    chart.classList.add("cr-chart");

    [0, 25, 50, 75, 100].forEach(function (p) {
      chart.appendChild(svg("line", { x1: m.l, x2: W - m.r, y1: y(p), y2: y(p), class: "cr-chart__grid" + (p === 0 ? " cr-chart__base" : "") }));
      var t = svg("text", { x: m.l - 8, y: y(p) + 4, "text-anchor": "end", class: "cr-chart__axis" });
      t.textContent = p + "%";
      chart.appendChild(t);
    });

    var best = data.reduce(function (b, d) { return d.percentage > b.percentage ? d : b; }, data[0]);
    var tip = el("div", "cr-tip");
    tip.hidden = true;
    tip.setAttribute("role", "status");

    data.forEach(function (d, i) {
      var cx = m.l + band * i + band / 2;
      var x0 = cx - bw / 2, top = y(d.percentage), base = y(0), r = Math.min(4, (base - top) / 2);
      var g = svg("g", { class: "cr-chart__bar", tabindex: "0", role: "img",
        "aria-label": d.title + ": " + d.score + " of " + d.total + " points, " + d.percentage + " percent" });
      // generous hit target, then the visible bar (rounded data-end at the top)
      g.appendChild(svg("rect", { x: m.l + band * i, y: m.t, width: band, height: ih, fill: "transparent" }));
      g.appendChild(svg("path", { fill: BAR, d: "M" + x0 + "," + base + "V" + (top + r) + "Q" + x0 + "," + top + " " + (x0 + r) + "," + top +
        "H" + (x0 + bw - r) + "Q" + (x0 + bw) + "," + top + " " + (x0 + bw) + "," + (top + r) + "V" + base + "Z" }));
      if (d === best || i === data.length - 1) {
        var lab = svg("text", { x: cx, y: top - 7, "text-anchor": "middle", class: "cr-chart__value" });
        lab.textContent = d.percentage + "%";
        g.appendChild(lab);
      }
      var xl = svg("text", { x: cx, y: H - m.b + 18, "text-anchor": "middle", class: "cr-chart__axis" });
      xl.textContent = short(d.title).length > 14 ? short(d.title).slice(0, 13) + "…" : short(d.title);
      g.appendChild(xl);

      function show() {
        tip.innerHTML = "";
        tip.appendChild(el("strong", null, d.title));
        tip.appendChild(el("span", null, d.score + " / " + d.total + " points · " + d.percentage + "%"));
        tip.appendChild(el("span", "cr-tip__muted", "Completed " + ui.formatDate(d.completedAt)));
        tip.hidden = false;
        var bx = box.getBoundingClientRect().width / W;
        tip.style.left = Math.min(Math.max(cx * bx - 90, 0), box.clientWidth - 180) + "px";
        tip.style.top = Math.max(top * bx - 78, 0) + "px";
        g.classList.add("is-active");
      }
      function hide() { tip.hidden = true; g.classList.remove("is-active"); }
      g.addEventListener("mouseenter", show);
      g.addEventListener("mouseleave", hide);
      g.addEventListener("focus", show);
      g.addEventListener("blur", hide);
      chart.appendChild(g);
    });

    var wrap = el("div", "cr-chart-wrap");
    wrap.appendChild(chart);
    wrap.appendChild(tip);
    box.appendChild(wrap);
  }

  /* ---- table + pending ------------------------------------------------------ */

  function drawHistory(box) {
    box.innerHTML = "";
    if (!released.length) {
      ui.renderState(box, { tone: "info", title: "No results yet", text: "Results appear here after your instructor releases them." });
      return;
    }
    var scroll = el("div", "cr-table-wrap");
    scroll.setAttribute("tabindex", "0");
    scroll.setAttribute("aria-label", "Examination history table");
    var table = el("table", "cr-table");
    table.innerHTML = "<thead><tr><th scope=\"col\">Examination</th><th scope=\"col\">Subject</th><th scope=\"col\" class=\"num\">Score</th>" +
      "<th scope=\"col\" class=\"num\">Total</th><th scope=\"col\" class=\"num\">%</th><th scope=\"col\">Status</th><th scope=\"col\">Completed</th><th scope=\"col\">Instructor feedback</th></tr></thead>";
    var tb = el("tbody");
    released.forEach(function (r) {
      var tr = el("tr");
      tr.id = "res-" + r.examId;
      var th = el("th", null, r.title);
      th.scope = "row";
      tr.appendChild(th);
      tr.appendChild(el("td", null, r.subjectCode + " · " + r.subject));
      tr.appendChild(el("td", "num", String(r.score)));
      tr.appendChild(el("td", "num", String(r.total)));
      tr.appendChild(el("td", "num", r.percentage + "%"));
      var st = el("td"); var b = el("span", "badge badge--success", r.gradingStatus); st.appendChild(b); tr.appendChild(st);
      tr.appendChild(el("td", null, ui.formatDate(r.completedAt)));
      tr.appendChild(el("td", "cr-table__feedback", r.feedback || "—"));
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    scroll.appendChild(table);
    box.appendChild(scroll);

    var target = decodeURIComponent((location.hash || "").replace("#", ""));
    var row = target && document.getElementById("res-" + target);
    if (row) { row.classList.add("is-target"); row.scrollIntoView({ block: "center" }); }
  }

  function drawPending(box, pending) {
    box.innerHTML = "";
    if (!pending.length) { ui.renderState(box, { tone: "info", title: "Nothing awaiting release", text: "Submitted examinations are listed here until results are released." }); return; }
    var ul = el("ul", "cr-pending");
    pending.forEach(function (p) {
      var li = el("li", "cr-pending__item cut-frame");
      li.appendChild(el("p", "cr-pending__title", p.title));
      li.appendChild(el("p", "text-muted", p.subjectCode + " · submitted " + ui.formatDate(p.submittedAt) + (p.attempts > 1 ? " · " + p.attempts + " attempts" : "")));
      var b = el("span", "badge badge--info", p.gradingStatus);
      li.appendChild(b);
      ul.appendChild(li);
    });
    box.appendChild(ul);
  }

  function load() {
    ["chart", "history", "pending"].forEach(function (n) { ui.renderState(region(n), { tone: "busy", title: "Loading", text: "One moment…" }); });
    C.listResults(token).then(function (r) {
      released = r.released;
      setStat("released", released.length);
      setStat("pending", r.pending.length);
      if (released.length) {
        var avg = released.reduce(function (s, x) { return s + x.percentage; }, 0) / released.length;
        setStat("average", (Math.round(avg * 10) / 10) + "%");
        setStat("best", Math.max.apply(null, released.map(function (x) { return x.percentage; })) + "%");
      } else { setStat("average", "—"); setStat("best", "—"); }
      drawChart(region("chart"));
      drawHistory(region("history"));
      drawPending(region("pending"), r.pending);
    }).catch(function (err) {
      ["chart", "history", "pending"].forEach(function (n) { ui.renderState(region(n), { tone: "error", title: "Unable to load results", text: ui.errorMessage(err) }); });
      var b = el("button", "btn btn--ghost btn--sm cr-retry", "Try again");
      b.type = "button";
      b.addEventListener("click", load);
      region("history").appendChild(b);
    });
  }

  var rt = null;
  window.addEventListener("resize", function () { clearTimeout(rt); rt = setTimeout(function () { if (released.length) drawChart(region("chart")); }, 150); });

  ExamApp.shell.init("results").then(function (ctx) { token = ctx.session.token; load(); }).catch(function (err) {
    ui.showAlert(alertEl, { title: "Unable to load your profile", message: ui.errorMessage(err), focus: false });
    var s = ExamApp.auth.getSession(); if (s) { token = s.token; load(); }
  });
})(window.ExamApp);
