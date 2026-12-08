/* ==========================================================================
   API facade — the ONLY entry point pages use to talk to "the server".

   Pages call ExamApp.api.<method>(); the call is forwarded to the adapter
   selected by config.mode. Today only the MOCK adapter exists
   (js/services/mock-api.js). A live adapter must implement the same
   methods against the approved backend and register itself with
   ExamApp.api.registerAdapter("live", adapter).

   Every method returns a Promise. Failures reject with ExamApp.ApiError.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  function ApiError(code, message, details) {
    this.name = "ApiError";
    this.code = code;
    this.message = message;
    this.details = details || {};
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  /* Methods every adapter must provide (documented contract). */
  var METHODS = [
    // Registration
    "lookupStudent",            // (studentId) -> { studentId, maskedName, program, yearLevel }
    "startRegistration",        // ({ studentId, gclassEmail, recoveryEmail?, phone? }) -> OtpChallenge
    // OTP (shared by every flow)
    "verifyOtp",                // (challengeId, code) -> { purpose, ...result }
    "resendOtp",                // (challengeId) -> OtpChallenge
    // Login
    "startLogin",               // (studentId) -> LoginTransaction
    "sendLoginOtp",             // (loginId, "primary" | "recovery") -> OtpChallenge
    "getPasskeyOptions",        // (loginId) -> { mode: "create" | "get", publicKey }
    "verifyPasskey",            // (loginId, credential) -> LoginTransaction
    "verifyFace",               // (loginId, livenessPayload) -> LoginTransaction
    "bypassFactor",             // (loginId, factor) -> LoginTransaction   [mock only]
    "completeLogin",            // (loginId) -> Session
    // Signed-in area
    "getProfile",               // (sessionToken) -> Profile { studentId, fullName, program, yearLevel, section, academicYear, semester, enrollmentStatus, gclassEmail, … }
    "getCalendarEvents",        // (sessionToken, fromISO, toISO) -> [{ id, title, start, end, type, location? }]
    "endSession",               // (sessionToken) -> { ended }
    "getSessionStatus",         // (sessionToken) -> { studentId, issuedAt, expiresAt, reauthenticatedAt }
    "startStepUp",              // (sessionToken) -> OtpChallenge; verifyOtp -> { purpose: "step-up", reauthenticatedAt }
    // Proof of Gmail ownership for signed-out flows (e.g. biometric recovery)
    "startOwnershipCheck",      // (studentId) -> OtpChallenge; verifyOtp -> { purpose: "ownership", ownershipToken, studentId }
    // Recovery contacts
    "startManageContacts",      // (studentId) -> OtpChallenge (to registered Gmail)
    "getContacts",              // (manageToken) -> Contacts
    "startRecoveryEmailVerification", // (manageToken, email) -> OtpChallenge
    "savePhone",                // (manageToken, phone | "") -> Contacts
    // Email change appeals
    "submitAppeal",             // ({ studentId, currentEmail, requestedEmail, reason, explanation }) -> Appeal
    "getAppeal",                // (studentId, reference) -> Appeal
  ];

  var adapters = {};

  function current() {
    var adapter = adapters[ExamApp.config.mode];
    if (!adapter) {
      throw new ApiError("NO_ADAPTER", "No API adapter registered for mode \"" + ExamApp.config.mode + "\".");
    }
    return adapter;
  }

  var api = {
    registerAdapter: function (mode, adapter) {
      METHODS.forEach(function (m) {
        if (typeof adapter[m] !== "function") throw new Error("Adapter \"" + mode + "\" is missing " + m + "()");
      });
      adapters[mode] = adapter;
    },
    isMock: function () {
      return ExamApp.config.mode === "mock";
    },
  };

  METHODS.forEach(function (name) {
    api[name] = function () {
      var args = arguments;
      return Promise.resolve().then(function () {
        var adapter = current();
        return adapter[name].apply(adapter, args);
      });
    };
  });

  ExamApp.ApiError = ApiError;
  ExamApp.api = api;
})(window.ExamApp);
