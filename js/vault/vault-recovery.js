/* ==========================================================================
   Biometric Vault — recovery (submodule G). Public page: a student who lost
   their device may not be able to sign in.

   scenario → proof of Gmail ownership (code to the REGISTERED Gmail) →
   details → request reviewed by an administrator. Nothing is disabled or
   approved automatically; approval only revokes the old credentials.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.api;
  var vault = ExamApp.vault;
  var ui = ExamApp.ui;
  var vu = ExamApp.vaultUi;
  var V = ExamApp.validate;

  var root = document.getElementById("rv-root");
  var alertEl = document.getElementById("rv-alert");
  var stepper = document.getElementById("rv-stepper");
  var scenarios = vault.RECOVERY_SCENARIOS;
  var ownership = null;          // { token, studentId }
  var scenario = null;
  var verifier = null;

  vu.renderNav(null);            // emblem only on this public page

  var GUIDANCE = {
    "lost-device": "If you're still signed in on another device, remove the lost device in Devices right away — that takes effect immediately. Otherwise, submit this request and an administrator will revoke it.",
    "sensor-broken": "You can keep signing in with your Gmail code. You can also register a passkey on a working device, then remove the old one yourself.",
    "camera-unavailable": "Face verification is never required. Use a fingerprint / passkey or your Gmail code instead.",
    "verification-failing": "Repeated rejections pause biometric checks for a while, but your Gmail code keeps working. If your fingerprint or face is never accepted, request recovery so you can enroll again.",
    "device-replaced": "Easiest path: sign in with your Gmail code, register the new device in Fingerprint setup, then remove the old one in Devices. Request recovery only if you can't do that.",
    "lost-all-access": "Submit a request. After approval your old credentials are revoked and you can sign in with your Gmail code and enroll again.",
  };

  var STATUS = {
    "pending": ["info", "Pending"], "under-review": ["info", "Under review"],
    "approved": ["success", "Approved"], "rejected": ["error", "Rejected"],
  };

  function scenarioLabel(v) {
    var s = scenarios.filter(function (x) { return x.value === v; })[0];
    return s ? s.label : v;
  }

  function go(step, index) {
    ui.setStepper(stepper, index);
    ui.showStep(root, step);
  }

  /* ---- signed-in context (optional) ------------------------------------------ */

  var session = ExamApp.auth.getSession();
  if (session) {
    document.getElementById("rv-student-id").value = session.studentId;
    document.getElementById("tr-student-id").value = session.studentId;
  }
  ui.initReturnLink();

  /* ---- tabs --------------------------------------------------------------- */

  var tabs = [document.getElementById("tab-request"), document.getElementById("tab-track")];
  function selectTab(tab, focus) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    ui.hideAlert(alertEl);
    if (focus) tab.focus();
  }
  tabs.forEach(function (t, i) {
    t.addEventListener("click", function () { selectTab(t, false); });
    t.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); selectTab(tabs[(i + 1) % 2], true); }
      if (e.key === "Home") { e.preventDefault(); selectTab(tabs[0], true); }
      if (e.key === "End") { e.preventDefault(); selectTab(tabs[1], true); }
    });
  });
  if (window.location.hash === "#track") selectTab(tabs[1], false);

  /* ---- 1. scenario -------------------------------------------------------- */

  var fieldset = document.getElementById("rv-scenarios");
  scenarios.forEach(function (s) {
    var label = document.createElement("label");
    label.className = "option-card cut-frame";
    label.innerHTML = '<input type="radio" name="scenario"><span class="option-card__title"></span><span class="option-card__text"></span>';
    label.querySelector("input").value = s.value;
    label.querySelector(".option-card__title").textContent = s.label;
    label.querySelector(".option-card__text").textContent = s.text;
    fieldset.appendChild(label);
  });

  var scenarioError = document.getElementById("rv-scenario-error");
  fieldset.addEventListener("change", function (e) {
    scenario = e.target.value;
    scenarioError.hidden = true;
    document.getElementById("rv-guidance-text").textContent = GUIDANCE[scenario] || "";
    document.getElementById("rv-guidance").hidden = false;
  });

  document.getElementById("rv-scenario-form").addEventListener("submit", function (e) {
    e.preventDefault();
    if (!scenario) {
      scenarioError.textContent = "Choose the situation that fits best.";
      scenarioError.hidden = false;
      fieldset.querySelector("input").focus();
      return;
    }
    go("verify", 1);
  });

  root.querySelectorAll("[data-back]").forEach(function (b) {
    b.addEventListener("click", function () { go(b.getAttribute("data-back"), 0); });
  });

  /* ---- 2. ownership --------------------------------------------------------- */

  var idForm = document.getElementById("rv-id-form");
  var idInput = document.getElementById("rv-student-id");
  var sendBtn = document.getElementById("rv-send");
  var idAttempted = false;
  var idFields = [{ input: idInput, check: V.studentId }];
  ui.liveValidate(idFields, function () { return idAttempted; });

  idForm.addEventListener("submit", function (e) {
    e.preventDefault();
    idAttempted = true;
    ui.hideAlert(alertEl);
    if (ui.validateFields(idFields).length) { idInput.focus(); return; }
    ui.setBusy(sendBtn, true, "Sending code");
    api.startOwnershipCheck(V.normalizeStudentId(idInput.value)).then(function (challenge) {
      ui.setBusy(sendBtn, false);
      idForm.hidden = true;
      if (verifier) verifier.destroy();
      verifier = ExamApp.OtpVerifier.mount(document.getElementById("rv-otp"), {
        challenge: challenge,
        verify: api.verifyOtp,
        resend: api.resendOtp,
        onVerified: function (res) {
          ownership = { token: res.ownershipToken, studentId: res.studentId };
          setTimeout(function () {
            verifier.destroy(); verifier = null;
            idForm.hidden = false;
            document.getElementById("rv-d-id").textContent = ownership.studentId;
            document.getElementById("rv-d-scenario").textContent = scenarioLabel(scenario);
            go("details", 2);
          }, 500);
        },
        onRestart: function () {
          verifier.destroy(); verifier = null;
          idForm.hidden = false;
          idInput.focus();
        },
      });
    }).catch(function (err) {
      ui.setBusy(sendBtn, false);
      if (err && err.details && err.details.field === "studentId") {
        ui.setFieldError(idInput, err.message);
        idInput.focus();
      } else {
        ui.showAlert(alertEl, { title: "Unable to send code", message: ui.errorMessage(err) });
      }
    });
  });

  /* ---- 3. details ----------------------------------------------------------- */

  var detailsForm = document.getElementById("rv-details-form");
  var explanation = document.getElementById("rv-explanation");
  var ack = document.getElementById("rv-ack");
  var submitBtn = document.getElementById("rv-submit");
  var counter = document.getElementById("rv-explanation-count");

  function updateCount() { counter.textContent = explanation.value.trim().length + " / 1000"; }
  explanation.addEventListener("input", updateCount);
  updateCount();

  detailsForm.addEventListener("submit", function (e) {
    e.preventDefault();
    ui.hideAlert(alertEl);
    var errors = ui.validateFields([
      { input: explanation, check: function (v) { return v.trim().length < 20 ? "Describe what happened in at least 20 characters." : ""; } },
      { input: ack, check: function () { return ack.checked ? "" : "Confirm that you understand how recovery works."; } },
    ]);
    if (errors.length) { errors[0].input.focus(); return; }

    ui.setBusy(submitBtn, true, "Submitting");
    vault.requestRecovery({
      studentId: ownership.studentId, ownershipToken: ownership.token,
      scenario: scenario, explanation: explanation.value,
    }).then(function (req) {
      ui.setBusy(submitBtn, false);
      ownership = null;
      document.getElementById("rv-done-ref").textContent = req.reference;
      document.getElementById("tr-student-id").value = req.studentId;
      document.getElementById("tr-ref").value = req.reference;
      go("done", 3);
    }).catch(function (err) {
      ui.setBusy(submitBtn, false);
      if (err && err.code === "OWNERSHIP_INVALID") {
        ownership = null;
        go("verify", 1);
        ui.showAlert(alertEl, { tone: "warning", title: "Verify your Gmail again", message: err.message });
      } else if (err && err.code === "RECOVERY_OPEN") {
        document.getElementById("tr-student-id").value = ownership.studentId;
        document.getElementById("tr-ref").value = err.details.reference;
        ui.showAlert(alertEl, { tone: "info", title: "Request already open", message: err.message });
      } else if (err && err.details && err.details.field === "explanation") {
        ui.setFieldError(explanation, err.message);
        explanation.focus();
      } else {
        ui.showAlert(alertEl, { title: "Unable to submit", message: ui.errorMessage(err) });
      }
    });
  });

  document.getElementById("rv-track-this").addEventListener("click", function () {
    selectTab(tabs[1], true);
    trackForm.requestSubmit ? trackForm.requestSubmit() : trackBtn.click();
  });

  /* ---- track ------------------------------------------------------------------ */

  var trackForm = document.getElementById("tr-form");
  var trackBtn = document.getElementById("tr-submit");
  var trId = document.getElementById("tr-student-id");
  var trRef = document.getElementById("tr-ref");
  var trAttempted = false;
  var trFields = [
    { input: trId, check: V.studentId },
    { input: trRef, check: function (v) { return /^VRC-[A-Z0-9]{6}$/i.test(v.trim()) ? "" : "Enter the reference number, e.g. VRC-AB12CD."; } },
  ];
  ui.liveValidate(trFields, function () { return trAttempted; });

  function renderRequest(r) {
    var st = STATUS[r.status] || ["info", r.status];
    document.getElementById("tr-ref-out").textContent = r.reference;
    var badge = document.getElementById("tr-badge");
    badge.className = "badge badge--" + st[0];
    badge.textContent = st[1];
    document.getElementById("tr-submitted").textContent = ui.formatDate(r.submittedAt);
    document.getElementById("tr-scenario").textContent = scenarioLabel(r.scenario);
    var tl = document.getElementById("tr-timeline");
    tl.textContent = "";
    r.history.forEach(function (h, i) {
      var li = document.createElement("li");
      var last = i === r.history.length - 1;
      li.className = "timeline__item " + (h.status === "approved" ? "is-approved" : h.status === "rejected" ? "is-rejected" : last ? "is-current" : "is-done");
      if (last) li.setAttribute("aria-current", "step");
      li.innerHTML = '<p class="timeline__title"></p><p class="timeline__meta"></p><p class="timeline__note"></p>';
      li.querySelector(".timeline__title").textContent = (STATUS[h.status] || [0, h.status])[1];
      li.querySelector(".timeline__meta").textContent = ui.formatDate(h.at);
      li.querySelector(".timeline__note").textContent = h.note;
      tl.appendChild(li);
    });
    if (r.status === "pending" || r.status === "under-review") {
      var next = document.createElement("li");
      next.className = "timeline__item";
      next.innerHTML = '<p class="timeline__title">Decision</p><p class="timeline__note">An administrator will approve or reject the request.</p>';
      tl.appendChild(next);
    }
    document.getElementById("tr-result").hidden = false;
  }

  function track(focusTitle) {
    ui.setBusy(trackBtn, true, "Checking");
    return vault.getRecoveryRequest(V.normalizeStudentId(trId.value), trRef.value.trim()).then(function (r) {
      ui.setBusy(trackBtn, false);
      renderRequest(r);
      if (focusTitle) document.getElementById("tr-title").focus();
    }).catch(function (err) {
      ui.setBusy(trackBtn, false);
      document.getElementById("tr-result").hidden = true;
      ui.showAlert(alertEl, { title: "Not found", message: ui.errorMessage(err) });
    });
  }

  trackForm.addEventListener("submit", function (e) {
    e.preventDefault();
    trAttempted = true;
    ui.hideAlert(alertEl);
    var errs = ui.validateFields(trFields);
    if (errs.length) { errs[0].input.focus(); return; }
    track(true);
  });

  document.getElementById("tr-refresh").addEventListener("click", function () { track(false); });

  ui.setStepper(stepper, 0);
})(window.ExamApp);
