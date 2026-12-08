/* ==========================================================================
   ICCT BIOMETRIC AUTHENTICATION VAULT — API contract (frontend facade)

   A separate security module. Vault pages talk to the future vault backend
   ONLY through ExamApp.vault.<method>(); calls go to the adapter selected by
   config.mode, exactly like ExamApp.api but with its own adapter registry.

     "mock" → js/vault/vault-mock.js   (browser simulation, NOT security)
     "live" → to be written against the approved endpoints below

   Submodules and the methods that serve them
     A. Facial Authentication      getFaceStatus, startFaceSession
     B. Fingerprint (WebAuthn)     getRegistrationOptions … verifyAuthentication
     C. Credential Registration    getRegistrationOptions, verifyRegistration
     D. Credential Verification    getAuthenticationOptions, verifyAuthentication
     E. Device Management          listCredentials, revokeCredential
     F. Authentication History     getAuthenticationHistory
     G. Recovery & Revocation      requestRecovery, getRecoveryRequest, revokeCredential
     H. Security Monitoring        getStatus (+ admin endpoints, server-side RBAC)

   Rules for every adapter
     • The SERVER decides. The browser never verifies a signature, a face, or
       an attestation, and never holds private keys or biometric data.
     • Signed-in methods take the session token first; a live adapter sends it
       as an HttpOnly cookie / Authorization header and the server derives the
       student from it. The browser never chooses whose credentials it touches.
     • Failures reject with ExamApp.ApiError(code, message, details).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ApiError = ExamApp.ApiError;

  /* PROPOSED HTTP contract — documentation for the live adapter only.
     Nothing here is deployed. "(+)" marks endpoints added to the brief.  */
  var ENDPOINTS = Object.freeze({
    getStatus:                { method: "GET",    path: "/api/biometric/status" },                    // (+)
    getRegistrationOptions:   { method: "POST",   path: "/api/biometric/register/options" },
    verifyRegistration:       { method: "POST",   path: "/api/biometric/register/verify" },
    getAuthenticationOptions: { method: "POST",   path: "/api/biometric/authenticate/options" },
    verifyAuthentication:     { method: "POST",   path: "/api/biometric/authenticate/verify" },
    listCredentials:          { method: "GET",    path: "/api/biometric/credentials" },
    revokeCredential:         { method: "DELETE", path: "/api/biometric/credentials/:id" },
    getAuthenticationHistory: { method: "GET",    path: "/api/biometric/authentication-history" },
    requestRecovery:          { method: "POST",   path: "/api/biometric/recovery/request" },
    getRecoveryRequest:       { method: "GET",    path: "/api/biometric/recovery/:reference" },        // (+)
    getFaceStatus:            { method: "GET",    path: "/api/biometric/face/status" },                // (+)
    startFaceSession:         { method: "POST",   path: "/api/biometric/face/session" },               // (+) provider hand-off
  });

  /* Method signatures (every adapter must implement all of them). */
  var METHODS = [
    "getStatus",                // (token) -> SecurityStatus
    "getRegistrationOptions",   // (token, { authenticatorType, consent:{accepted, policyVersion} }) -> CreationOptions
    "verifyRegistration",       // (token, { challengeId, credential, deviceName }) -> { credential: CredentialView, checks }
    "getAuthenticationOptions", // (token) -> RequestOptions
    "verifyAuthentication",     // (token, { challengeId, credential }) -> { verified: true, ... }   (mock: never)
    "listCredentials",          // (token) -> [CredentialView]
    "revokeCredential",         // (token, credentialId, reason) -> CredentialView
    "getAuthenticationHistory", // (token, { limit }) -> [AuthEvent]
    "requestRecovery",          // ({ studentId, ownershipToken, scenario, explanation }) -> RecoveryRequest
    "getRecoveryRequest",       // (studentId, reference) -> RecoveryRequest
    "getFaceStatus",            // (token) -> { providerConfigured, enrolled, consent }
    "startFaceSession",         // (token, { purpose: "enroll"|"verify", consent }) -> { providerSession }  (mock: PROVIDER_NOT_CONFIGURED)
  ];

  /* Recovery scenarios offered to students (server validates the value). */
  var RECOVERY_SCENARIOS = Object.freeze([
    { value: "lost-device",      label: "Lost device",                 text: "The phone, laptop or security key with my passkey is lost or stolen." },
    { value: "sensor-broken",    label: "Broken fingerprint sensor",   text: "My device's fingerprint reader no longer works." },
    { value: "camera-unavailable", label: "Camera unavailable",        text: "I have no working camera for face verification." },
    { value: "verification-failing", label: "Biometric keeps failing", text: "My fingerprint or face is repeatedly not accepted." },
    { value: "device-replaced",  label: "Device replacement",          text: "I replaced my device and need to move my sign-in to the new one." },
    { value: "lost-all-access",  label: "Lost access to all credentials", text: "None of my registered biometric credentials can be used." },
  ]);

  var adapters = {};

  function current() {
    var adapter = adapters[ExamApp.config.mode];
    if (!adapter) throw new ApiError("NO_ADAPTER", "No Biometric Vault adapter registered for mode \"" + ExamApp.config.mode + "\".");
    return adapter;
  }

  var vault = {
    ENDPOINTS: ENDPOINTS,
    RECOVERY_SCENARIOS: RECOVERY_SCENARIOS,
    registerAdapter: function (mode, adapter) {
      METHODS.forEach(function (m) {
        if (typeof adapter[m] !== "function") throw new Error("Vault adapter \"" + mode + "\" is missing " + m + "()");
      });
      adapters[mode] = adapter;
    },
    isMock: function () { return ExamApp.config.mode === "mock"; },
  };

  METHODS.forEach(function (name) {
    vault[name] = function () {
      if (!ExamApp.config.vault.enabled) {
        return Promise.reject(new ApiError("VAULT_DISABLED", "Biometric features are unavailable until they are approved."));
      }
      var args = arguments;
      return Promise.resolve().then(function () {
        var adapter = current();
        return adapter[name].apply(adapter, args);
      });
    };
  });

  ExamApp.vault = Object.freeze(vault);
})(window.ExamApp);
