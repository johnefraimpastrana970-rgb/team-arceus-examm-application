/* ==========================================================================
   Registration controller
   1 lookup (masterlist) → 2 details → 3 Gmail OTP → 4 done
   The server (mock API) re-checks everything at each step; the UI checks
   are for feedback only.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.api;
  var ui = ExamApp.ui;
  var V = ExamApp.validate;

  var root = document.getElementById("reg-root");
  var stepper = document.getElementById("reg-stepper");
  var alertEl = document.getElementById("reg-alert");
  var STEPS = ["lookup", "details", "otp", "done"];

  var studentId = null;    // confirmed masterlist ID
  var verifier = null;

  function go(step) {
    ui.hideAlert(alertEl);
    ui.setStepper(stepper, STEPS.indexOf(step));
    ui.showStep(root, step);
  }

  /* ---- 1. masterlist lookup -------------------------------------------- */

  var lookupForm = document.getElementById("lookup-form");
  var idInput = document.getElementById("reg-student-id");
  var lookupBtn = document.getElementById("lookup-submit");
  var result = document.getElementById("lookup-result");
  var confirmBox = document.getElementById("lk-confirm");
  var lookupAttempted = false;
  var lookupFields = [{ input: idInput, check: V.studentId }];
  ui.liveValidate(lookupFields, function () { return lookupAttempted; });

  // Editing the ID invalidates a previous lookup.
  idInput.addEventListener("input", function () {
    if (studentId) {
      studentId = null;
      result.hidden = true;
      confirmBox.checked = false;
      lookupBtn.textContent = "Check masterlist";
    }
  });

  confirmBox.addEventListener("change", function () {
    if (confirmBox.checked) ui.setFieldError(confirmBox, "");
  });

  lookupForm.addEventListener("submit", function (e) {
    e.preventDefault();
    ui.hideAlert(alertEl);

    if (studentId) {                         // record shown → confirm & continue
      if (!confirmBox.checked) {
        ui.setFieldError(confirmBox, "Confirm that this record is yours to continue.");
        confirmBox.focus();
        return;
      }
      go("details");
      return;
    }

    lookupAttempted = true;
    if (ui.validateFields(lookupFields).length) { idInput.focus(); return; }

    ui.setBusy(lookupBtn, true, "Checking masterlist");
    api.lookupStudent(V.normalizeStudentId(idInput.value)).then(function (rec) {
      studentId = rec.studentId;
      document.getElementById("lk-name").textContent = rec.maskedName;
      document.getElementById("lk-program").textContent = rec.program;
      document.getElementById("lk-year").textContent = "Year " + rec.yearLevel;
      result.hidden = false;
      ui.setBusy(lookupBtn, false);
      lookupBtn.textContent = "Continue";
      confirmBox.focus();
    }).catch(function (err) {
      ui.setBusy(lookupBtn, false);
      if (err && err.code === "ALREADY_REGISTERED") {
        ui.showAlert(alertEl, {
          tone: "warning", title: "Already registered", message: err.message,
          html: '<p><a href="main.html">Sign in</a> · <a href="recovery.html">Account recovery</a></p>',
        });
      } else if (err && (err.code === "NOT_IN_MASTERLIST" || err.code === "NOT_ELIGIBLE")) {
        ui.setFieldError(idInput, err.message);
        ui.showAlert(alertEl, {
          title: err.code === "NOT_ELIGIBLE" ? "Not eligible" : "Not on the masterlist",
          message: "Registration is limited to students on the official ICCT Engineering masterlist. If you believe this is a mistake, contact the registrar.",
        });
      } else {
        ui.showAlert(alertEl, { title: "Unable to check", message: ui.errorMessage(err) });
      }
    });
  });

  /* ---- 2. details ------------------------------------------------------- */

  var detailsForm = document.getElementById("details-form");
  var gclass = document.getElementById("reg-gclass");
  var recovery = document.getElementById("reg-recovery");
  var phone = document.getElementById("reg-phone");
  var detailsBtn = document.getElementById("details-submit");
  var detailsAttempted = false;
  var detailFields = [
    { input: gclass, check: function (v) { return V.gclassEmail(v); } },
    { input: recovery, check: function (v) { return V.optionalEmail(v, gclass.value); } },
    { input: phone, check: V.optionalPhone },
  ];
  ui.liveValidate(detailFields, function () { return detailsAttempted; });

  document.getElementById("details-back").addEventListener("click", function () { go("lookup"); });

  detailsForm.addEventListener("submit", function (e) {
    e.preventDefault();
    detailsAttempted = true;
    ui.hideAlert(alertEl);
    var errors = ui.validateFields(detailFields);
    if (errors.length) {
      ui.showAlert(alertEl, { title: "Please fix the following", items: errors });
      return;
    }

    ui.setBusy(detailsBtn, true, "Sending code");
    api.startRegistration({
      studentId: studentId,
      gclassEmail: gclass.value,
      recoveryEmail: recovery.value,
      phone: phone.value,
    }).then(function (challenge) {
      ui.setBusy(detailsBtn, false);
      go("otp");
      mountOtp(challenge);
    }).catch(function (err) {
      ui.setBusy(detailsBtn, false);
      var field = err && err.details && err.details.field;
      var input = { gclassEmail: gclass, recoveryEmail: recovery, phone: phone }[field];
      if (input) {
        ui.setFieldError(input, err.message);
        input.focus();
      } else {
        ui.showAlert(alertEl, { title: "Unable to continue", message: ui.errorMessage(err) });
      }
    });
  });

  /* ---- 3. OTP ------------------------------------------------------------ */

  function mountOtp(challenge) {
    if (verifier) verifier.destroy();
    verifier = ExamApp.OtpVerifier.mount(document.getElementById("reg-otp"), {
      challenge: challenge,
      verify: api.verifyOtp,
      resend: api.resendOtp,
      onVerified: function (res) { setTimeout(function () { showDone(res.account); }, 500); },
      onRestart: function () { go("details"); },
    });
  }

  document.getElementById("otp-change").addEventListener("click", function () {
    if (verifier) { verifier.destroy(); verifier = null; }
    go("details");
    gclass.focus();
  });

  /* ---- 4. done ------------------------------------------------------------ */

  function showDone(account) {
    if (verifier) { verifier.destroy(); verifier = null; }
    document.getElementById("done-id").textContent = account.studentId;
    document.getElementById("done-email").innerHTML = "";
    document.getElementById("done-email").append(account.maskedEmail + " ");
    var ok = document.createElement("span");
    ok.className = "badge badge--success";
    ok.textContent = "Verified";
    document.getElementById("done-email").appendChild(ok);

    var rec = document.getElementById("done-recovery");
    rec.innerHTML = account.recoveryEmailPending
      ? '<span class="badge badge--warning">Pending verification</span>'
      : '<span class="text-muted">Not provided</span>';
    document.getElementById("done-recovery-link").hidden = !account.recoveryEmailPending;

    document.getElementById("done-phone").innerHTML = account.phoneSaved
      ? '<span class="badge badge--info">Saved · SMS verification coming soon</span>'
      : '<span class="text-muted">Not provided</span>';
    go("done");
  }

  ui.setStepper(stepper, 0);
})(window.ExamApp);
