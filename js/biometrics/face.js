/* ==========================================================================
   Facial authentication — camera handling only.

   A browser camera feed is NOT reliable identity verification by itself.
   Matching and liveness (anti-spoofing) must be done by a server-side
   face verification service. This module:
     • checks support and asks for camera permission,
     • shows a live preview in the page,
     • stops the camera when done.
   It NEVER captures, stores or uploads frames. A future live adapter
   would hand the stream to the vendor's liveness SDK instead.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  /* -> { available, reason } reason: null | "insecure-context" | "unsupported" */
  function capability() {
    if (!window.isSecureContext) return { available: false, reason: "insecure-context" };
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return { available: false, reason: "unsupported" };
    return { available: true, reason: null };
  }

  /* -> Promise<"granted" | "denied" | "prompt" | "unknown"> (no prompt shown) */
  function permissionState() {
    if (!navigator.permissions || !navigator.permissions.query) return Promise.resolve("unknown");
    return navigator.permissions.query({ name: "camera" }).then(function (s) { return s.state; }, function () { return "unknown"; });
  }

  function classify(err) {
    var name = err && err.name;
    if (name === "NotAllowedError" || name === "PermissionDeniedError") return "permission-denied";
    if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") return "no-camera";
    if (name === "NotReadableError" || name === "TrackStartError") return "camera-busy";
    if (name === "SecurityError") return "insecure-context";
    return "error";
  }

  /* Start the front camera into <video>. Resolves with the MediaStream. */
  function start(video) {
    var cap = capability();
    if (!cap.available) return Promise.reject({ kind: cap.reason });
    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    }).then(function (stream) {
      video.srcObject = stream;
      video.muted = true;
      video.setAttribute("playsinline", "");
      // Don't block on play(): it can stay pending (background tab, autoplay
      // policy) even though the camera is live.
      var play = video.play();
      if (play && play.catch) play.catch(function () { /* preview only */ });
      return stream;
    }, function (err) {
      throw { kind: classify(err), cause: err };
    });
  }

  function stop(stream, video) {
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    if (video) video.srcObject = null;
  }

  ExamApp.face = Object.freeze({
    capability: capability,
    permissionState: permissionState,
    start: start,
    stop: stop,
  });
})(window.ExamApp);
