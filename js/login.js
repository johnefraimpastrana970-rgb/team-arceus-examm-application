/* ==========================================================================
   Login page controller — Student ID, then the configured verification
   sequence (config.auth.loginSequence). Entering a Student ID alone never
   signs anyone in: the server must mark every step complete before
   api.completeLogin() issues a session.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.api;
  var auth = ExamApp.auth;
  var ui = ExamApp.ui;
  var V = ExamApp.validate;
  var cfg = ExamApp.config;

  if (auth.getSession()) {
    window.location.replace(cfg.routes.dashboard);
    return;
  }

  var root = document.getElementById("login-root");
  var form = document.getElementById("login-form");
  if (ExamApp.botGuard) ExamApp.botGuard.protect(form);
  var idInput = document.getElementById("student-id");
  var submitBtn = document.getElementById("login-submit");
  var loginAlert = document.getElementById("login-alert");
  var verifyAlert = document.getElementById("verify-alert");
  var stepperEl = document.getElementById("login-stepper");
  var factorArea = document.getElementById("factor-area");

  // Unified gateway (index.html) hand-off: pre-fills the field only — the
  // student still completes every verification step below.
  if (ExamApp.gatewayHandoff) idInput.value = ExamApp.gatewayHandoff.take("student") || idInput.value;

  var FACTOR_LABELS = {
    "email-otp": "E-mail code",
    "passkey": "Fingerprint",
    "face": "Face",
    "biometric": "Biometric",
  };

  var login = null;          // LoginTransaction from the API
  var cleanup = [];          // functions that release timers / camera
  var attempted = false;
  var fields = [{ input: idInput, check: V.studentId }];

  ui.liveValidate(fields, function () { return attempted; });

  /* ---- helpers --------------------------------------------------------- */

  function runCleanup() {
    cleanup.splice(0).forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } });
  }

  function currentIndex() {
    for (var i = 0; i < login.steps.length; i++) if (login.steps[i].status === "pending") return i;
    return login.steps.length;
  }

  function renderStepper() {
    stepperEl.innerHTML = "";
    login.steps.forEach(function (s) {
      var li = document.createElement("li");
      li.className = "stepper__item";
      var label = document.createElement("span");
      label.className = "stepper__label";
      label.textContent = FACTOR_LABELS[s.factor] || s.factor;
      li.appendChild(label);
      stepperEl.appendChild(li);
    });
    ui.setStepper(stepperEl, currentIndex());
  }

  function showView(view) {
    runCleanup();
    ui.hideAlert(verifyAlert);
    factorArea.innerHTML = "";
    factorArea.appendChild(view);
    var h = view.querySelector("h3");
    if (h) h.focus();
  }

  function handleFlowError(err) {
    if (err && (err.code === "LOGIN_EXPIRED" || err.code === "LOGIN_NOT_FOUND" || err.code === "OUT_OF_SEQUENCE")) {
      startOver();
      ui.showAlert(loginAlert, { tone: "warning", title: "Please start again", message: ui.errorMessage(err) });
      return;
    }
    ui.showAlert(verifyAlert, { title: "Something went wrong", message: ui.errorMessage(err) });
  }

  /* ---- step 1: Student ID --------------------------------------------- */

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    attempted = true;
    ui.hideAlert(loginAlert);
    var errors = ui.validateFields(fields);
    if (errors.length) {
      idInput.focus();
      return;
    }

    var BG = ExamApp.botGuard;
    var bot = BG ? BG.check(form, "student-signin") : null;
    if (bot) {
      ui.showAlert(loginAlert, { tone: bot.code === "TOO_FAST" ? "info" : "warning", title: "Not sent yet", message: bot.message });
      return;
    }

    ui.setBusy(submitBtn, true, "Checking");
    idInput.readOnly = true;
    api.startLogin(V.normalizeStudentId(idInput.value)).then(function (tx) {
      if (BG) BG.passed("student-signin");
      login = tx;
      document.getElementById("identity-id").textContent = tx.studentId;
      ui.showStep(root, "verify");
      advance();
    }).catch(function (err) {
      if (BG && err && err.code !== "NETWORK" && err.code !== "SERVICE_UNAVAILABLE") BG.failed("student-signin");
      var msg = ui.errorMessage(err);
      if (err && err.code === "NOT_REGISTERED") {
        ui.showAlert(loginAlert, {
          tone: "warning", title: "Not registered yet", message: msg,
          html: '<p><a href="' + cfg.routes.register + '">Register your Student ID</a></p>',
        });
      } else if (err && (err.code === "NOT_IN_MASTERLIST" || err.code === "NOT_ELIGIBLE")) {
        ui.setFieldError(idInput, msg);
        idInput.focus();
      } else {
        ui.showAlert(loginAlert, { title: "Unable to continue", message: msg });
      }
    }).then(function () {
      ui.setBusy(submitBtn, false);
      idInput.readOnly = false;
    });
  });

  document.getElementById("start-over").addEventListener("click", function () {
    startOver();
    idInput.focus();
  });

  function startOver() {
    runCleanup();
    login = null;
    factorArea.innerHTML = "";
    ui.hideAlert(verifyAlert);
    ui.showStep(root, "id", false);
    idInput.focus();
  }

  /* ---- sequence engine --------------------------------------------------- */

  function advance() {
    renderStepper();
    var i = currentIndex();
    if (i >= login.steps.length) return finish();
    var factor = login.steps[i].factor;
    if (factor === "email-otp") return renderEmailOtp();
    if (factor === "passkey") return renderPasskey(false);
    if (factor === "face") return renderFace(false);
    if (factor === "biometric") return renderBiometricChoice();
    handleFlowError({ message: "Unknown verification step: " + factor });
  }

  function finish() {
    runCleanup();
    ui.showStep(root, "finishing");
    api.completeLogin(login.loginId).then(function (session) {
      auth.startSession(session);
      // Back to the page that asked for sign-in, if it is safe (route guard).
      window.location.replace(ExamApp.guard ? ExamApp.guard.takeReturn("student") : cfg.routes.dashboard);
    }).catch(function (err) {
      ui.showStep(root, "verify", false);
      handleFlowError(err);
    });
  }

  /* ---- factor: e-mail OTP ---------------------------------------------- */

  function renderEmailOtp() {
    var view = ui.cloneTemplate("tpl-email-otp");
    view.querySelectorAll("[data-primary]").forEach(function (el) { el.textContent = login.maskedEmail; });
    if (login.hasRecoveryEmail) {
      view.querySelector("[data-channels]").hidden = false;
      view.querySelector("[data-single]").hidden = true;
      view.querySelector("[data-recovery]").textContent = login.maskedRecoveryEmail;
    }
    var sendBtn = view.querySelector("[data-send]");
    var otpSlot = view.querySelector("[data-otp]");
    showView(view);

    sendBtn.addEventListener("click", function () {
      var checked = view.querySelector('input[name="otp-channel"]:checked');
      var channel = checked ? checked.value : "primary";
      ui.setBusy(sendBtn, true, "Sending");
      api.sendLoginOtp(login.loginId, channel).then(function (challenge) {
        sendBtn.hidden = true;
        var channels = view.querySelector("[data-channels]");
        channels.disabled = true;
        var verifier = ExamApp.OtpVerifier.mount(otpSlot, {
          challenge: challenge,
          verify: api.verifyOtp,
          resend: api.resendOtp,
          onVerified: function (result) {
            login = result.login;
            setTimeout(advance, 500);
          },
          onRestart: startOver,
        });
        cleanup.push(verifier.destroy);
      }).catch(function (err) {
        ui.setBusy(sendBtn, false);
        handleFlowError(err);
      });
    });
  }

  /* ---- factor: biometric choice ---------------------------------------- */

  function renderBiometricChoice() {
    var view = ui.cloneTemplate("tpl-biometric-choice");
    showView(view);

    var pkCard = view.querySelector('[data-method="passkey"]');
    var faceCard = view.querySelector('[data-method="face"]');

    ExamApp.passkey.capability().then(function (cap) {
      var badge = pkCard.querySelector("[data-cap]");
      if (!cap.available) { badge.className = "badge badge--error"; badge.textContent = "Not available"; }
      else if (cap.platform) { badge.className = "badge badge--success"; badge.textContent = "Supported"; }
      else { badge.className = "badge badge--warning"; badge.textContent = "Phone / key only"; }
    });
    var fcap = ExamApp.face.capability();
    var fbadge = faceCard.querySelector("[data-cap]");
    fbadge.className = "badge badge--" + (fcap.available ? "success" : "error");
    fbadge.textContent = fcap.available ? "Camera API available" : "Not available";

    pkCard.addEventListener("click", function () { renderPasskey(true); });
    faceCard.addEventListener("click", function () { renderFace(true); });
  }

  /* ---- factor: passkey / fingerprint ------------------------------------ */

  var CAP_TEXT = {
    "insecure-context": "Biometric sign-in needs a secure connection (HTTPS or localhost). Open this site over HTTPS.",
    "unsupported": "This browser does not support passkeys / WebAuthn.",
  };

  function renderPasskey(canChoose) {
    var view = ui.cloneTemplate("tpl-passkey");
    var stateEl = view.querySelector("[data-state]");
    var startBtn = view.querySelector("[data-start]");
    var backBtn = view.querySelector("[data-back]");
    backBtn.hidden = !canChoose;
    backBtn.addEventListener("click", renderBiometricChoice);
    showView(view);

    ExamApp.passkey.capability().then(function (cap) {
      if (!cap.available) {
        startBtn.disabled = true;
        ui.renderState(stateEl, {
          tone: "unavailable", title: "Not available on this device",
          text: CAP_TEXT[cap.reason] + (canChoose ? " Choose face recognition instead." : " Use a supported device."),
        });
      } else if (!cap.platform) {
        ui.renderState(stateEl, {
          tone: "info", title: "No built-in fingerprint detected",
          text: "You can still use a passkey on your phone or a security key when your browser offers it.",
        });
      }
    });

    startBtn.addEventListener("click", function () {
      ui.setBusy(startBtn, true, "Waiting for device");
      ui.renderState(stateEl, { tone: "busy", title: "Waiting for your device", text: "Follow your device's prompt to confirm it's you." });

      var factor = "passkey";
      api.getPasskeyOptions(login.loginId).then(function (options) {
        return ExamApp.passkey.run(options);
      }).then(function (credential) {
        ui.renderState(stateEl, { tone: "busy", title: "Verifying with server", text: "Checking the signed response from your device…" });
        return api.verifyPasskey(login.loginId, credential);
      }).then(function (next) {
        login = next;
        ui.renderState(stateEl, { tone: "success", title: "Verified", text: "Fingerprint / passkey verified by the server." });
        setTimeout(advance, 500);
      }).catch(function (err) {
        ui.setBusy(startBtn, false);
        startBtn.textContent = "Try again";
        passkeyFailure(stateEl, err, canChoose, startBtn, factor);
      });
    });
  }

  function passkeyFailure(stateEl, err, canChoose, startBtn) {
    var kind = err && err.kind;
    var code = err && err.code;
    if (kind === "cancelled") {
      ui.renderState(stateEl, { tone: "warning", title: "Prompt cancelled or timed out", text: "Nothing was verified. Try again when ready." });
    } else if (kind === "unsupported" || kind === "insecure-context") {
      startBtn.disabled = true;
      ui.renderState(stateEl, { tone: "unavailable", title: "Not available on this device", text: CAP_TEXT[kind] || CAP_TEXT.unsupported });
    } else if (kind === "already-registered") {
      ui.renderState(stateEl, { tone: "warning", title: "Passkey already exists", text: "This device already has a passkey for your account. Try again to use it." });
    } else if (code === "SERVER_VERIFICATION_UNAVAILABLE") {
      ui.renderState(stateEl, { tone: "info", title: "Not verified — server not connected", text: err.message });
    } else if (code === "NO_PASSKEY_ENROLLED") {
      startBtn.disabled = true;
      ui.renderState(stateEl, { tone: "unavailable", title: "No passkey enrolled", text: err.message });
    } else if (code === "PASSKEY_REJECTED") {
      ui.renderState(stateEl, { tone: "error", title: "Verification failed", text: err.message });
    } else if (code) {
      handleFlowError(err);
    } else {
      ui.renderState(stateEl, { tone: "error", title: "Device error", text: "Your device could not complete the prompt. Try again" + (canChoose ? " or choose another method." : ".") });
    }
  }

  /* ---- factor: face ----------------------------------------------------- */

  var CAMERA_TEXT = {
    "permission-denied": { tone: "error", title: "Camera permission denied", text: "Allow camera access for this site in your browser settings, then try again." },
    "no-camera": { tone: "unavailable", title: "No camera found", text: "Connect a camera or use a device with a front camera." },
    "camera-busy": { tone: "warning", title: "Camera is in use", text: "Close other apps or tabs using the camera, then try again." },
    "insecure-context": { tone: "unavailable", title: "Not available on this connection", text: "Camera access needs HTTPS or localhost." },
    "unsupported": { tone: "unavailable", title: "Not available in this browser", text: "This browser cannot access a camera." },
    "error": { tone: "error", title: "Camera error", text: "The camera could not be started. Try again." },
  };

  function renderFace(canChoose) {
    var view = ui.cloneTemplate("tpl-face");
    var video = view.querySelector("[data-video]");
    var scan = view.querySelector("[data-scan]");
    var placeholder = view.querySelector("[data-placeholder]");
    var stateEl = view.querySelector("[data-state]");
    var startBtn = view.querySelector("[data-start]");
    var stopBtn = view.querySelector("[data-stop]");
    var backBtn = view.querySelector("[data-back]");
    var progress = view.querySelector("[data-progress]");
    var bar = progress.querySelector(".progress__bar");
    var track = progress.querySelector("[role=progressbar]");
    var pLabel = progress.querySelector("[data-progress-label]");
    var pValue = progress.querySelector("[data-progress-value]");
    var stream = null;
    var ticker = null;

    backBtn.hidden = !canChoose;
    backBtn.addEventListener("click", renderBiometricChoice);
    showView(view);

    function setProgress(pct, label) {
      progress.hidden = false;
      bar.style.width = pct + "%";
      track.setAttribute("aria-valuenow", String(pct));
      pValue.textContent = pct + "%";
      if (label) pLabel.textContent = label;
    }

    function stopCamera() {
      if (ticker) clearInterval(ticker);
      ticker = null;
      ExamApp.face.stop(stream, video);
      stream = null;
      scan.classList.remove("is-scanning");
      placeholder.hidden = false;
      placeholder.textContent = "Camera is off";
      stopBtn.hidden = true;
      startBtn.hidden = false;
    }
    cleanup.push(stopCamera);

    var cap = ExamApp.face.capability();
    if (!cap.available) {
      startBtn.disabled = true;
      var c = CAMERA_TEXT[cap.reason];
      ui.renderState(stateEl, { tone: c.tone, title: c.title, text: c.text + (canChoose ? " Choose fingerprint / passkey instead." : "") });
    } else {
      ExamApp.face.permissionState().then(function (s) {
        if (s === "denied") ui.renderState(stateEl, CAMERA_TEXT["permission-denied"]);
      });
    }

    stopBtn.addEventListener("click", function () {
      stopCamera();
      progress.hidden = true;
      ui.renderState(stateEl, { tone: "warning", title: "Camera stopped", text: "Nothing was verified." });
      startBtn.disabled = false;
      startBtn.textContent = "Start again";
    });

    startBtn.addEventListener("click", function () {
      startBtn.disabled = true;
      ui.renderState(stateEl, { tone: "busy", title: "Requesting camera", text: "Allow camera access when your browser asks." });

      ExamApp.face.start(video).then(function (s) {
        stream = s;
        placeholder.hidden = true;
        scan.classList.add("is-scanning");
        stopBtn.hidden = false;
        startBtn.hidden = true;
        ui.renderState(stateEl, { tone: "busy", title: "Hold still", text: "Center your face inside the oval with good lighting." });

        // Capture window before handing off to the server-side service.
        // Nothing is analysed in the browser.
        var pct = 0;
        return new Promise(function (resolve) {
          setProgress(0, "Capture window");
          ticker = setInterval(function () {
            pct = Math.min(100, pct + 10);
            setProgress(pct, pct < 100 ? "Capture window" : "Sending to verification service");
            if (pct >= 100) { clearInterval(ticker); ticker = null; resolve(); }
          }, 250);
        });
      }).then(function () {
        if (!stream) throw { kind: "stopped" };
        ui.renderState(stateEl, { tone: "busy", title: "Verifying with server", text: "Waiting for the face verification service…" });
        // A live adapter passes the vendor liveness-session token here.
        return api.verifyFace(login.loginId, {});
      }).then(function (next) {
        stopCamera();
        login = next;
        ui.renderState(stateEl, { tone: "success", title: "Verified", text: "Face verified by the server." });
        setTimeout(advance, 500);
      }).catch(function (err) {
        var wasStopped = err && err.kind === "stopped";
        stopCamera();
        startBtn.disabled = false;
        startBtn.textContent = "Try again";
        if (wasStopped) return;
        progress.hidden = true;
        if (err && err.kind && CAMERA_TEXT[err.kind]) {
          ui.renderState(stateEl, CAMERA_TEXT[err.kind]);
          if (err.kind === "no-camera" || err.kind === "insecure-context" || err.kind === "unsupported") startBtn.disabled = true;
        } else if (err && err.code === "SERVER_VERIFICATION_UNAVAILABLE") {
          ui.renderState(stateEl, { tone: "info", title: "Not verified — server not connected", text: err.message });
        } else if (err && (err.code === "FACE_NOT_MATCHED" || err.code === "LIVENESS_FAILED")) {
          ui.renderState(stateEl, { tone: "error", title: "Face not verified", text: err.message });
        } else if (err && err.code) {
          handleFlowError(err);
        } else {
          ui.renderState(stateEl, CAMERA_TEXT.error);
        }
      });
    });
  }

  window.addEventListener("pagehide", runCleanup);
})(window.ExamApp);
