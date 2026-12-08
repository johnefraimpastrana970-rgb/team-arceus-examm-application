/* ==========================================================================
   Biometric Vault — fingerprint / passkey setup (submodules B + C).

   consent → step-up (Gmail code, only if the server asks) → native device
   prompt → vault server verifies attestation and stores the PUBLIC key.
   The browser never sees the fingerprint; it relays the device's response.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var vu = ExamApp.vaultUi;
  var vault = ExamApp.vault;
  var passkey = ExamApp.passkey;
  var vcfg = ExamApp.config.vault;

  var session = null;
  var form = document.getElementById("reg-form");
  var consent = document.getElementById("reg-consent");
  var nameInput = document.getElementById("reg-name");
  var submitBtn = document.getElementById("reg-submit");
  var stateEl = document.getElementById("reg-state");
  var resultEl = document.getElementById("reg-result");
  var alertEl = document.getElementById("page-alert");
  var flow = vu.flowController(document.getElementById("reg-flow"));

  vu.renderNav("fingerprint");
  document.getElementById("reg-version").textContent = vcfg.consentPolicyVersion;
  nameInput.value = vu.guessDeviceName();

  /* ---- compatibility ------------------------------------------------------ */

  function compatRow(label, tone, text) {
    var li = document.createElement("li");
    li.className = "checklist__item";
    li.append(label);
    li.appendChild(vu.badge(tone, text));
    return li;
  }

  Promise.all([passkey.capability(), passkey.features()]).then(function (res) {
    var cap = res[0], feat = res[1];
    var list = document.getElementById("fp-compat");
    list.textContent = "";
    list.appendChild(compatRow("Secure connection (HTTPS / localhost)", window.isSecureContext ? "success" : "error", window.isSecureContext ? "Yes" : "No"));
    list.appendChild(compatRow("Passkeys (WebAuthn / FIDO2)", cap.available ? "success" : "error", cap.available ? "Supported" : "Not supported"));
    list.appendChild(compatRow("Built-in fingerprint / face unlock", cap.platform ? "success" : "warning", cap.platform ? "Detected" : "Not detected"));
    list.appendChild(compatRow("Passkey autofill", feat.conditionalMediation ? "success" : "info", feat.conditionalMediation ? "Supported" : feat.conditionalMediation === false ? "Not supported" : "Unknown"));
    list.appendChild(compatRow("Use a phone as authenticator", feat.hybridTransport ? "success" : "info", feat.hybridTransport ? "Supported" : feat.hybridTransport === false ? "Not supported" : "Unknown"));
    list.removeAttribute("aria-busy");

    if (!cap.available) {
      submitBtn.disabled = true;
      ui.renderState(stateEl, {
        tone: "unavailable", title: "Not available on this device",
        text: (cap.reason === "insecure-context" ? "Passkeys need HTTPS or localhost." : "This browser does not support passkeys.") +
          " This is a device limitation, not a failed check. Keep using your Gmail code, or try another device.",
      });
    } else if (!cap.platform) {
      form.querySelector('input[value="cross-platform"]').checked = true;
    }
  });

  /* ---- status --------------------------------------------------------------- */

  function loadStatus() {
    return vault.getStatus(session.token).then(function (st) {
      var count = document.getElementById("fp-count");
      count.textContent = st.activeCount ? st.activeCount + " active" : "None enrolled";
      var c = st.consent && st.consent.passkey;
      var el = document.getElementById("fp-consent");
      el.textContent = "";
      if (c && c.policyVersion === vcfg.consentPolicyVersion) {
        el.append("Given " + vu.when(c.acceptedAt) + " ");
        el.appendChild(vu.badge("success", "Current notice"));
        if (!consent.checked) consent.checked = true;
      } else {
        el.textContent = c ? "Given for an older notice — please review" : "Not given";
      }
    });
  }

  /* ---- registration --------------------------------------------------------- */

  function authType() {
    var v = form.querySelector('input[name="authType"]:checked').value;
    return v === "any" ? null : v;
  }

  function showResult(res) {
    var c = res.credential;
    document.getElementById("rr-name").textContent = c.deviceName;
    document.getElementById("rr-type").textContent = vu.TYPE[c.authenticatorType] || c.authenticatorType;
    document.getElementById("rr-id").textContent = c.credentialIdShort;
    document.getElementById("rr-backup").textContent = c.backupEligible === true
      ? "Eligible — may sync to your other devices" + (c.backedUp ? " (backed up)" : "")
      : c.backupEligible === false ? "Device-bound — not backed up" : "Not reported";
    var st = vu.credentialStatus(c);
    var statusEl = document.getElementById("rr-status");
    statusEl.textContent = "";
    statusEl.appendChild(vu.badge(st[0], st[1]));
    vu.renderChecks(document.getElementById("rr-checks"), res.checks, res.pending);
    resultEl.hidden = false;
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    ui.hideAlert(alertEl);
    resultEl.hidden = true;
    flow.reset();

    if (!consent.checked) {
      ui.setFieldError(consent, "Tick the box to consent, or keep using your Gmail code instead.");
      flow.set("consent", "failed", "Required");
      consent.focus();
      return;
    }
    ui.setFieldError(consent, "");
    flow.set("consent", "done", "Given");
    flow.set("reauth", "active", "Checking");
    ui.setBusy(submitBtn, true, "Working");
    ui.renderState(stateEl, { tone: "busy", title: "Preparing registration", text: "Requesting a one-time challenge from the vault…" });

    var deviceName = nameInput.value.trim() || vu.guessDeviceName();
    var askedReauth = false;
    var request = function () {
      return vault.getRegistrationOptions(session.token, {
        authenticatorType: authType(),
        consent: { accepted: true, policyVersion: vcfg.consentPolicyVersion },
      });
    };

    request().catch(function (err) {
      if (!err || err.code !== "REAUTH_REQUIRED") throw err;
      askedReauth = true;
      flow.set("reauth", "active", "Code needed");
      ui.renderState(stateEl, { tone: "info", title: "Confirm it's you", text: "Enter the code sent to your Gmail to continue." });
      return vu.reauthDialog(session).then(request);
    }).then(function (options) {
      flow.set("reauth", "done", askedReauth ? "Confirmed" : "Recently confirmed");
      flow.set("device", "active", "Waiting");
      ui.renderState(stateEl, { tone: "busy", title: "Waiting for your device", text: "Follow your device's prompt — touch the sensor, look at the camera, or enter your PIN." });
      return passkey.run(options).then(function (credential) { return { options: options, credential: credential }; });
    }).then(function (r) {
      flow.set("device", "done", "Completed");
      flow.set("server", "active", "Checking");
      ui.renderState(stateEl, { tone: "busy", title: "Sending to the vault", text: "Checking the new credential…" });
      return vault.verifyRegistration(session.token, { challengeId: r.options.challengeId, credential: r.credential, deviceName: deviceName });
    }).then(function (res) {
      ui.setBusy(submitBtn, false);
      submitBtn.textContent = "Register another";
      flow.set("server", "unavailable", "Mock — not verified");
      ui.renderState(stateEl, {
        tone: "warning", title: "Saved on your device — not verified by a server",
        text: "Your device created the passkey and the basic checks passed. A real vault server would now verify the attestation and store the public key; in mock mode that step does not happen, so this credential is marked unverified.",
      });
      showResult(res);
      loadStatus();
    }).catch(function (err) {
      ui.setBusy(submitBtn, false);
      if (vu.handleSessionError(err)) return;
      var f = vu.describeFailure(err, "register");
      flow.fail(f);
      submitBtn.textContent = "Try again";
      ui.renderState(stateEl, { tone: f.tone, title: f.title, text: f.text });
    });
  });

  ExamApp.shell.init("vault").then(function (ctx) {
    session = ctx.session;
    return loadStatus();
  }).catch(function (err) {
    if (vu.handleSessionError(err)) return;
    ui.showAlert(alertEl, { title: "Unable to load the vault", message: ui.errorMessage(err) });
  });
})(window.ExamApp);
