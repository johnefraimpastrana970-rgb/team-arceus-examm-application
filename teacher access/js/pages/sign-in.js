/* ==========================================================================
   TEACHER ACCESS — sign-in (Employee ID → code sent to the institutional
   Gmail → session). Reuses the shared OTP component (js/components/otp-verifier.js).

   The server decides eligibility (active teacher account), code expiry,
   attempt limits and rate limits; this page only shows the outcome.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi;
  var ui = ExamApp.ui;
  var tcfg = ExamApp.teacherConfig;

  // Already signed in → straight to the dashboard (the dashboard re-checks).
  if (ExamApp.teacherAuth.getSession()) { window.location.replace(tcfg.routes.dashboard); return; }

  var root = document.getElementById("signin-root");
  var form = document.getElementById("signin-form");
  if (ExamApp.botGuard) ExamApp.botGuard.protect(form);
  var input = document.getElementById("employee-id");
  var submit = document.getElementById("signin-submit");
  var alertEl = document.getElementById("signin-alert");
  var verifyAlert = document.getElementById("verify-alert");
  var otpArea = document.getElementById("otp-area");

  // Unified gateway (index.html) hand-off: pre-fills the field only.
  if (ExamApp.gatewayHandoff) input.value = ExamApp.gatewayHandoff.take("teacher") || input.value;
  var attempted = false;
  var otp = null;

  function normalizeEmployeeId(value) {
    return String(value || "").replace(/\s/g, "").toUpperCase();
  }

  function check(v) {
    var id = normalizeEmployeeId(v);
    if (!id) return "Enter your Employee ID.";
    if (!tcfg.employeeIdPattern.test(id)) return tcfg.employeeIdFormatMessage;
    return "";
  }

  var fields = [{ input: input, check: check }];
  ui.liveValidate(fields, function () { return attempted; });

  function startOver() {
    if (otp) { otp.destroy(); otp = null; }
    otpArea.innerHTML = "";
    ui.hideAlert(verifyAlert);
    ui.showStep(root, "id");
    input.focus();
  }

  document.getElementById("start-over").addEventListener("click", startOver);

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    attempted = true;
    ui.hideAlert(alertEl);
    var errors = ui.validateFields(fields);
    if (errors.length) { ui.showAlert(alertEl, { title: "Check the form", items: errors }); return; }
    var BG = ExamApp.botGuard;
    var bot = BG ? BG.check(form, "teacher-signin") : null;
    if (bot) { ui.showAlert(alertEl, { tone: bot.code === "TOO_FAST" ? "info" : "warning", title: "Not sent yet", message: bot.message }); return; }
    ui.setBusy(submit, true, "Sending code");
    api.startSignIn(normalizeEmployeeId(input.value)).then(function (res) {
      if (BG) BG.passed("teacher-signin");
      ui.setBusy(submit, false);
      document.getElementById("identity-id").textContent = res.employeeId;
      ui.showStep(root, "verify");
      otp = ExamApp.OtpVerifier.mount(otpArea, {
        challenge: res.challenge,
        verify: api.verifyOtp,
        resend: api.resendOtp,
        onRestart: startOver,
        onVerified: function (result) {
          try {
            ExamApp.teacherAuth.startSession(result.session);
          } catch (err) {
            ui.showAlert(verifyAlert, { title: "Unable to sign in", message: ui.errorMessage(err) });
            return;
          }
          ui.showStep(root, "finishing");
          // Back to the page that asked for sign-in, if it is safe (route guard).
          window.location.replace(ExamApp.guard ? ExamApp.guard.takeReturn("teacher") : tcfg.routes.dashboard);
        },
      });
    }).catch(function (err) {
      ui.setBusy(submit, false);
      if (BG && err && err.code !== "NETWORK" && err.code !== "SERVICE_UNAVAILABLE") BG.failed("teacher-signin");
      var title = err && err.code === "RATE_LIMITED" ? "Too many attempts" : err && err.code === "NOT_ELIGIBLE" ? "Sign-in not available" : "Unable to continue";
      ui.showAlert(alertEl, { title: title, message: ui.errorMessage(err) });
    });
  });
})(window.ExamApp);
