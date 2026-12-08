/* ==========================================================================
   CENTRAL MANAGEMENT — Super Admin UI components.
   Builds on ExamApp.teacherUI (h, btn, …) without changing it.

     demoBadge()                  "DEMO DATA" tag for anything simulated
     demoNotice(text)             banner explaining why a section is demo
     statusPill(state, label)     ok | slow | down | unknown | maintenance
     severityChip(level)          critical | high | medium | low | info
     breadcrumbs([{label,href}])  page trail (last item = current page)
     drawer({title, eyebrow, body, actions, onClose})   side panel for details

   Colour is never the only signal: every state also has text and a shape.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h;

  function demoBadge(text) {
    return h("span", { class: "a-demo-badge", title: "Simulated in this browser — not real data" }, text || "Demo data");
  }

  function demoNotice(text) {
    return h("p", { class: "notice notice--mock cut-frame a-demo-notice" }, [h("strong", null, "Demo data: "), text]);
  }

  var PILL = {
    ok:          { label: "Connected", mark: "●" },
    slow:        { label: "Slow",      mark: "▲" },
    down:        { label: "Unreachable", mark: "■" },
    unknown:     { label: "Checking…", mark: "○" },
    maintenance: { label: "Maintenance", mark: "◆" },
  };
  function statusPill(state, label, title) {
    var p = PILL[state] || PILL.unknown;
    return h("span", { class: "a-pill a-pill--" + (PILL[state] ? state : "unknown"), title: title || null }, [
      h("span", { class: "a-pill__mark", "aria-hidden": "true" }, p.mark),
      h("span", { class: "a-pill__text" }, label || p.label),
    ]);
  }

  var SEV = { critical: "Critical", high: "High", medium: "Medium", low: "Low", info: "Info" };
  function severityChip(level) {
    var key = SEV[level] ? level : "info";
    return h("span", { class: "a-sev a-sev--" + key }, SEV[key]);
  }

  function breadcrumbs(items) {
    var ol = h("ol", { class: "a-crumbs__list" });
    items.forEach(function (it, i) {
      var last = i === items.length - 1;
      ol.appendChild(h("li", { class: "a-crumbs__item" },
        last || !it.href ? h("span", { "aria-current": last ? "page" : null }, it.label) : h("a", { href: it.href }, it.label)));
    });
    return h("nav", { class: "a-crumbs", "aria-label": "Breadcrumb" }, ol);
  }

  /* Side drawer built on <dialog> (focus trap + Escape come from the browser). */
  function drawer(o) {
    var title = h("h2", { class: "a-drawer__title", tabindex: "-1" }, o.title);
    var closeBtn = h("button", { type: "button", class: "a-drawer__close", "aria-label": "Close" }, "×");
    var actions = (o.actions || []).length ? h("div", { class: "a-drawer__actions" }, o.actions) : null;
    var dlg = h("dialog", { class: "a-drawer" }, [
      h("div", { class: "a-drawer__head" }, [
        h("div", null, [o.eyebrow ? h("p", { class: "a-drawer__eyebrow" }, o.eyebrow) : null, title]),
        closeBtn,
      ]),
      h("div", { class: "a-drawer__body" }, o.body),
      actions,
    ]);
    var opener = document.activeElement;
    function close() { if (dlg.open) dlg.close(); }
    closeBtn.addEventListener("click", close);
    dlg.addEventListener("click", function (e) { if (e.target === dlg) close(); });   // backdrop click
    dlg.addEventListener("close", function () {
      dlg.remove();
      if (o.onClose) o.onClose();
      if (opener && opener.focus) opener.focus();
    });
    document.body.appendChild(dlg);
    dlg.showModal();
    title.focus();
    return { el: dlg, close: close };
  }

  ExamApp.adminUI = Object.freeze({
    demoBadge: demoBadge, demoNotice: demoNotice, statusPill: statusPill,
    severityChip: severityChip, breadcrumbs: breadcrumbs, drawer: drawer,
  });
})(window.ExamApp);
