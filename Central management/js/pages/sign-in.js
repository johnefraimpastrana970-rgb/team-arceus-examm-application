/* ==========================================================================
   CENTRAL MANAGEMENT — Super Admin sign-in.
   Gmail → password, or (first sign-in on this browser) create a password.
   Every rule — who is an admin, password strength, lockout — is enforced
   by the adapter; this page only collects input and shows the outcome.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.adminApi, ui = ExamApp.ui, acfg = ExamApp.adminConfig;
  var recoveryParams = new URLSearchParams(window.location.hash.slice(1));
  var recoveryToken = recoveryParams.get("type") === "recovery" ? recoveryParams.get("access_token") : null;

  if (recoveryToken) history.replaceState(null, "", window.location.pathname + window.location.search);
  if (!recoveryToken && ExamApp.adminAuth.getSession()) { window.location.replace(acfg.routes.dashboard); return; }

  var root = document.getElementById("signin-root");
  var email = document.getElementById("admin-email");
  var pw = document.getElementById("admin-password");
  var np = document.getElementById("new-password"), rp = document.getElementById("repeat-password");
  var alerts = { email: document.getElementById("email-alert"), password: document.getElementById("password-alert"),
    create: document.getElementById("create-alert"), recovery: document.getElementById("recovery-alert") };
  var current = "";

  // Unified gateway (index.html) hand-off: pre-fills the Gmail only.
  if (!recoveryToken && ExamApp.gatewayHandoff) email.value = ExamApp.gatewayHandoff.take("admin") || email.value;

  function showStep(name) {
    Object.keys(alerts).forEach(function (k) { ui.hideAlert(alerts[k]); });
    ui.showStep(root, name);
  }
  function startOver() { pw.value = np.value = rp.value = ""; showStep("email"); email.focus(); }
  if (recoveryToken) showStep("recovery");
  Array.prototype.forEach.call(document.querySelectorAll("[data-start-over]"), function (b) { b.addEventListener("click", startOver); });
  Array.prototype.forEach.call(document.querySelectorAll("[data-show]"), function (box) {
    box.addEventListener("change", function () {
      box.getAttribute("data-show").split(" ").forEach(function (id) { document.getElementById(id).type = box.checked ? "text" : "password"; });
    });
  });

  function finish(res, alertEl) {
    try { ExamApp.adminAuth.startSession(res.session); }
    catch (err) { ui.showAlert(alertEl, { title: "Unable to sign in", message: ui.errorMessage(err) }); return; }
    showStep("finishing");
    // Back to the page that asked for sign-in, if it is safe (route guard).
    window.location.replace(ExamApp.guard ? ExamApp.guard.takeReturn("admin") : acfg.routes.dashboard);
  }

  var emailFields = [{ input: email, check: function (v) { return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(v || "").trim()) ? "" : "Enter a valid Gmail address."; } }];
  document.getElementById("email-form").addEventListener("submit", function (e) {
    e.preventDefault();
    ui.hideAlert(alerts.email);
    var errors = ui.validateFields(emailFields);
    if (errors.length) { ui.showAlert(alerts.email, { title: "Check the form", items: errors }); return; }
    var bot = ExamApp.botGuard ? ExamApp.botGuard.check(e.currentTarget, "admin-signin") : null;
    if (bot) { ui.showAlert(alerts.email, { tone: bot.code === "TOO_FAST" ? "info" : "warning", title: "Not sent yet", message: bot.message }); return; }
    var btn = document.getElementById("email-submit");
    ui.setBusy(btn, true, "Checking");
    api.checkAccount(email.value).then(function (res) {
      ui.setBusy(btn, false);
      current = res.email;
      Array.prototype.forEach.call(document.querySelectorAll("[data-identity]"), function (n) { n.textContent = res.email; });
      Array.prototype.forEach.call(document.querySelectorAll("[data-username]"), function (n) { n.value = res.email; });
      showStep(res.passwordSet ? "password" : "create");
      (res.passwordSet ? pw : np).focus();
    }, function (err) {
      ui.setBusy(btn, false);
      ui.showAlert(alerts.email, { title: "Unable to continue", message: ui.errorMessage(err) });
    });
  });

  var BG = ExamApp.botGuard;
  if (BG) ["email-form", "password-form", "create-form"].forEach(function (id) { var f = document.getElementById(id); if (f) BG.protect(f); });

  document.getElementById("password-form").addEventListener("submit", function (e) {
    e.preventDefault();
    ui.hideAlert(alerts.password);
    if (!pw.value) { ui.showAlert(alerts.password, { title: "Check the form", message: "Enter your password." }); return; }
    var bot = BG ? BG.check(e.currentTarget, "admin-signin") : null;
    if (bot) { ui.showAlert(alerts.password, { tone: bot.code === "TOO_FAST" ? "info" : "warning", title: "Not signed in", message: bot.message }); return; }
    var btn = document.getElementById("password-submit");
    ui.setBusy(btn, true, "Signing in");
    api.signIn(current, pw.value).then(function (res) { if (BG) BG.passed("admin-signin"); finish(res, alerts.password); }, function (err) {
      if (BG && err && err.code !== "NETWORK" && err.code !== "SERVER_BUSY") BG.failed("admin-signin");
      ui.setBusy(btn, false);
      pw.value = ""; pw.focus();
      ui.showAlert(alerts.password, { title: err && err.code === "RATE_LIMITED" ? "Account locked for now" : "Unable to sign in", message: ui.errorMessage(err) });
    });
  });

  document.getElementById("create-form").addEventListener("submit", function (e) {
    e.preventDefault();
    ui.hideAlert(alerts.create);
    if (np.value.length < acfg.passwordMinLength) { ui.showAlert(alerts.create, { title: "Check the form", message: "Use at least " + acfg.passwordMinLength + " characters." }); return; }
    if (np.value !== rp.value) { ui.showAlert(alerts.create, { title: "Check the form", message: "The two passwords do not match." }); return; }
    var btn = document.getElementById("create-submit");
    ui.setBusy(btn, true, "Saving");
    api.setInitialPassword(current, np.value).then(function (res) {
      ui.setBusy(btn, false);
      if (res.confirmationRequired) {
        np.value = rp.value = "";
        ui.showAlert(alerts.create, { tone: "info", title: "Check your email", message: "Supabase sent an account-confirmation or password-reset link. Follow it, then sign in with your password." });
        return;
      }
      finish(res, alerts.create);
    }, function (err) {
      ui.setBusy(btn, false);
      if (err && err.code === "PASSWORD_ALREADY_SET") { showStep("password"); ui.showAlert(alerts.password, { tone: "warning", title: "Password already set", message: ui.errorMessage(err) }); pw.focus(); return; }
      ui.showAlert(alerts.create, { title: err && err.code === "WEAK_PASSWORD" ? "Choose a stronger password" : "Unable to continue", message: ui.errorMessage(err) });
    });
  });

  document.getElementById("recovery-form").addEventListener("submit", function (e) {
    e.preventDefault();
    ui.hideAlert(alerts.recovery);
    var next = document.getElementById("recovery-password");
    var repeat = document.getElementById("recovery-repeat");
    if (!recoveryToken) {
      ui.showAlert(alerts.recovery, { title: "Reset link expired", message: "Ask the other Super Admin to send a new password reset link." });
      return;
    }
    if (next.value.length < acfg.passwordMinLength) {
      ui.showAlert(alerts.recovery, { title: "Check the form", message: "Use at least " + acfg.passwordMinLength + " characters." });
      return;
    }
    if (next.value !== repeat.value) {
      ui.showAlert(alerts.recovery, { title: "Check the form", message: "The two passwords do not match." });
      return;
    }
    var btn = document.getElementById("recovery-submit");
    ui.setBusy(btn, true, "Saving");
    api.completePasswordRecovery(recoveryToken, next.value).then(function () {
      ui.setBusy(btn, false);
      next.value = repeat.value = "";
      recoveryToken = null;
      showStep("email");
      ui.showAlert(alerts.email, { tone: "success", title: "Password updated", message: "Sign in with your new password." });
      email.focus();
    }, function (err) {
      ui.setBusy(btn, false);
      ui.showAlert(alerts.recovery, { title: "Unable to update password", message: ui.errorMessage(err) });
    });
  });
})(window.ExamApp);
