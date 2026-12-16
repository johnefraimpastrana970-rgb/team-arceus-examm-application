/* ==========================================================================
   Settings controller — display preferences (js/preferences.js), account
   shortcuts and log out.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var prefs = ExamApp.prefs;
  var ui = ExamApp.ui;
  var motion = document.getElementById("pref-motion");
  var text = document.getElementById("pref-text");
  var status = document.getElementById("settings-status");
  var themes = document.querySelectorAll('input[name="pref-theme"]');
  var fonts = document.querySelectorAll('input[name="pref-font"]');

  function sync() {
    var p = prefs.get();
    Array.prototype.forEach.call(themes, function (r) { r.checked = r.value === p.theme; });
    Array.prototype.forEach.call(fonts, function (r) { r.checked = r.value === p.font; });
    motion.checked = p.motion === "reduce";
    text.checked = p.textSize === "large";
  }

  function announce(msg) {
    status.textContent = "";
    setTimeout(function () { status.textContent = msg; }, 50);
  }

  Array.prototype.forEach.call(themes, function (r) {
    r.addEventListener("change", function () {
      if (!r.checked) return;
      prefs.set("theme", r.value);
      announce((r.value === "light" ? "Light" : "Dark") + " mode on. Saved.");
    });
  });

  Array.prototype.forEach.call(fonts, function (r) {
    r.addEventListener("change", function () {
      if (!r.checked) return;
      prefs.set("font", r.value);
      var f = (prefs.FONTS || []).filter(function (x) { return x.id === r.value; })[0];
      announce((f ? f.label : "Font") + " font on. Saved.");
    });
  });

  motion.addEventListener("change", function () {
    prefs.set("motion", motion.checked ? "reduce" : "system");
    announce("Reduce motion " + (motion.checked ? "on" : "off") + ". Saved.");
  });

  text.addEventListener("change", function () {
    prefs.set("textSize", text.checked ? "large" : "default");
    announce("Larger text " + (text.checked ? "on" : "off") + ". Saved.");
  });

  document.getElementById("pref-reset").addEventListener("click", function () {
    prefs.reset();
    sync();
    announce("Display settings reset to defaults.");
  });

  document.getElementById("logout").addEventListener("click", function (e) {
    ui.setBusy(e.currentTarget, true, "Logging out");
    ExamApp.shell.logout();
  });

  sync();

  ExamApp.shell.init("settings").then(function (ctx) {
    document.getElementById("set-id").textContent = ctx.profile.studentId;
    document.getElementById("set-gmail").textContent = ctx.profile.gclassEmail;
    document.getElementById("set-signed-in").textContent = ui.formatDate(ctx.session.issuedAt);
    var p = ctx.profile;
    function badge(dd, text, tone, label) {
      dd.textContent = text ? text + " " : "";
      if (label) { var b = document.createElement("span"); b.className = "badge badge--" + tone; b.textContent = label; dd.appendChild(b); }
    }
    var cfg = ExamApp.config.auth.loginSequence;
    document.getElementById("set-bio").textContent = cfg.indexOf("biometric") !== -1 || cfg.indexOf("passkey") !== -1 || cfg.indexOf("face") !== -1 ? " + biometric step" : "";
    if (p.recoveryEmail) badge(document.getElementById("set-recovery"), p.recoveryEmail, p.recoveryEmailVerified ? "success" : "warning", p.recoveryEmailVerified ? "Verified" : "Not verified");
    else badge(document.getElementById("set-recovery"), "Not provided", "warning", "Add one");
    if (p.phoneMasked) badge(document.getElementById("set-phone"), p.phoneMasked, "warning", "Unverified");
    else document.getElementById("set-phone").textContent = "Not provided";
    document.getElementById("set-passkeys").textContent = p.passkeyCount ? p.passkeyCount + " registered" : "None registered (optional)";
  }).catch(function () { /* account card stays blank; preferences and log out still work */ });
})(window.ExamApp);
