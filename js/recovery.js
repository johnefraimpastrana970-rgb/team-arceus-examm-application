/* ==========================================================================
   Account recovery controller
   Student ID → OTP to registered Gmail (proves ownership) → manage contacts:
     • recovery e-mail: accepted only after its own OTP verification
     • phone: saved as unverified contact info (SMS verification: future)
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.api;
  var ui = ExamApp.ui;
  var V = ExamApp.validate;

  var root = document.getElementById("rc-root");
  var alertEl = document.getElementById("rc-alert");
  var token = null;
  var gmailVerifier = null;
  var emailVerifier = null;

  ui.initReturnLink();

  function handleTokenError(err) {
    if (err && err.code === "MANAGE_EXPIRED") {
      token = null;
      ui.showStep(root, "id", false);
      ui.showAlert(alertEl, { tone: "warning", title: "Session expired", message: err.message });
      return true;
    }
    return false;
  }

  /* ---- 1. identify ----------------------------------------------------- */

  var idForm = document.getElementById("rc-id-form");
  var idInput = document.getElementById("rc-student-id");
  var idBtn = document.getElementById("rc-id-submit");
  var idAttempted = false;
  var idFields = [{ input: idInput, check: V.studentId }];
  ui.liveValidate(idFields, function () { return idAttempted; });

  idForm.addEventListener("submit", function (e) {
    e.preventDefault();
    idAttempted = true;
    ui.hideAlert(alertEl);
    if (ui.validateFields(idFields).length) { idInput.focus(); return; }

    ui.setBusy(idBtn, true, "Sending code");
    api.startManageContacts(V.normalizeStudentId(idInput.value)).then(function (challenge) {
      ui.setBusy(idBtn, false);
      ui.showStep(root, "otp");
      if (gmailVerifier) gmailVerifier.destroy();
      gmailVerifier = ExamApp.OtpVerifier.mount(document.getElementById("rc-otp"), {
        challenge: challenge,
        verify: api.verifyOtp,
        resend: api.resendOtp,
        onVerified: function (res) {
          token = res.manageToken;
          setTimeout(function () {
            gmailVerifier.destroy();
            gmailVerifier = null;
            renderContacts(res.contacts);
            ui.showStep(root, "contacts");
          }, 500);
        },
        onRestart: function () { ui.showStep(root, "id"); },
      });
    }).catch(function (err) {
      ui.setBusy(idBtn, false);
      if (err && err.code === "NOT_REGISTERED") {
        ui.setFieldError(idInput, err.message);
        idInput.focus();
      } else {
        ui.showAlert(alertEl, { title: "Unable to continue", message: ui.errorMessage(err) });
      }
    });
  });

  /* ---- 2. contacts ----------------------------------------------------- */

  var emailForm = document.getElementById("rc-email-form");
  var emailInput = document.getElementById("rc-email");
  var emailBtn = document.getElementById("rc-email-submit");
  var phoneForm = document.getElementById("rc-phone-form");
  var phoneInput = document.getElementById("rc-phone");
  var phoneBtn = document.getElementById("rc-phone-submit");

  function setBadge(el, tone, text) {
    el.className = "badge badge--" + tone;
    el.textContent = text;
  }

  function renderContacts(c) {
    var badge = document.getElementById("rc-email-badge");
    var current = document.getElementById("rc-email-current");
    if (c.recoveryEmail && c.recoveryEmailVerified) {
      setBadge(badge, "success", "Verified");
      current.textContent = "Current: " + c.recoveryEmail;
    } else if (c.recoveryEmail) {
      setBadge(badge, "warning", "Not verified");
      current.textContent = "Saved but not verified: " + c.recoveryEmail + ". Verify it below to use it for sign-in codes.";
      if (!emailInput.value) emailInput.value = c.recoveryEmail;
    } else {
      setBadge(badge, "info", "None");
      current.textContent = "No recovery e-mail on file.";
    }

    var pBadge = document.getElementById("rc-phone-badge");
    if (c.phone) {
      setBadge(pBadge, "warning", "Unverified");
      if (!phoneInput.value) phoneInput.value = c.phone;
    } else {
      setBadge(pBadge, "info", "None");
    }
  }

  emailForm.addEventListener("submit", function (e) {
    e.preventDefault();
    ui.hideAlert(alertEl);
    var err = V.requiredEmail(emailInput.value) || V.optionalEmail(emailInput.value);
    ui.setFieldError(emailInput, err);
    if (err) { emailInput.focus(); return; }

    ui.setBusy(emailBtn, true, "Sending code");
    api.startRecoveryEmailVerification(token, emailInput.value).then(function (challenge) {
      ui.setBusy(emailBtn, false);
      emailForm.hidden = true;
      if (emailVerifier) emailVerifier.destroy();
      emailVerifier = ExamApp.OtpVerifier.mount(document.getElementById("rc-email-otp"), {
        challenge: challenge,
        verify: api.verifyOtp,
        resend: api.resendOtp,
        onVerified: function (res) {
          setTimeout(function () {
            emailVerifier.destroy();
            emailVerifier = null;
            emailForm.hidden = false;
            emailInput.value = "";
            renderContacts(res.contacts);
            ui.showAlert(alertEl, { tone: "success", title: "Recovery e-mail verified", message: "You can now receive sign-in codes at " + res.contacts.recoveryEmail + "." });
          }, 500);
        },
        onRestart: function () {
          emailVerifier.destroy();
          emailVerifier = null;
          emailForm.hidden = false;
          emailInput.focus();
        },
      });
    }).catch(function (err2) {
      ui.setBusy(emailBtn, false);
      if (handleTokenError(err2)) return;
      if (err2 && err2.details && err2.details.field === "recoveryEmail") {
        ui.setFieldError(emailInput, err2.message);
        emailInput.focus();
      } else {
        ui.showAlert(alertEl, { title: "Unable to send code", message: ui.errorMessage(err2) });
      }
    });
  });

  phoneForm.addEventListener("submit", function (e) {
    e.preventDefault();
    ui.hideAlert(alertEl);
    var err = V.optionalPhone(phoneInput.value);
    ui.setFieldError(phoneInput, err);
    if (err) { phoneInput.focus(); return; }

    ui.setBusy(phoneBtn, true, "Saving");
    api.savePhone(token, phoneInput.value.trim()).then(function (c) {
      ui.setBusy(phoneBtn, false);
      phoneInput.value = c.phone || "";
      renderContacts(c);
      ui.showAlert(alertEl, {
        tone: "success", title: c.phone ? "Phone number saved" : "Phone number removed",
        message: c.phone ? "It is stored as unverified until SMS verification is available." : "",
      });
    }).catch(function (err2) {
      ui.setBusy(phoneBtn, false);
      if (handleTokenError(err2)) return;
      if (err2 && err2.details && err2.details.field === "phone") ui.setFieldError(phoneInput, err2.message);
      else ui.showAlert(alertEl, { title: "Unable to save", message: ui.errorMessage(err2) });
    });
  });
})(window.ExamApp);
