/* ==========================================================================
   ⚠ BIOMETRIC VAULT — MOCK ADAPTER. FRONTEND SIMULATION ONLY. NOT SECURITY.

   Simulates the future vault service so the interface can be built and
   tested. It is deliberately incapable of authenticating anyone:

   • It stores PUBLIC credential METADATA only (credential ID, device name,
     dates, status) in this browser's localStorage under VAULT_KEY. It is not
     a database. There is no public key (the real server would store it), no
     private key (never leaves the authenticator), and no biometric data of
     any kind — none is ever received.
   • It performs the checks that are possible without the server's key
     store (challenge match, single use, expiry, origin, credential owner,
     user-verification flag) so the UI shows realistic outcomes — and then
     ALWAYS stops at signature verification with
     SERVER_VERIFICATION_UNAVAILABLE. Nothing in mock mode is ever reported
     as a successful biometric authentication.
   • Face enrollment/verification answers PROVIDER_NOT_CONFIGURED.
   • Sessions and Gmail ownership are checked through ExamApp.mockAuthority
     (stand-in for server-to-server token introspection).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  if (ExamApp.config.mode !== "mock" || !ExamApp.mockAuthority || !ExamApp.vault) return;

  var ApiError = ExamApp.ApiError;
  var vcfg = ExamApp.config.vault;
  var authority = ExamApp.mockAuthority;
  var V = ExamApp.validate;
  var VAULT_KEY = "icct-exam.vault.mock.v1";
  var RP_NAME = "ICCT Engineering Online Examination";
  var DAY = 864e5;
  var REVOKE_REASONS = ["lost-device", "replaced", "no-longer-used", "compromised", "other"];
  var OPEN = ["pending", "under-review"];

  /* ---- helpers ---------------------------------------------------------- */

  function now() { return Date.now(); }
  function iso(t) { return new Date(t).toISOString(); }

  function delay(value) {
    var ms = 300 + Math.floor(Math.random() * 300);
    return new Promise(function (resolve) { setTimeout(function () { resolve(value); }, ms); });
  }

  function randomBytes(n) { var b = new Uint8Array(n); crypto.getRandomValues(b); return b; }

  function randomId(len) {
    var alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var bytes = randomBytes(len), out = "";
    for (var i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }

  function b64url(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromB64url(str) {
    var s = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function clean(text, max) {
    return String(text == null ? "" : text).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);
  }

  /* Wrap a synchronous handler so it answers like a network call. */
  function endpoint(fn) {
    return function () {
      var args = arguments;
      try { return delay(fn.apply(null, args)); }
      catch (err) { return delay().then(function () { throw err; }); }
    };
  }

  /* ---- persisted mock state (NOT a database) ----------------------------- */

  function seed() {
    var t = now();
    var id = "seed_" + b64url(randomBytes(18));
    var device = "Old Android phone (mock seed)";
    return {
      credentials: (function () {
        var c = {};
        c[id] = {
          credentialId: id, studentId: "24-10005", method: "passkey",
          authenticatorType: "cross-platform", deviceName: device, transports: ["hybrid"],
          createdAt: iso(t - 50 * DAY), lastUsedAt: null, lastAttemptAt: iso(t - 9 * DAY),
          status: "revoked", verification: "seed", backupEligible: true, backedUp: true,
          source: "seed", revocation: { at: iso(t - 10 * DAY), reason: "lost-device", by: "student" },
        };
        return c;
      })(),
      history: [
        { id: "evt_SEED3", studentId: "24-10005", at: iso(t - 9 * DAY), type: "authentication", outcome: "rejected", method: "passkey",
          credentialId: id, deviceName: device, detail: "A revoked credential was presented at sign-in.", suspicious: true },
        { id: "evt_SEED2", studentId: "24-10005", at: iso(t - 10 * DAY), type: "revocation", outcome: "revoked", method: "passkey",
          credentialId: id, deviceName: device, detail: "Removed by the student (lost device).", suspicious: false },
        { id: "evt_SEED1", studentId: "24-10005", at: iso(t - 50 * DAY), type: "registration", outcome: "seed", method: "passkey",
          credentialId: id, deviceName: device, detail: "Demonstration record created by the mock seed.", suspicious: false },
      ],
      challenges: {},
      consents: {},
      recovery: {},
      userHandles: {},
    };
  }

  var memoryState = null;

  function load() {
    var state = null;
    try { var raw = localStorage.getItem(VAULT_KEY); if (raw) state = JSON.parse(raw); } catch (e) { /* blocked */ }
    if (!state) { if (!memoryState) memoryState = seed(); state = memoryState; }
    ["credentials", "challenges", "consents", "recovery", "userHandles"].forEach(function (k) { state[k] = state[k] || {}; });
    state.history = state.history || [];
    return state;
  }

  function save(state) {
    memoryState = state;
    // Drop expired challenges so the store doesn't grow. Used ones are kept
    // until then so a replay is recognised (and flagged) rather than "unknown".
    Object.keys(state.challenges).forEach(function (k) {
      if (now() > state.challenges[k].expiresAt + 60000) delete state.challenges[k];
    });
    try { localStorage.setItem(VAULT_KEY, JSON.stringify(state)); } catch (e) { /* memory only */ }
    try { window.dispatchEvent(new CustomEvent("mock:changed")); } catch (e) { /* old browsers */ }
  }

  /* ---- domain helpers --------------------------------------------------- */

  function logEvent(state, studentId, type, outcome, extra) {
    extra = extra || {};
    var e = {
      id: "evt_" + randomId(12), studentId: studentId, at: iso(now()),
      type: type, outcome: outcome, method: extra.method || "passkey",
      credentialId: extra.credentialId || null, deviceName: extra.deviceName || null,
      detail: extra.detail || "", suspicious: !!extra.suspicious,
    };
    state.history.unshift(e);
    state.history = state.history.slice(0, 300);
    return e;
  }

  /* Record a rejected proof (counts toward the temporary block), then throw. */
  function reject(state, studentId, code, message, extra) {
    extra = extra || {};
    logEvent(state, studentId, extra.type || "authentication", "rejected", {
      credentialId: extra.credentialId, deviceName: extra.deviceName,
      detail: extra.detail || message, suspicious: extra.suspicious !== false,
    });
    save(state);
    return new ApiError(code, message, extra.details);
  }

  function credentialView(c) {
    return {
      credentialId: c.credentialId,
      credentialIdShort: c.credentialId.slice(0, 12) + "…",
      method: c.method, authenticatorType: c.authenticatorType,
      deviceName: c.deviceName, transports: (c.transports || []).slice(),
      createdAt: c.createdAt, lastUsedAt: c.lastUsedAt, lastAttemptAt: c.lastAttemptAt,
      status: c.status, verification: c.verification,
      backupEligible: c.backupEligible, backedUp: c.backedUp, source: c.source,
      revocation: c.revocation ? { at: c.revocation.at, reason: c.revocation.reason, by: c.revocation.by } : null,
      // publicKey: never sent to the browser. The live server keeps it.
    };
  }

  function recoveryView(r) {
    return {
      reference: r.reference, studentId: r.studentId, scenario: r.scenario,
      status: r.status, submittedAt: r.submittedAt, history: r.history.slice(),
    };
  }

  function credsFor(state, sid) {
    return Object.keys(state.credentials).map(function (k) { return state.credentials[k]; })
      .filter(function (c) { return c.studentId === sid; });
  }

  function activeFor(state, sid) {
    return credsFor(state, sid).filter(function (c) { return c.status === "active"; });
  }

  function session(token) { return authority.resolveSession(token); }   // throws SESSION_INVALID

  function requireFresh(sess) {
    if (!sess.reauthenticatedAt || now() - sess.reauthenticatedAt > vcfg.reauthWindowSeconds * 1000) {
      throw new ApiError("REAUTH_REQUIRED", "For your security, confirm it's you before changing biometric credentials.");
    }
  }

  function requireConsent(consent) {
    if (!consent || consent.accepted !== true || consent.policyVersion !== vcfg.consentPolicyVersion) {
      throw new ApiError("CONSENT_REQUIRED", "Read and accept the biometric privacy notice before enrolling.");
    }
  }

  function recordConsent(state, sid, method) {
    state.consents[sid] = state.consents[sid] || {};
    var prev = state.consents[sid][method];
    if (prev && prev.policyVersion === vcfg.consentPolicyVersion) return;
    state.consents[sid][method] = { policyVersion: vcfg.consentPolicyVersion, acceptedAt: iso(now()) };
    logEvent(state, sid, "consent", "recorded", { method: method, detail: "Accepted privacy notice " + vcfg.consentPolicyVersion + "." });
  }

  function rejectedRecently(state, sid) {
    var since = now() - vcfg.rejectedWindowMinutes * 60000;
    return state.history.filter(function (e) {
      return e.studentId === sid && e.outcome === "rejected" && Date.parse(e.at) > since;
    });
  }

  function enforceRateLimit(state, sid) {
    var recent = rejectedRecently(state, sid);
    if (recent.length >= vcfg.maxRejectedAttempts) {
      var oldest = Date.parse(recent[recent.length - 1].at);
      var retryAt = oldest + vcfg.rejectedWindowMinutes * 60000;
      logEvent(state, sid, "authentication", "blocked", { detail: "Attempt blocked after repeated rejected proofs.", suspicious: true });
      save(state);
      throw new ApiError("RATE_LIMITED", "Too many rejected attempts. Biometric verification is paused for this account until " +
        new Date(retryAt).toLocaleTimeString() + ". Your other sign-in options are not affected.", { retryAt: retryAt });
    }
  }

  function makeChallenge(state, sid, type, extra) {
    var ch = {
      id: "vch_" + randomId(16), studentId: sid, type: type,
      challenge: b64url(randomBytes(32)),
      expiresAt: now() + vcfg.challengeTtlSeconds * 1000, used: false,
    };
    Object.keys(extra || {}).forEach(function (k) { ch[k] = extra[k]; });
    state.challenges[ch.id] = ch;
    return ch;
  }

  /* Single use + expiry + ownership of the challenge (replay protection). */
  function takeChallenge(state, sid, challengeId, type) {
    var ch = state.challenges[challengeId];
    if (!ch || ch.studentId !== sid || ch.type !== type) {
      throw new ApiError("CHALLENGE_NOT_FOUND", "This verification request was not found. Start again.");
    }
    if (ch.used) {
      throw reject(state, sid, "CHALLENGE_REPLAYED", "This verification request was already used. A response can only be submitted once.",
        { detail: "Replay of a used challenge was refused." });
    }
    if (now() > ch.expiresAt) {
      ch.used = true; save(state);
      throw new ApiError("CHALLENGE_EXPIRED", "The verification request expired. Start again.");
    }
    ch.used = true;
    return ch;
  }

  /* clientDataJSON: type, challenge and origin must match. */
  function checkClientData(state, sid, credential, ch, expectType, kind) {
    var cd;
    try { cd = JSON.parse(new TextDecoder().decode(fromB64url(credential.clientDataJSON))); }
    catch (e) { cd = null; }
    var problem = !cd ? "The device response could not be read."
      : cd.type !== expectType ? "The device response is of the wrong type."
      : cd.challenge !== ch.challenge ? "The device response does not answer this request."
      : cd.origin !== window.location.origin ? "The device response came from a different website (" + clean(cd.origin, 80) + ")."
      : null;
    if (problem) {
      throw reject(state, sid, "CLIENT_DATA_INVALID", problem, { type: kind, detail: problem, credentialId: credential && credential.id });
    }
    return ["Response type", "Challenge match", "Origin " + window.location.origin, "Single use / not expired"];
  }

  /* Flags byte of authenticatorData (byte 32). Reported by the device; the
     live server re-reads it from the signed data. */
  function readFlags(authDataB64) {
    if (!authDataB64) return null;
    try {
      var b = fromB64url(authDataB64);
      if (b.length < 37) return null;
      var f = b[32];
      return { up: !!(f & 0x01), uv: !!(f & 0x04), be: !!(f & 0x08), bs: !!(f & 0x10) };
    } catch (e) { return null; }
  }

  function newCredential(sid, credential, flags, extra) {
    return {
      credentialId: credential.id, studentId: sid, method: "passkey",
      authenticatorType: credential.authenticatorAttachment || extra.authenticatorType || "unknown",
      deviceName: extra.deviceName, transports: (credential.transports || []).slice(0, 6),
      createdAt: iso(now()), lastUsedAt: null, lastAttemptAt: null,
      status: "active", verification: "unverified-mock",
      backupEligible: flags ? flags.be : null, backedUp: flags ? flags.bs : null,
      source: extra.source, revocation: null,
    };
  }

  function revoke(state, c, reason, by) {
    c.status = "revoked";
    c.revocation = { at: iso(now()), reason: reason, by: by };
  }

  /* ---- adapter ------------------------------------------------------------ */

  var adapter = {

    /* H. Security monitoring ------------------------------------------- */
    getStatus: endpoint(function (token) {
      var s = session(token);
      var state = load();
      var sid = s.studentId;
      var all = credsFor(state, sid);
      var active = all.filter(function (c) { return c.status === "active"; });
      var events = state.history.filter(function (e) { return e.studentId === sid; });
      var rejected24 = events.filter(function (e) { return e.outcome === "rejected" && Date.parse(e.at) > now() - DAY; });
      var suspicious30 = events.filter(function (e) { return e.suspicious && Date.parse(e.at) > now() - 30 * DAY; });
      var lastAttempt = events.filter(function (e) { return e.type === "authentication"; })[0] || null;
      var open = Object.keys(state.recovery).map(function (k) { return state.recovery[k]; })
        .filter(function (r) { return r.studentId === sid && OPEN.indexOf(r.status) !== -1; })[0] || null;
      var fresh = !!s.reauthenticatedAt && now() - s.reauthenticatedAt <= vcfg.reauthWindowSeconds * 1000;

      var alerts = [];
      if (!active.length) alerts.push({ level: "info", code: "NOT_ENROLLED", message: "No biometric credential is enrolled. Enrollment is optional." });
      if (active.length === 1) alerts.push({ level: "info", code: "SINGLE_DEVICE", message: "Only one device is enrolled. If you lose it, you'll need Gmail recovery — consider adding a second device." });
      if (rejected24.length) alerts.push({ level: "warning", code: "REJECTED_ATTEMPTS", message: rejected24.length + " rejected verification attempt(s) in the last 24 hours." });
      if (suspicious30.length) alerts.push({ level: "warning", code: "SUSPICIOUS_ACTIVITY", message: suspicious30.length + " suspicious event(s) in the last 30 days. Review your authentication history." });
      if (open) alerts.push({ level: "info", code: "RECOVERY_OPEN", message: "Recovery request " + open.reference + " is " + open.status.replace("-", " ") + "." });
      alerts.push({ level: "mock", code: "SERVER_NOT_CONNECTED", message: "The vault server is not connected, so no signature can be verified. Mock mode never reports a biometric check as successful." });

      return {
        studentId: sid,
        activeCount: active.length,
        revokedCount: all.length - active.length,
        lastAttemptAt: lastAttempt ? lastAttempt.at : null,
        lastAttemptOutcome: lastAttempt ? lastAttempt.outcome : null,
        lastVerifiedAt: null,
        rejected24h: rejected24.length,
        suspicious30d: suspicious30.length,
        faceProviderConfigured: !!vcfg.faceProvider,
        serverVerification: "unavailable",
        enrollmentRequired: vcfg.enrollmentRequired,
        reauthFresh: fresh,
        openRecovery: open ? recoveryView(open) : null,
        consent: JSON.parse(JSON.stringify(state.consents[sid] || {})),
        alerts: alerts,
      };
    }),

    /* C. Credential registration --------------------------------------- */
    getRegistrationOptions: endpoint(function (token, input) {
      input = input || {};
      var s = session(token);
      requireConsent(input.consent);
      requireFresh(s);
      var state = load();
      var sid = s.studentId;
      var active = activeFor(state, sid);
      if (active.length >= vcfg.maxActiveCredentials) {
        throw new ApiError("CREDENTIAL_LIMIT", "You already have " + active.length + " active devices. Remove one before adding another.");
      }
      recordConsent(state, sid, "passkey");
      state.userHandles[sid] = state.userHandles[sid] || b64url(randomBytes(16));   // opaque, not the Student ID
      var type = input.authenticatorType === "platform" || input.authenticatorType === "cross-platform" ? input.authenticatorType : null;
      var ch = makeChallenge(state, sid, "create", { authenticatorType: type });
      save(state);
      return {
        challengeId: ch.id, mode: "create",
        challenge: fromB64url(ch.challenge),
        rpName: RP_NAME,
        user: { id: fromB64url(state.userHandles[sid]), name: sid, displayName: sid },
        excludeCredentialIds: active.map(function (c) { return c.credentialId; }),
        authenticatorAttachment: type || undefined,
        residentKey: "preferred", userVerification: "required", attestation: "none",
        timeoutMs: 60000, expiresAt: ch.expiresAt,
      };
    }),

    verifyRegistration: endpoint(function (token, input) {
      input = input || {};
      var s = session(token);
      requireFresh(s);
      var state = load();
      var sid = s.studentId;
      var ch = takeChallenge(state, sid, input.challengeId, "create");
      var cred = input.credential;
      if (!cred || cred.mode !== "create" || !cred.id) {
        throw reject(state, sid, "CREDENTIAL_INVALID", "The device did not return a new credential.", { type: "registration", suspicious: false });
      }
      var checks = checkClientData(state, sid, cred, ch, "webauthn.create", "registration");
      if (state.credentials[cred.id]) {
        throw reject(state, sid, "CREDENTIAL_EXISTS", "This credential is already registered.", { type: "registration", credentialId: cred.id });
      }
      var flags = readFlags(cred.authenticatorData);
      if (flags && !flags.uv) {
        throw reject(state, sid, "USER_VERIFICATION_MISSING",
          "Your device created a key without checking it was you (no fingerprint, face or PIN). Use a device with a screen lock or biometric.",
          { type: "registration", suspicious: false });
      }
      if (flags) checks.push("User verified by device (flag)");

      var record = newCredential(sid, cred, flags, {
        authenticatorType: ch.authenticatorType,
        deviceName: clean(input.deviceName, 60) || "Unnamed device",
        source: "vault",
      });
      state.credentials[record.credentialId] = record;
      logEvent(state, sid, "registration", "registered-unverified", {
        credentialId: record.credentialId, deviceName: record.deviceName,
        detail: "Device created the passkey. Attestation and public key NOT verified (mock server).",
      });
      save(state);
      return {
        credential: credentialView(record),
        checks: checks,
        pending: ["Attestation & public-key storage (vault server)"],
      };
    }),

    /* D. Credential verification --------------------------------------- */
    getAuthenticationOptions: endpoint(function (token) {
      var s = session(token);
      var state = load();
      var sid = s.studentId;
      enforceRateLimit(state, sid);
      var active = activeFor(state, sid);
      if (!active.length) throw new ApiError("NO_CREDENTIALS", "No active fingerprint / passkey is enrolled for your account.");
      var ch = makeChallenge(state, sid, "get");
      save(state);
      return {
        challengeId: ch.id, mode: "get",
        challenge: fromB64url(ch.challenge),
        allowCredentialIds: active.map(function (c) { return c.credentialId; }),
        userVerification: "required", timeoutMs: 60000, expiresAt: ch.expiresAt,
      };
    }),

    verifyAuthentication: endpoint(function (token, input) {
      input = input || {};
      var s = session(token);
      var state = load();
      var sid = s.studentId;
      enforceRateLimit(state, sid);
      var ch = takeChallenge(state, sid, input.challengeId, "get");
      var cred = input.credential;
      if (!cred || cred.mode !== "get" || !cred.id) {
        throw reject(state, sid, "CREDENTIAL_INVALID", "The device did not return a sign-in response.", { suspicious: false });
      }
      var checks = checkClientData(state, sid, cred, ch, "webauthn.get", "authentication");
      var rec = state.credentials[cred.id];
      if (!rec || rec.studentId !== sid) {
        throw reject(state, sid, "CREDENTIAL_UNKNOWN", "This credential is not registered to your account.", { credentialId: cred.id });
      }
      if (rec.status !== "active") {
        throw reject(state, sid, "CREDENTIAL_REVOKED", "This credential was revoked and can no longer be used.",
          { credentialId: rec.credentialId, deviceName: rec.deviceName });
      }
      checks.push("Credential belongs to you and is active");
      var flags = readFlags(cred.authenticatorData);
      if (flags && !flags.uv) {
        throw reject(state, sid, "USER_VERIFICATION_MISSING", "Your device did not confirm it was you (no fingerprint, face or PIN).",
          { credentialId: rec.credentialId, deviceName: rec.deviceName, suspicious: false });
      }
      if (flags) checks.push("User verified by device (flag)");

      rec.lastAttemptAt = iso(now());
      logEvent(state, sid, "authentication", "server-unavailable", {
        credentialId: rec.credentialId, deviceName: rec.deviceName,
        detail: "Pre-checks passed. Signature NOT verified — vault server not connected.",
      });
      save(state);
      throw new ApiError("SERVER_VERIFICATION_UNAVAILABLE",
        "Your device signed the challenge and the basic checks passed, but only the vault server can verify the signature. You were not authenticated.",
        { checks: checks, pending: ["Signature against the stored public key", "Signature counter (clone detection)"] });
    }),

    /* E. Device management --------------------------------------------- */
    listCredentials: endpoint(function (token) {
      var s = session(token);
      return credsFor(load(), s.studentId).sort(function (a, b) {
        if (a.status !== b.status) return a.status === "active" ? -1 : 1;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      }).map(credentialView);
    }),

    revokeCredential: endpoint(function (token, credentialId, reason) {
      var s = session(token);
      requireFresh(s);
      var state = load();
      var c = state.credentials[credentialId];
      // Another student's credential looks exactly like a missing one.
      if (!c || c.studentId !== s.studentId) throw new ApiError("CREDENTIAL_NOT_FOUND", "That credential was not found on your account.");
      if (c.status === "revoked") throw new ApiError("ALREADY_REVOKED", "That credential is already revoked.");
      var r = REVOKE_REASONS.indexOf(reason) !== -1 ? reason : "other";
      revoke(state, c, r, "student");
      logEvent(state, s.studentId, "revocation", "revoked", {
        credentialId: c.credentialId, deviceName: c.deviceName, detail: "Removed by the student (" + r.replace(/-/g, " ") + ").",
      });
      save(state);
      return credentialView(c);
    }),

    /* F. Authentication history ---------------------------------------- */
    getAuthenticationHistory: endpoint(function (token, opts) {
      var s = session(token);
      var limit = Math.min(200, (opts && opts.limit) || 100);
      return load().history.filter(function (e) { return e.studentId === s.studentId; }).slice(0, limit)
        .map(function (e) { return JSON.parse(JSON.stringify(e)); });
    }),

    /* G. Recovery ------------------------------------------------------- */
    requestRecovery: endpoint(function (input) {
      input = input || {};
      var sid = V.normalizeStudentId(input.studentId);
      var scenarios = ExamApp.vault.RECOVERY_SCENARIOS.map(function (x) { return x.value; });
      if (scenarios.indexOf(input.scenario) === -1) {
        throw new ApiError("INVALID_SCENARIO", "Choose what happened.", { field: "scenario" });
      }
      var explanation = clean(input.explanation, 1000);
      if (explanation.length < 20) {
        throw new ApiError("INVALID_EXPLANATION", "Describe what happened in at least 20 characters.", { field: "explanation" });
      }
      var state = load();
      var open = Object.keys(state.recovery).map(function (k) { return state.recovery[k]; })
        .filter(function (r) { return r.studentId === sid && OPEN.indexOf(r.status) !== -1; })[0];
      if (open) {
        throw new ApiError("RECOVERY_OPEN", "You already have an open recovery request (" + open.reference + "). Track it instead.", { reference: open.reference });
      }
      // Proof of Gmail ownership is consumed only once the request is valid.
      authority.consumeOwnershipToken(input.ownershipToken, sid);
      state = load();
      var t = iso(now());
      var req = {
        reference: "VRC-" + randomId(6), studentId: sid, scenario: input.scenario,
        explanation: explanation, status: "pending", submittedAt: t,
        history: [{ status: "pending", at: t, note: "Request received. Your credentials and protections stay unchanged until an administrator decides." }],
      };
      state.recovery[req.reference] = req;
      logEvent(state, sid, "recovery-request", "pending", { method: "recovery", detail: "Recovery request " + req.reference + " submitted after Gmail verification." });
      save(state);
      return recoveryView(req);
    }),

    getRecoveryRequest: endpoint(function (studentId, reference) {
      var r = load().recovery[String(reference || "").trim().toUpperCase()];
      if (!r || r.studentId !== V.normalizeStudentId(studentId)) {
        throw new ApiError("RECOVERY_NOT_FOUND", "No recovery request matches this Student ID and reference number.");
      }
      return recoveryView(r);
    }),

    /* A. Facial authentication ----------------------------------------- */
    getFaceStatus: endpoint(function (token) {
      var s = session(token);
      var consent = (load().consents[s.studentId] || {}).face || null;
      return {
        providerConfigured: !!vcfg.faceProvider,
        provider: vcfg.faceProvider,
        enrolled: false,
        consent: consent,
        status: vcfg.faceProvider ? "not-enrolled" : "provider-not-configured",
      };
    }),

    startFaceSession: endpoint(function (token, input) {
      input = input || {};
      var s = session(token);
      var purpose = input.purpose === "verify" ? "verify" : "enroll";
      if (purpose === "enroll") { requireConsent(input.consent); requireFresh(s); }
      var state = load();
      if (purpose === "enroll") recordConsent(state, s.studentId, "face");
      logEvent(state, s.studentId, purpose === "enroll" ? "face-enrollment" : "face-verification", "provider-not-configured", {
        method: "face", detail: "No identity-verification provider is configured. Nothing was captured, sent or matched.",
      });
      save(state);
      throw new ApiError("PROVIDER_NOT_CONFIGURED",
        "No identity-verification provider is connected. No face was enrolled or matched, and no image left this device.");
    }),
  };

  ExamApp.vault.registerAdapter("mock", adapter);

  /* ---- Hooks used by the main mock API (sign-in passkey step) ----------- */

  ExamApp.mockVaultHooks = Object.freeze({
    activeCredentialIds: function (sid) {
      return activeFor(load(), sid).map(function (c) { return c.credentialId; });
    },
    registerFromLogin: function (sid, credential) {
      if (!credential || !credential.id) return;
      var state = load();
      if (state.credentials[credential.id]) return;
      var rec = newCredential(sid, credential, readFlags(credential.authenticatorData), {
        deviceName: "Registered during sign-in", source: "sign-in",
      });
      state.credentials[rec.credentialId] = rec;
      logEvent(state, sid, "registration", "registered-unverified", {
        credentialId: rec.credentialId, deviceName: rec.deviceName,
        detail: "Created during sign-in. Not verified (mock server).",
      });
      save(state);
    },
    recordLoginAttempt: function (sid, credential) {
      var state = load();
      var rec = credential && state.credentials[credential.id];
      if (!rec || rec.studentId !== sid) {
        logEvent(state, sid, "authentication", "rejected", { credentialId: credential && credential.id, detail: "Sign-in with a credential not registered to this account.", suspicious: true });
      } else if (rec.status !== "active") {
        logEvent(state, sid, "authentication", "rejected", { credentialId: rec.credentialId, deviceName: rec.deviceName, detail: "A revoked credential was presented at sign-in.", suspicious: true });
      } else {
        rec.lastAttemptAt = iso(now());
        logEvent(state, sid, "authentication", "server-unavailable", { credentialId: rec.credentialId, deviceName: rec.deviceName, detail: "Sign-in attempt. Signature NOT verified — server not connected." });
      }
      save(state);
    },
    revokeAll: function (sid, reason, by) {
      var state = load();
      var active = activeFor(state, sid);
      if (!active.length) return 0;
      active.forEach(function (c) { revoke(state, c, reason, by); });
      logEvent(state, sid, "revocation", "revoked", { detail: active.length + " credential(s) revoked by " + by + " (" + reason.replace(/-/g, " ") + ")." });
      save(state);
      return active.length;
    },
  });

  /* ---- ⚠ Simulated ADMINISTRATOR tools for the dev panel ------------------
     Mirrors the restricted admin API: counts, statuses, event metadata and
     recovery decisions only. There is nothing more to show — no public keys,
     templates or images exist here — and admins can never sign in as a
     student or edit a credential directly.                                  */
  var TRANSITIONS = { "pending": ["under-review", "rejected"], "under-review": ["approved", "rejected"] };

  ExamApp.mockVaultTools = Object.freeze({
    summary: function () {
      var state = load();
      var ids = {};
      Object.keys(state.credentials).forEach(function (k) { ids[state.credentials[k].studentId] = true; });
      state.history.forEach(function (e) { ids[e.studentId] = true; });
      return Object.keys(ids).sort().map(function (sid) {
        var all = credsFor(state, sid);
        var ev = state.history.filter(function (e) { return e.studentId === sid; });
        return {
          studentId: sid,
          active: all.filter(function (c) { return c.status === "active"; }).length,
          revoked: all.filter(function (c) { return c.status === "revoked"; }).length,
          suspicious: ev.filter(function (e) { return e.suspicious; }).length,
          lastEventAt: ev[0] ? ev[0].at : null,
        };
      });
    },
    events: function (limit) {
      return load().history.slice(0, limit || 8).map(function (e) {
        return { at: e.at, studentId: e.studentId, type: e.type, outcome: e.outcome, suspicious: e.suspicious };
      });
    },
    recoveryRequests: function () {
      var state = load();
      return Object.keys(state.recovery).map(function (k) { return recoveryView(state.recovery[k]); });
    },
    nextStatuses: function (status) { return TRANSITIONS[status] || []; },
    /* Approval revokes the student's credentials so they can re-enroll after
       signing in. It never signs anyone in or skips a verification step. */
    setRecoveryStatus: function (reference, status, note) {
      var state = load();
      var r = state.recovery[reference];
      if (!r || (TRANSITIONS[r.status] || []).indexOf(status) === -1) return false;
      r.status = status;
      r.history.push({ status: status, at: iso(now()), note: note || "" });
      logEvent(state, r.studentId, "recovery-decision", status, { method: "recovery", detail: "Recovery request " + reference + " marked " + status + " by an administrator." });
      save(state);
      if (status === "approved") ExamApp.mockVaultHooks.revokeAll(r.studentId, "recovery-approved", "administrator");
      return true;
    },
    reset: function () {
      memoryState = null;
      try { localStorage.removeItem(VAULT_KEY); } catch (e) { /* ignore */ }
      save(seed());
    },
  });
})(window.ExamApp);
