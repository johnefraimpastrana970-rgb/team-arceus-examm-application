/* ==========================================================================
   User profile controller — read-only view of the signed-in student.
   Changes go through Account Recovery (contacts) or an appeal (Gmail).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var loading = document.getElementById("profile-loading");
  ui.renderState(loading, { tone: "busy", title: "Loading profile", text: "Fetching your record…" });

  var FACTOR = { "email-otp": "E-mail code", passkey: "Fingerprint / passkey", face: "Face recognition", biometric: "Biometric" };
  var METHOD = { "gclass-email": "institutional Gmail", "recovery-email": "recovery e-mail", passkey: "fingerprint / passkey", face: "face recognition" };

  function set(id, text) { document.getElementById(id).textContent = text; }

  function badge(tone, text) {
    var b = document.createElement("span");
    b.className = "badge badge--" + tone;
    b.textContent = text;
    return b;
  }

  function setWithBadge(id, text, tone, label) {
    var el = document.getElementById(id);
    el.textContent = "";
    if (text) el.append(text + " ");
    if (label) el.appendChild(badge(tone, label));
  }

  ExamApp.shell.init("profile").then(function (ctx) {
    var p = ctx.profile;
    var s = ctx.session;

    set("pf-initials", p.fullName.split(" ").map(function (w) { return w.charAt(0); }).slice(0, 2).join(""));
    set("pf-name", p.fullName);
    set("pf-meta", p.studentId + " · " + p.program + " · Year " + p.yearLevel + (p.section ? " · " + p.section : ""));
    set("pf-id", p.studentId);
    set("pf-program", p.program);
    set("pf-year", "Year " + p.yearLevel);
    set("pf-section", p.section || "Not assigned");
    set("pf-ay", p.academicYear || "—");
    set("pf-sem", p.semester || "—");
    setWithBadge("pf-status", "", p.enrollmentStatus === "enrolled" ? "success" : "error",
      p.enrollmentStatus === "enrolled" ? "Enrolled" : "Inactive");
    set("pf-registered", ui.formatDate(p.registeredAt));

    setWithBadge("pf-gmail", p.gclassEmail, "success", "Verified");
    if (p.recoveryEmail) {
      setWithBadge("pf-recovery", p.recoveryEmail, p.recoveryEmailVerified ? "success" : "warning",
        p.recoveryEmailVerified ? "Verified" : "Not verified");
    } else {
      set("pf-recovery", "Not provided");
    }
    if (p.phoneMasked) setWithBadge("pf-phone", p.phoneMasked, "warning", "Unverified");
    else set("pf-phone", "Not provided");

    setWithBadge("pf-assurance", "", s.assurance === "mock-unverified" ? "warning" : "success",
      s.assurance === "mock-unverified" ? "Unverified (mock bypass)" : "Verified");
    set("pf-signed-in", ui.formatDate(s.issuedAt));

    var list = document.getElementById("pf-factors");
    list.textContent = "";
    (s.factors || []).forEach(function (f, i) {
      var line = document.createElement("div");
      var name = FACTOR[f.factor] || f.factor;
      if (f.method && METHOD[f.method] && f.factor !== f.method) name += " (" + METHOD[f.method] + ")";
      line.append(name + " ");
      line.appendChild(f.status === "verified" ? badge("success", "Verified") : badge("warning", "Skipped — mock"));
      if (i) line.style.marginTop = "6px";
      list.appendChild(line);
    });

    set("pf-passkeys", p.passkeyCount ? p.passkeyCount + " registered" : "None registered");

    loading.hidden = true;
    document.getElementById("profile").hidden = false;
  }).catch(function (err) {
    loading.hidden = true;
    ui.showAlert(document.getElementById("page-alert"), { title: "Unable to load profile", message: ui.errorMessage(err) });
  });
})(window.ExamApp);
