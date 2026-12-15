/* ==========================================================================
   User profile controller — read-only view of the signed-in student.
   Changes go through Account Recovery (contacts) or an appeal (Gmail).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var loading = document.getElementById("profile-loading");
  var photoStatus = document.getElementById("photo-status");
  var photoImage = document.getElementById("pf-photo");
  var photoInitials = document.getElementById("pf-initials");
  var photoUrl = null;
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

  function showPhoto(blob) {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = null;
    photoImage.hidden = true;
    photoInitials.hidden = false;
    if (blob) {
      photoUrl = URL.createObjectURL(blob);
      photoImage.src = photoUrl;
      photoImage.hidden = false;
      photoInitials.hidden = true;
    }
    document.getElementById("photo-remove").hidden = !blob;
  }

  function setPhotoBusy(busy) {
    document.getElementById("photo-upload").disabled = busy;
    document.getElementById("photo-remove").disabled = busy;
  }

  function configurePhoto(session) {
    var controls = document.getElementById("photo-controls");
    if (!session.identityUserId || !session.identitySession) {
      photoStatus.textContent = "Profile photos require a database-backed sign-in. Demo accounts cannot upload photos to Supabase.";
      return;
    }
    controls.hidden = false;
    ExamApp.portalProfilePhoto.load("student").then(function (blob) {
      showPhoto(blob);
      photoStatus.textContent = blob ? "Your profile photo is stored privately in Supabase." : "No profile photo uploaded yet.";
    }).catch(function (err) {
      photoStatus.textContent = "Could not load profile photo: " + ui.errorMessage(err);
    });

    document.getElementById("photo-upload").addEventListener("click", function () {
      document.getElementById("photo-file").click();
    });
    document.getElementById("photo-file").addEventListener("change", function (event) {
      var file = event.target.files && event.target.files[0];
      event.target.value = "";
      if (!file) return;
      setPhotoBusy(true);
      photoStatus.textContent = "Saving your photo…";
      ExamApp.portalProfilePhoto.upload("student", file).then(function () {
        return ExamApp.portalProfilePhoto.load("student");
      }).then(function (blob) {
        showPhoto(blob);
        photoStatus.textContent = "Profile photo saved.";
      }).catch(function (err) {
        photoStatus.textContent = ui.errorMessage(err);
      }).then(function () { setPhotoBusy(false); });
    });
    document.getElementById("photo-remove").addEventListener("click", function () {
      setPhotoBusy(true);
      photoStatus.textContent = "Removing your photo…";
      ExamApp.portalProfilePhoto.remove("student").then(function () {
        showPhoto(null);
        photoStatus.textContent = "Profile photo removed.";
      }).catch(function (err) {
        photoStatus.textContent = ui.errorMessage(err);
      }).then(function () { setPhotoBusy(false); });
    });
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
    set("pf-registered", p.registeredAt ? ui.formatDate(p.registeredAt) : "—");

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
    configurePhoto(s);

    loading.hidden = true;
    document.getElementById("profile").hidden = false;
  }).catch(function (err) {
    loading.hidden = true;
    ui.showAlert(document.getElementById("page-alert"), { title: "Unable to load profile", message: ui.errorMessage(err) });
  });
})(window.ExamApp);
