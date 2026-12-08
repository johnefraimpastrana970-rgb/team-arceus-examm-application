/* ==========================================================================
   Step-up confirmation — "Confirm it's you" with a code sent to the
   student's registered Gmail. Reuses the existing step-up flow
   (api.startStepUp → api.verifyOtp, purpose "step-up") and the shared
   OTP component. The SERVER records the fresh confirmation; this dialog
   never decides on its own that the student is verified.

   ExamApp.stepUp.confirm(session, { title, text }) -> Promise
     resolves when the code is verified; rejects { code: "STEP_UP_CANCELLED" }.
   Uses the .cr-dialog styles (css/classroom.css).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.api;
  var ui = ExamApp.ui;

  function confirm(session, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      var returnFocus = document.activeElement;
      var d = document.createElement("dialog");
      d.className = "cr-dialog";
      d.setAttribute("aria-labelledby", "su-title");
      d.innerHTML =
        '<div class="cr-dialog__body">' +
          '<div class="cr-dialog__head">' +
            '<p class="cr-dialog__eyebrow">Identity check</p>' +
            '<h2 class="cr-dialog__title" id="su-title"></h2>' +
          "</div>" +
          '<p class="text-muted cr-dialog__lead" data-text></p>' +
          '<div class="alert cut-frame" role="alert" tabindex="-1" hidden data-alert></div>' +
          '<div data-otp></div>' +
          '<div class="form-actions cr-dialog__actions">' +
            '<button class="btn btn--ghost" type="button" data-cancel>Cancel</button>' +
            '<button class="btn btn--primary" type="button" data-send>Send code</button>' +
          "</div>" +
        "</div>";
      d.querySelector("#su-title").textContent = opts.title || "Confirm it's you";
      d.querySelector("[data-text]").textContent = (opts.text || "We'll send a one-time code to your registered Gmail") +
        (session.maskedEmail ? " (" + session.maskedEmail + ")." : ".");
      document.body.appendChild(d);

      var sendBtn = d.querySelector("[data-send]");
      var alertEl = d.querySelector("[data-alert]");
      var verifier = null;
      var settled = false;

      function finish(ok, err) {
        if (settled) return;
        settled = true;
        if (verifier) verifier.destroy();
        if (d.open) d.close();
        d.remove();
        if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
        if (ok) resolve(); else reject(err || { code: "STEP_UP_CANCELLED", message: "Identity check cancelled." });
      }

      d.querySelector("[data-cancel]").addEventListener("click", function () { finish(false); });
      d.addEventListener("cancel", function (e) { e.preventDefault(); finish(false); });

      sendBtn.addEventListener("click", function () {
        ui.hideAlert(alertEl);
        ui.setBusy(sendBtn, true, "Sending code");
        api.startStepUp(session.token).then(function (challenge) {
          sendBtn.hidden = true;
          verifier = ExamApp.OtpVerifier.mount(d.querySelector("[data-otp]"), {
            challenge: challenge,
            verify: api.verifyOtp,
            resend: api.resendOtp,
            onVerified: function () { setTimeout(function () { finish(true); }, 350); },
            onRestart: function () {
              verifier.destroy(); verifier = null;
              ui.setBusy(sendBtn, false);
              sendBtn.hidden = false;
              sendBtn.focus();
            },
          });
        }).catch(function (err) {
          ui.setBusy(sendBtn, false);
          if (err && err.code === "SESSION_INVALID") { finish(false, err); return; }
          ui.showAlert(alertEl, { title: "Unable to send code", message: ui.errorMessage(err) });
        });
      });

      d.showModal();
      sendBtn.focus();
    });
  }

  ExamApp.stepUp = Object.freeze({ confirm: confirm });
})(window.ExamApp);
