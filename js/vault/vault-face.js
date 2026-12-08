/* ==========================================================================
   Biometric Vault — facial authentication setup (submodule A).

   This page only checks the camera and shows a local preview. It NEVER
   captures, stores or uploads frames. Enrollment and verification are
   handed to the vault server, which would open a session with an
   identity-verification provider (liveness + matching). With no provider
   configured the server answers PROVIDER_NOT_CONFIGURED and the UI says so.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var vu = ExamApp.vaultUi;
  var vault = ExamApp.vault;
  var face = ExamApp.face;
  var vcfg = ExamApp.config.vault;

  var session = null;
  var stream = null;
  var busy = false;

  var video = document.getElementById("fc-video");
  var scan = document.getElementById("fc-scan");
  var tag = document.getElementById("fc-tag");
  var placeholder = document.getElementById("fc-placeholder");
  var startBtn = document.getElementById("fc-start");
  var stopBtn = document.getElementById("fc-stop");
  var enrollBtn = document.getElementById("fc-enroll");
  var verifyBtn = document.getElementById("fc-verify");
  var consent = document.getElementById("fc-consent");
  var stateEl = document.getElementById("fc-state");
  var progress = document.getElementById("fc-progress");
  var flow = vu.flowController(document.getElementById("fc-flow"));

  vu.renderNav("face");

  var CAMERA_TEXT = {
    "permission-denied": { tone: "error", title: "Camera permission denied", text: "Allow camera access for this site in your browser settings, then try again." },
    "no-camera": { tone: "unavailable", title: "No camera found", text: "This device has no usable camera. This is a device limitation, not a failed check." },
    "camera-busy": { tone: "warning", title: "Camera is in use", text: "Close other apps or tabs using the camera, then try again." },
    "insecure-context": { tone: "unavailable", title: "Not available on this connection", text: "Camera access needs HTTPS or localhost." },
    "unsupported": { tone: "unavailable", title: "Not available in this browser", text: "This browser cannot access a camera." },
    "error": { tone: "error", title: "Camera error", text: "The camera could not be started. Try again." },
  };

  function setText(id, text) { document.getElementById(id).textContent = text; }
  function setBadge(id, tone, text) { var el = document.getElementById(id); el.textContent = ""; el.appendChild(vu.badge(tone, text)); }

  function setProgress(pct, label) {
    progress.hidden = false;
    document.getElementById("fc-bar").style.width = pct + "%";
    document.getElementById("fc-progressbar").setAttribute("aria-valuenow", String(pct));
    setText("fc-progress-label", label);
    setText("fc-progress-value", pct + "%");
  }

  /* ---- device checks -------------------------------------------------------- */

  function refreshDeviceInfo() {
    var cap = face.capability();
    setBadge("fc-api", cap.available ? "success" : "error", cap.available ? "Available" : cap.reason === "insecure-context" ? "Needs HTTPS" : "Not supported");
    if (!cap.available) {
      startBtn.disabled = true;
      ui.renderState(stateEl, CAMERA_TEXT[cap.reason] || CAMERA_TEXT.unsupported);
    }
    face.permissionState().then(function (p) {
      var map = { granted: ["success", "Allowed"], denied: ["error", "Blocked"], prompt: ["info", "Will ask"], unknown: ["info", "Unknown"] };
      var m = map[p] || map.unknown;
      setBadge("fc-permission", m[0], m[1]);
    });
    if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
      navigator.mediaDevices.enumerateDevices().then(function (devs) {
        var n = devs.filter(function (d) { return d.kind === "videoinput"; }).length;
        setText("fc-count", n ? n + " found" : "None found");
      }, function () { setText("fc-count", "Unknown"); });
    } else {
      setText("fc-count", "Unknown");
    }
  }

  /* ---- camera ------------------------------------------------------------------ */

  function cameraOn(on) {
    startBtn.hidden = on;
    stopBtn.hidden = !on;
    placeholder.hidden = on;
    tag.hidden = !on;
    enrollBtn.disabled = !on || busy;
    verifyBtn.disabled = !on || busy;
    if (on) flow.set("camera", "done", "Preview on"); else flow.reset();
  }

  startBtn.addEventListener("click", function () {
    ui.setBusy(startBtn, true, "Starting camera");
    placeholder.textContent = "Waiting for permission…";
    face.start(video).then(function (s) {
      stream = s;
      ui.setBusy(startBtn, false);
      cameraOn(true);
      ui.renderState(stateEl, { tone: "info", title: "Camera preview on", text: "Position your face inside the oval. Nothing is being verified yet." });
      refreshDeviceInfo();
    }, function (err) {
      ui.setBusy(startBtn, false);
      placeholder.textContent = "Camera is off";
      flow.set("camera", (err.kind === "permission-denied" || err.kind === "camera-busy" || err.kind === "error") ? "failed" : "unavailable", "Not ready");
      ui.renderState(stateEl, CAMERA_TEXT[err.kind] || CAMERA_TEXT.error);
      refreshDeviceInfo();
    });
  });

  function stopCamera() {
    face.stop(stream, video);
    stream = null;
    scan.classList.remove("is-scanning");
    progress.hidden = true;
  }

  stopBtn.addEventListener("click", function () {
    stopCamera();
    cameraOn(false);
    placeholder.textContent = "Camera is off";
    ui.renderState(stateEl, null);
    startBtn.focus();
  });

  window.addEventListener("pagehide", function () { face.stop(stream, video); });

  /* ---- enroll / verify (server + provider) ---------------------------------- */

  function run(purpose) {
    if (purpose === "enroll" && !consent.checked) {
      ui.setFieldError(consent, "Tick the box to consent before enrolling, or use a passkey or your Gmail code instead.");
      flow.set("consent", "failed", "Required");
      consent.focus();
      return;
    }
    ui.setFieldError(consent, "");
    busy = true;
    enrollBtn.disabled = verifyBtn.disabled = true;
    var btn = purpose === "enroll" ? enrollBtn : verifyBtn;
    ui.setBusy(btn, true, "Contacting provider");
    flow.set("consent", purpose === "enroll" ? "done" : "skipped", purpose === "enroll" ? "Given" : "Not needed");
    ["server", "match", "result"].forEach(function (s) { flow.set(s, "", "Waiting"); });
    flow.set("server", "active", "Contacting");
    scan.classList.add("is-scanning");
    tag.textContent = "Contacting provider — not verifying";
    setProgress(35, "Requesting a provider session");
    ui.renderState(stateEl, { tone: "busy", title: "Contacting the verification provider", text: "The vault server is asked to open a liveness session…" });

    var call = function () {
      return vault.startFaceSession(session.token, {
        purpose: purpose,
        consent: purpose === "enroll" ? { accepted: true, policyVersion: vcfg.consentPolicyVersion } : undefined,
      });
    };
    (purpose === "enroll" ? vu.withReauth(session, call) : call()).then(function () {
      // Only reachable with a live vault + configured provider: hand over to the provider SDK here.
      finish();
      setProgress(50, "Provider session opened");
    }).catch(function (err) {
      finish();
      if (vu.handleSessionError(err)) return;
      if (err && err.code === "PROVIDER_NOT_CONFIGURED") {
        flow.set("server", "unavailable", "No provider");
        flow.set("match", "skipped", "Not reached");
        flow.set("result", "unavailable", "Unavailable");
        setProgress(35, "Stopped — provider not configured");
        ui.renderState(stateEl, {
          tone: "unavailable", title: "Face " + (purpose === "enroll" ? "enrollment" : "verification") + " unavailable",
          text: err.message + " This is a system limitation, not a failed check. Use a passkey (your device's face unlock works) or your Gmail code.",
        });
      } else {
        var f = vu.describeFailure(err, purpose === "enroll" ? "register" : "verify");
        flow.fail(f);
        progress.hidden = true;
        ui.renderState(stateEl, { tone: f.tone, title: f.title, text: f.text });
      }
      btn.textContent = "Try again";
    });

    function finish() {
      busy = false;
      ui.setBusy(btn, false);
      scan.classList.remove("is-scanning");
      tag.textContent = "Preview only — not verifying";
      enrollBtn.disabled = verifyBtn.disabled = !stream;
    }
  }

  enrollBtn.addEventListener("click", function () { run("enroll"); });
  verifyBtn.addEventListener("click", function () { run("verify"); });

  /* ---- init ------------------------------------------------------------------ */

  refreshDeviceInfo();

  ExamApp.shell.init("vault").then(function (ctx) {
    session = ctx.session;
    return vault.getFaceStatus(session.token).then(function (fs) {
      setBadge("fc-provider", fs.providerConfigured ? "success" : "warning", fs.providerConfigured ? "Configured" : "Not configured");
      setBadge("fc-enrolled", fs.enrolled ? "success" : "info", fs.enrolled ? "Enrolled" : "Not enrolled");
      if (fs.consent && fs.consent.policyVersion === vcfg.consentPolicyVersion) consent.checked = true;
    });
  }).catch(function (err) {
    if (vu.handleSessionError(err)) return;
    ui.showAlert(document.getElementById("page-alert"), { title: "Unable to load the vault", message: ui.errorMessage(err) });
  });
})(window.ExamApp);
