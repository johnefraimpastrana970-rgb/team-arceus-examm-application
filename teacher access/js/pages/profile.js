(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var loading = document.getElementById("profile-loading");
  var photoStatus = document.getElementById("photo-status");
  var photoImage = document.getElementById("pf-photo");
  var photoInitials = document.getElementById("pf-initials");
  var photoUrl = null;
  ui.renderState(loading, { tone: "busy", title: "Loading profile", text: "Fetching your teacher account…" });

  function set(id, value) { document.getElementById(id).textContent = value || "—"; }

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
      photoStatus.textContent = "Profile photos require a verified Supabase session.";
      return;
    }
    controls.hidden = false;
    ExamApp.portalProfilePhoto.load("teacher").then(function (blob) {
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
      ExamApp.portalProfilePhoto.upload("teacher", file).then(function () {
        return ExamApp.portalProfilePhoto.load("teacher");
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
      ExamApp.portalProfilePhoto.remove("teacher").then(function () {
        showPhoto(null);
        photoStatus.textContent = "Profile photo removed.";
      }).catch(function (err) {
        photoStatus.textContent = ui.errorMessage(err);
      }).then(function () { setPhotoBusy(false); });
    });
  }

  ExamApp.teacherShell.init("profile").then(function (ctx) {
    var p = ctx.profile;
    var session = ctx.session;
    var name = p.fullName || session.employeeId;
    set("pf-initials", name.split(/\s+/).map(function (part) { return part.charAt(0); }).slice(0, 2).join(""));
    set("pf-name", name);
    set("pf-meta", session.employeeId + (p.department ? " · " + p.department : ""));
    set("pf-id", session.employeeId);
    set("pf-title", p.title);
    set("pf-department", p.department);
    set("pf-email", p.email || session.maskedEmail);
    set("pf-status", p.status);
    configurePhoto(session);
    loading.hidden = true;
    document.getElementById("profile").hidden = false;
  }).catch(function (err) {
    loading.hidden = true;
    ui.showAlert(document.getElementById("page-alert"), {
      title: "Unable to load profile",
      message: ui.errorMessage(err),
    });
  });
})(window.ExamApp);
