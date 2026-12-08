/* ==========================================================================
   Passkey / fingerprint — WebAuthn device ceremony.

   The browser shows the device's NATIVE prompt (fingerprint, face unlock,
   PIN, security key). The fingerprint never leaves the device; the browser
   only returns a signed assertion. That assertion proves nothing until the
   SERVER verifies its signature against the stored public key.

   This module never decides whether a student is authenticated.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  function toB64url(buffer) {
    var bytes = new Uint8Array(buffer);
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromB64url(str) {
    var s = str.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    var bin = atob(s);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* -> { available, platform, reason }
     reason: null | "insecure-context" | "unsupported"
     platform=false means no built-in fingerprint/face unlock was detected;
     a phone or security key may still work, so we let the student try.  */
  function capability() {
    if (!window.isSecureContext) {
      return Promise.resolve({ available: false, platform: false, reason: "insecure-context" });
    }
    if (!window.PublicKeyCredential || !navigator.credentials) {
      return Promise.resolve({ available: false, platform: false, reason: "unsupported" });
    }
    var probe = PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable
      ? PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
      : Promise.resolve(false);
    // Some browsers never settle this promise; don't leave the UI "checking".
    var check = Promise.race([probe, new Promise(function (resolve) { setTimeout(function () { resolve(false); }, 1500); })]);
    return check.then(function (platform) {
      return { available: true, platform: !!platform, reason: null };
    }, function () {
      return { available: true, platform: false, reason: null };
    });
  }

  /* Classify DOMExceptions so the UI can tell cancel from failure. */
  function classify(err) {
    var name = err && err.name;
    if (name === "NotAllowedError" || name === "AbortError") return "cancelled";   // dismissed or timed out
    if (name === "InvalidStateError") return "already-registered";
    if (name === "NotSupportedError") return "unsupported";
    if (name === "SecurityError") return "insecure-context";
    return "error";
  }

  /* options: from api.getPasskeyOptions(). Resolves with a serialisable
     credential for the server; rejects with { kind, cause }.            */
  function run(options) {
    var p;
    /* Optional fields (used by the Biometric Vault; absent for sign-in):
       rpId, excludeCredentialIds, authenticatorAttachment, residentKey,
       attestation, userVerification.                                       */
    var toDescriptors = function (ids) {
      return (ids || []).map(function (id) { return { type: "public-key", id: fromB64url(id) }; });
    };
    if (options.mode === "create") {
      var selection = { userVerification: options.userVerification || "required", residentKey: options.residentKey || "preferred" };
      if (options.authenticatorAttachment) selection.authenticatorAttachment = options.authenticatorAttachment;
      var rp = { name: options.rpName };
      if (options.rpId) rp.id = options.rpId;
      p = navigator.credentials.create({
        publicKey: {
          challenge: options.challenge,
          rp: rp,
          user: options.user,
          pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
          authenticatorSelection: selection,
          excludeCredentials: toDescriptors(options.excludeCredentialIds),
          timeout: options.timeoutMs,
          attestation: options.attestation || "none",
        },
      });
    } else {
      var request = {
        challenge: options.challenge,
        allowCredentials: toDescriptors(options.allowCredentialIds),
        userVerification: options.userVerification || "required",
        timeout: options.timeoutMs,
      };
      if (options.rpId) request.rpId = options.rpId;
      p = navigator.credentials.get({ publicKey: request });
    }

    return p.then(function (cred) {
      if (!cred) throw { kind: "cancelled" };
      var r = cred.response;
      // Registration responses expose authenticator data through a method.
      var authData = r.authenticatorData || (typeof r.getAuthenticatorData === "function" ? r.getAuthenticatorData() : null);
      return {
        mode: options.mode,
        id: toB64url(cred.rawId),
        type: cred.type,
        authenticatorAttachment: cred.authenticatorAttachment || null,
        transports: typeof r.getTransports === "function" ? r.getTransports() : [],
        clientDataJSON: toB64url(r.clientDataJSON),
        authenticatorData: authData ? toB64url(authData) : null,
        signature: r.signature ? toB64url(r.signature) : null,
        userHandle: r.userHandle ? toB64url(r.userHandle) : null,
        attestationObject: r.attestationObject ? toB64url(r.attestationObject) : null,
      };
    }, function (err) {
      throw { kind: classify(err), cause: err };
    });
  }

  /* Extra feature probes for the Vault's compatibility panel. Each resolves
     true | false | null (null = the browser can't tell). Never throws.    */
  function features() {
    var PKC = window.PublicKeyCredential;
    var settle = function (fn) {
      if (!PKC || typeof fn !== "function") return Promise.resolve(null);
      var probe;
      try { probe = Promise.resolve(fn.call(PKC)); } catch (e) { return Promise.resolve(null); }
      return Promise.race([probe, new Promise(function (r) { setTimeout(function () { r(null); }, 1500); })])
        .then(function (v) { return v; }, function () { return null; });
    };
    return Promise.all([
      settle(PKC && PKC.isConditionalMediationAvailable),
      settle(PKC && PKC.getClientCapabilities),
    ]).then(function (res) {
      var caps = res[1] && typeof res[1] === "object" ? res[1] : {};
      return {
        conditionalMediation: res[0],
        hybridTransport: "hybridTransport" in caps ? !!caps.hybridTransport : null,
      };
    });
  }

  ExamApp.passkey = Object.freeze({ capability: capability, run: run, features: features, toB64url: toB64url, fromB64url: fromB64url });
})(window.ExamApp);
