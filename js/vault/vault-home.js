/* ==========================================================================
   Biometric Vault — overview + security status panel (submodule H).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var vu = ExamApp.vaultUi;
  var vault = ExamApp.vault;
  var vcfg = ExamApp.config.vault;

  vu.renderNav("overview");
  var loading = document.getElementById("st-loading");
  ui.renderState(loading, { tone: "busy", title: "Loading security status", text: "Asking the vault…" });

  document.getElementById("pv-version").textContent = vcfg.consentPolicyVersion;
  if (vcfg.enrollmentRequired) document.getElementById("pv-required").textContent = "Required by institutional policy.";

  function set(id, text) { document.getElementById(id).textContent = text; }

  function setBadge(id, tone, text) {
    var el = document.getElementById(id);
    el.textContent = "";
    el.appendChild(vu.badge(tone, text));
  }

  function render(st) {
    set("st-active", st.activeCount);
    set("st-revoked", st.revokedCount);
    set("st-rejected", st.rejected24h);
    set("st-suspicious", st.suspicious30d);
    document.getElementById("st-active-tile").classList.toggle("stat--good", st.activeCount > 0);
    document.getElementById("st-rejected-tile").classList.toggle("stat--warn", st.rejected24h > 0);
    document.getElementById("st-suspicious-tile").classList.toggle("stat--warn", st.suspicious30d > 0);

    if (st.lastAttemptAt) {
      var o = vu.outcome(st.lastAttemptOutcome);
      var el = document.getElementById("st-last");
      el.textContent = vu.when(st.lastAttemptAt) + " ";
      el.appendChild(vu.badge(o[0], o[1]));
    } else {
      set("st-last", "No attempts yet");
    }
    set("st-verified", st.lastVerifiedAt ? vu.when(st.lastVerifiedAt) : "Never — the vault server is not connected");
    setBadge("st-server", st.serverVerification === "available" ? "success" : "warning",
      st.serverVerification === "available" ? "Connected" : "Not connected (mock)");
    setBadge("st-face", st.faceProviderConfigured ? "success" : "info",
      st.faceProviderConfigured ? "Configured" : "Not configured");
    set("st-required", st.enrollmentRequired ? "Required by policy" : "Optional");
    set("st-reauth", st.reauthFresh
      ? "Recently confirmed — you can add or remove credentials now"
      : "You'll confirm with a Gmail code before adding or removing credentials");

    var list = document.getElementById("st-alerts");
    list.textContent = "";
    st.alerts.forEach(function (a) {
      var li = document.createElement("li");
      li.className = "alert-list__item alert-list__item--" + a.level;
      var tone = a.level === "warning" ? "warning" : a.level === "mock" ? "mock" : "info";
      li.appendChild(vu.badge(tone, a.level === "mock" ? "Mock" : a.level === "warning" ? "Review" : "Info"));
      var p = document.createElement("span");
      p.textContent = a.message;
      li.appendChild(p);
      list.appendChild(li);
    });

    var fp = document.getElementById("tile-fp");
    fp.className = "badge badge--" + (st.activeCount ? "success" : "info");
    fp.textContent = st.activeCount ? st.activeCount + " active" : "Not enrolled";
    var face = document.getElementById("tile-face");
    face.className = "badge badge--" + (st.faceProviderConfigured ? "info" : "warning");
    face.textContent = st.faceProviderConfigured ? "Not enrolled" : "Provider not configured";

    loading.hidden = true;
    document.getElementById("st-body").hidden = false;
  }

  ExamApp.shell.init("vault").then(function (ctx) {
    return vault.getStatus(ctx.session.token).then(render);
  }).catch(function (err) {
    if (vu.handleSessionError(err)) return;
    loading.hidden = true;
    ui.showAlert(document.getElementById("page-alert"), { title: "Unable to load the vault", message: ui.errorMessage(err) });
  });
})(window.ExamApp);
