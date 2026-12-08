/* ==========================================================================
   Biometric Vault — authentication verification screen (submodule D).

   Walks the real sign-in workflow against the vault: credential lookup →
   challenge → native device prompt → server proof check. The result is
   whatever the SERVER says. In mock mode that is always "not verified".
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var vu = ExamApp.vaultUi;
  var vault = ExamApp.vault;
  var passkey = ExamApp.passkey;

  var session = null;
  var flow = vu.flowController(document.getElementById("vf-flow"));
  var stateEl = document.getElementById("vf-state");
  var checksWrap = document.getElementById("vf-checks-wrap");
  var pkBtn = document.getElementById("vf-passkey");
  var faceBtn = document.getElementById("vf-face");

  vu.renderNav("verify");

  function begin() {
    flow.reset();
    checksWrap.hidden = true;
    flow.set("id", "done", session.studentId);
    flow.set("account", "done", "Validated");
    flow.set("lookup", "active", "Checking");
  }

  function finishBlocked(name) {
    flow.skipAfter(name);
    flow.set("session", "skipped", "Not issued");
    flow.set("access", "skipped", "No access");
  }

  function fail(err) {
    ui.setBusy(pkBtn, false);
    ui.setBusy(faceBtn, false);
    if (vu.handleSessionError(err)) return;
    var f = vu.describeFailure(err, "verify");
    finishBlocked(flow.fail(f));
    ui.renderState(stateEl, { tone: f.tone, title: f.title, text: f.text });
    var d = err && err.details;
    if (d && (d.checks || d.pending)) {
      vu.renderChecks(document.getElementById("vf-checks"), d.checks, d.pending);
      checksWrap.hidden = false;
    }
  }

  pkBtn.addEventListener("click", function () {
    begin();
    ui.setBusy(pkBtn, true, "Testing");
    ui.renderState(stateEl, { tone: "busy", title: "Checking your credentials", text: "Asking the vault which credentials are registered…" });

    vault.getAuthenticationOptions(session.token).then(function (options) {
      var n = options.allowCredentialIds.length;
      flow.set("lookup", "done", n + " active");
      flow.set("request", "done", "Challenge issued");
      flow.set("device", "active", "Waiting");
      ui.renderState(stateEl, { tone: "busy", title: "Waiting for your device", text: "Confirm with your fingerprint, face unlock or PIN." });
      return passkey.run(options).then(function (credential) { return { options: options, credential: credential }; });
    }).then(function (r) {
      flow.set("device", "done", "Signed");
      flow.set("server", "active", "Checking");
      ui.renderState(stateEl, { tone: "busy", title: "Vault server checking", text: "Validating the signed response…" });
      return vault.verifyAuthentication(session.token, { challengeId: r.options.challengeId, credential: r.credential });
    }).then(function () {
      // Only a live vault server can reach this branch.
      ui.setBusy(pkBtn, false);
      flow.set("server", "done", "Verified");
      flow.set("session", "skipped", "Test only");
      flow.set("access", "skipped", "Test only");
      ui.renderState(stateEl, { tone: "success", title: "Verified by the vault server", text: "This credential works for sign-in. This test did not create a new session." });
    }).catch(fail);
  });

  faceBtn.addEventListener("click", function () {
    begin();
    ui.setBusy(faceBtn, true, "Checking");
    vault.getFaceStatus(session.token).then(function (fs) {
      ui.setBusy(faceBtn, false);
      if (!fs.providerConfigured) {
        flow.set("lookup", "unavailable", "Provider not set");
        finishBlocked("lookup");
        ui.renderState(stateEl, {
          tone: "unavailable", title: "Face verification unavailable",
          text: "No identity-verification provider is configured, so no face can be enrolled or matched. This is a system limitation, not a failed check. Use fingerprint / passkey or your Gmail code.",
        });
        return;
      }
      window.location.href = ExamApp.config.routes.vaultFace;
    }).catch(fail);
  });

  ExamApp.shell.init("vault").then(function (ctx) {
    session = ctx.session;
    return vault.listCredentials(session.token).then(function (list) {
      var active = list.filter(function (c) { return c.status === "active"; }).length;
      document.getElementById("vf-enrolled").textContent = active
        ? active + " active passkey" + (active === 1 ? "" : "s") + " on your account."
        : "No passkey enrolled yet — the test will stop at the credential check.";
    });
  }).catch(function (err) {
    if (vu.handleSessionError(err)) return;
    ui.showAlert(document.getElementById("page-alert"), { title: "Unable to load the vault", message: ui.errorMessage(err) });
  });
})(window.ExamApp);
