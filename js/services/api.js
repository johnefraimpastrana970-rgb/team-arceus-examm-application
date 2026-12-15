/* ==========================================================================
   API facade — the ONLY entry point pages use to talk to "the server".

   Pages call ExamApp.api.<method>(); portals use the live adapter selected
   by config.mode.
   The live adapter is intentionally partial during migration: methods not
   yet backed by Supabase reject instead of falling back to browser mocks.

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

  function activeMode() {
    var session = ExamApp.auth && ExamApp.auth.getSession && ExamApp.auth.getSession();
    var cloudSession = session && (session.identitySession || session.identityUserId || session.identityProfile);
    return ExamApp.config.mode === "live" || cloudSession ? "live" : ExamApp.config.mode;
  }

  function current(method) {
    var mode = activeMode();
    var adapter = adapters[mode];
    if (!adapter) {
      if (mode === "live") throw new ApiError("FEATURE_UNAVAILABLE", "This Student Portal feature has not been migrated to Supabase yet.", { method: method });
      throw new ApiError("NO_ADAPTER", "No API adapter registered for mode \"" + mode + "\".");
    }
    if (typeof adapter[method] !== "function") {
      throw new ApiError("FEATURE_UNAVAILABLE", "This Student Portal feature has not been migrated to Supabase yet.", { method: method });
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
    registerPartialAdapter: function (mode, adapter) {
      if (mode !== "live" || !adapter || typeof adapter !== "object") {
        throw new Error("Partial adapters may only be registered for live mode.");
      }
      Object.keys(adapter).forEach(function (name) {
        if (METHODS.indexOf(name) === -1 || typeof adapter[name] !== "function") {
          throw new Error("Invalid partial API adapter method: " + name);
        }
      });
      adapters[mode] = Object.assign({}, adapters[mode] || {}, adapter);
    },
    isMock: function () {
      return activeMode() === "mock";
    },
  };

  METHODS.forEach(function (name) {
    api[name] = function () {
      var args = arguments;
      return Promise.resolve().then(function () {
        var adapter = current(name);
        return adapter[name].apply(adapter, args);
      });
    };
  });

  ExamApp.ApiError = ApiError;
  ExamApp.api = api;
})(window.ExamApp);
