/* ==========================================================================
   Biometric Vault — authentication history (submodule F).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var vu = ExamApp.vaultUi;
  var vault = ExamApp.vault;

  var events = [];
  var filter = "all";
  var loading = document.getElementById("hs-loading");
  var table = document.getElementById("hs-table");
  var body = document.getElementById("hs-body");
  var empty = document.getElementById("hs-empty");
  var countEl = document.getElementById("hs-count");

  vu.renderNav("history");
  ui.renderState(loading, { tone: "busy", title: "Loading history", text: "Asking the vault…" });

  var FILTERS = {
    all: function () { return true; },
    attempts: function (e) { return e.type === "authentication" || e.type === "face-verification"; },
    changes: function (e) { return ["registration", "revocation", "consent", "face-enrollment"].indexOf(e.type) !== -1; },
    suspicious: function (e) { return e.suspicious; },
  };

  var METHOD = { passkey: "Fingerprint / passkey", face: "Face", recovery: "Gmail recovery" };

  function td(tr, label, content, sub) {
    var cell = document.createElement("td");
    cell.setAttribute("data-label", label);
    var wrap = document.createElement("div");
    if (content instanceof Node) wrap.appendChild(content); else wrap.textContent = content;
    if (sub) { var s = document.createElement("span"); s.className = "cell-sub"; s.textContent = sub; wrap.appendChild(s); }
    cell.appendChild(wrap);
    tr.appendChild(cell);
  }

  function render() {
    var rows = events.filter(FILTERS[filter]);
    body.textContent = "";
    rows.forEach(function (e) {
      var tr = document.createElement("tr");
      if (e.suspicious) tr.className = "is-suspicious";
      td(tr, "When", vu.when(e.at));
      td(tr, "Event", vu.EVENT[e.type] || e.type);
      td(tr, "Device", e.deviceName || METHOD[e.method] || "—", e.deviceName ? METHOD[e.method] : null);
      var o = vu.outcome(e.outcome);
      var badges = document.createElement("span");
      badges.appendChild(vu.badge(o[0], o[1]));
      if (e.suspicious) { badges.append(" "); badges.appendChild(vu.badge("error", "Suspicious")); }
      td(tr, "Outcome", badges);
      td(tr, "Details", e.detail || "—");
      body.appendChild(tr);
    });
    table.hidden = !rows.length;
    empty.hidden = rows.length > 0;
    if (!rows.length) {
      ui.renderState(empty, filter === "all"
        ? { tone: "info", title: "No events yet", text: "Registrations, attempts and removals will appear here." }
        : { tone: "info", title: "Nothing matches this filter", text: "Try another filter." });
    }
    countEl.textContent = rows.length + " event" + (rows.length === 1 ? "" : "s") + " shown.";
  }

  document.querySelectorAll("[data-filter]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      filter = btn.getAttribute("data-filter");
      document.querySelectorAll("[data-filter]").forEach(function (b) { b.setAttribute("aria-pressed", String(b === btn)); });
      render();
    });
  });

  ExamApp.shell.init("vault").then(function (ctx) {
    return vault.getAuthenticationHistory(ctx.session.token, { limit: 200 });
  }).then(function (list) {
    events = list;
    loading.hidden = true;
    render();
  }).catch(function (err) {
    if (vu.handleSessionError(err)) return;
    loading.hidden = true;
    ui.showAlert(document.getElementById("page-alert"), { title: "Unable to load history", message: ui.errorMessage(err) });
  });
})(window.ExamApp);
