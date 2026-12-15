/* ==========================================================================
   ⚠ MOCK API ADAPTER — FRONTEND SIMULATION ONLY. NOT SECURITY.

   Simulates what the backend will do so the UI can be built and tested:
   masterlist checks, OTP issue/expiry/attempt limits, ordered login
   factors, recovery contacts and the e-mail change appeal lifecycle.

   • State lives in this browser's localStorage under MOCK_KEY. It is not a
     database and is not shared with anyone. "Reset mock data" in the dev
     panel restores the seed.
   • Demo flows do not send e-mail or SMS; their OTP codes are written to a
     MOCK INBOX. Database-backed students use the shared Supabase OTP flow.
   • Biometric verification is NEVER reported as successful here: passkey
     signatures and face matching require server-side verification, so the
     mock answers SERVER_VERIFICATION_UNAVAILABLE. A developer may
     explicitly skip the step (bypassFactor), and the resulting session is
     flagged "mock-unverified".
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  if (ExamApp.config.mode !== "mock") return;

  var ApiError = ExamApp.ApiError;
  var cfg = ExamApp.config;
  var V = ExamApp.validate;
  var MOCK_KEY = "icct-exam.mock.v1";
  var LOGIN_TTL_MS = 10 * 60 * 1000;
  var MANAGE_TTL_MS = 10 * 60 * 1000;
  var SESSION_TTL_MS = 8 * 60 * 60 * 1000;

  /* ---- helpers ---------------------------------------------------------- */

  function now() { return Date.now(); }
  function iso(t) { return new Date(t).toISOString(); }

  function delay(value) {
    var ms = 350 + Math.floor(Math.random() * 300);
    return new Promise(function (resolve) { setTimeout(function () { resolve(value); }, ms); });
  }

  function fail(code, message, details) {
    return delay().then(function () { throw new ApiError(code, message, details); });
  }

  function randomId(len, alphabet) {
    alphabet = alphabet || "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    var out = "";
    for (var i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }

  function randomDigits(len) { return randomId(len, "0123456789"); }

  function maskEmail(email) {
    if (!email) return null;
    var parts = email.split("@");
    var local = parts[0];
    var visible = local.slice(0, Math.min(2, local.length));
    return visible + "•••••@" + parts[1];
  }

  function maskName(r) {
    return [r.firstName].concat(r.lastName.split(" ")).map(function (w) {
      return w.charAt(0) + "•••";
    }).join(" ");
  }

  function maskPhone(p) {
    return p ? p.slice(0, 4) + "•••••" + p.slice(-3) : null;
  }

  /* ---- persisted mock state --------------------------------------------- */

  function seed() {
    var t = now();
    return {
      registrations: {
        "24-10001": {
          gclassEmail: "juan.delacruz.mock@gmail.com",
          recoveryEmail: null, recoveryEmailVerified: false,
          phone: null, phoneVerified: false,
          passkeyCredentialIds: [],
          registeredAt: iso(t - 30 * 864e5),
        },
        "24-10005": {
          gclassEmail: "kevin.bautista.mock@gmail.com",
          recoveryEmail: "kevin.recovery.mock@yahoo.com", recoveryEmailVerified: true,
          phone: "+639171234567", phoneVerified: false,
          passkeyCredentialIds: [],
          registeredAt: iso(t - 60 * 864e5),
        },
      },
      appeals: {
        "APL-7Q2K9D": {
          reference: "APL-7Q2K9D",
          studentId: "24-10005",
          currentEmail: "kevin.bautista.mock@gmail.com",
          requestedEmail: "kevin.b.new.mock@gmail.com",
          reason: "lost-access",
          explanation: "Seeded mock appeal used to demonstrate status tracking in the interface.",
          status: "under-review",
          submittedAt: iso(t - 2 * 864e5),
          history: [
            { status: "pending", at: iso(t - 2 * 864e5), note: "Appeal received." },
            { status: "under-review", at: iso(t - 1 * 864e5), note: "Assigned to an administrator for review." },
          ],
        },
      },
      challenges: {},
      logins: {},
      manageTokens: {},
      ownershipTokens: {},
      sessions: {},
      inbox: [],
    };
  }

  var memoryState = null;
  var LIVE_LOGIN_PREFIX = "live_student_";
  var LIVE_CHALLENGE_PREFIX = "live_student_challenge_";
  var liveLogins = Object.create(null);
  var liveChallenges = Object.create(null);

  function load() {
    try {
      var raw = localStorage.getItem(MOCK_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* storage blocked → fall back to memory */ }
    if (!memoryState) memoryState = seed();
    return memoryState;
  }

  function save(state) {
    memoryState = state;
    try { localStorage.setItem(MOCK_KEY, JSON.stringify(state)); } catch (e) { /* memory only */ }
    try { window.dispatchEvent(new CustomEvent("mock:changed")); } catch (e) { /* old browsers */ }
  }

  /* The registrar's CENTRAL masterlist (managed in the Super Admin portal)
     when its shared mock store is loaded; otherwise the static mock list. */
  function findMaster(studentId) {
    var id = V.normalizeStudentId(studentId);
    if (ExamApp.centralMasterlist) return ExamApp.centralMasterlist.find(id);
    return (ExamApp.mockMasterlist || []).filter(function (r) { return r.studentId === id; })[0] || null;
  }

  /* The student's account. A student on the central masterlist who has never
     signed in has no stored account yet: they sign in with the Gmail on
     their masterlist record and the account is activated when the sign-in
     completes (no separate registration). Registered accounts keep their
     own Gmail (changed only through the e-mail change appeal). */
  function accountFor(state, studentId) {
    var reg = state.registrations[studentId];
    if (reg) return reg;
    var rec = findMaster(studentId);
    return {
      gclassEmail: rec ? V.normalizeEmail(rec.gclassEmail) : null,
      recoveryEmail: null, recoveryEmailVerified: false, phone: null, phoneVerified: false,
      passkeyCredentialIds: [], provisional: true,
    };
  }

  function emailOwner(state, email) {
    var ids = Object.keys(state.registrations);
    for (var i = 0; i < ids.length; i++) {
      if (state.registrations[ids[i]].gclassEmail === email) return ids[i];
    }
    return null;
  }

  /* ---- Biometric Vault hand-off (mock only) ------------------------------
     When the Biometric Vault mock (js/vault/vault-mock.js) is loaded it owns
     the passkey credential store and registers ExamApp.mockVaultHooks.
     Without it, the original per-registration list is used unchanged.     */

  function vaultHooks() { return ExamApp.mockVaultHooks || null; }

  function passkeyIds(studentId, reg) {
    var h = vaultHooks();
    return h ? h.activeCredentialIds(studentId) : reg.passkeyCredentialIds.slice();
  }

  /* ---- OTP challenges --------------------------------------------------- */

  function issueChallenge(state, purpose, destination, payload) {
    var t = now();
    var ch = {
      id: "otp_" + randomId(16),
      purpose: purpose,
      destination: destination,
      code: randomDigits(cfg.otp.length),
      createdAt: t,
      expiresAt: t + cfg.otp.ttlSeconds * 1000,
      resendAvailableAt: t + cfg.otp.resendCooldownSeconds * 1000,
      resendsLeft: cfg.otp.maxResends,
      attemptsLeft: cfg.otp.maxAttempts,
      status: "active",
      payload: payload || {},
    };
    state.challenges[ch.id] = ch;
    deliver(state, ch);
    return ch;
  }

  function deliver(state, ch) {
    state.inbox.unshift({
      to: ch.destination, code: ch.code, purpose: ch.purpose,
      sentAt: iso(now()), expiresAt: iso(ch.expiresAt),
    });
    state.inbox = state.inbox.slice(0, 15);
  }

  function challengeView(ch) {
    return {
      challengeId: ch.id,
      purpose: ch.purpose,
      maskedDestination: maskEmail(ch.destination),
      length: cfg.otp.length,
      expiresAt: ch.expiresAt,
      resendAvailableAt: ch.resendAvailableAt,
      resendsLeft: ch.resendsLeft,
      attemptsLeft: ch.attemptsLeft,
    };
  }

  /* ---- login transactions ---------------------------------------------- */

  function getLogin(state, loginId) {
    var login = state.logins[loginId];
    if (!login) throw new ApiError("LOGIN_NOT_FOUND", "This sign-in attempt was not found. Please start again.");
    if (now() > login.expiresAt) {
      delete state.logins[loginId];
      save(state);
      throw new ApiError("LOGIN_EXPIRED", "This sign-in attempt expired. Please start again.");
    }
    return login;
  }

  function currentStep(login) {
    for (var i = 0; i < login.steps.length; i++) {
      if (login.steps[i].status === "pending") return login.steps[i];
    }
    return null;
  }

  /* Factors must be completed in the configured order. */
  function assertCurrent(login, factor) {
    var step = currentStep(login);
    var ok = step && (step.factor === factor ||
      (step.factor === "biometric" && (factor === "passkey" || factor === "face")));
    if (!ok) throw new ApiError("OUT_OF_SEQUENCE", "That verification step is not expected right now.");
    return step;
  }

  function loginView(state, login) {
    var reg = accountFor(state, login.studentId);
    return {
      loginId: login.id,
      studentId: login.studentId,
      firstSignIn: !!reg.provisional,
      maskedEmail: maskEmail(reg.gclassEmail),
      hasRecoveryEmail: !!(reg.recoveryEmail && reg.recoveryEmailVerified),
      maskedRecoveryEmail: reg.recoveryEmailVerified ? maskEmail(reg.recoveryEmail) : null,
      hasPasskey: passkeyIds(login.studentId, reg).length > 0,
      steps: login.steps.map(function (s) { return { factor: s.factor, status: s.status, method: s.method }; }),
      complete: !currentStep(login),
      expiresAt: login.expiresAt,
    };
  }

  function liveLoginView(login) {
    return {
      loginId: login.id,
      studentId: login.studentId,
      firstSignIn: false,
      maskedEmail: "your registered institutional Gmail",
      hasRecoveryEmail: false,
      maskedRecoveryEmail: null,
      hasPasskey: false,
      steps: [{ factor: "email-otp", status: "pending", method: null }],
      complete: false,
      expiresAt: login.expiresAt,
    };
  }

  function getSession(state, token) {
    var s = state.sessions && state.sessions[token];
    if (!s || now() > s.expiresAt || (!s.identityProfile && !state.registrations[s.studentId])) {
      throw new ApiError("SESSION_INVALID", "Your session has ended. Please sign in again.");
    }
    if (s.identityProfile) return s;
    /* Account status is re-checked on EVERY request, not only at sign-in:
       a student who is no longer enrolled on the registrar's masterlist
       (inactive, on leave, graduated, removed) loses the session at once.
       Every request with that token keeps getting the SAME answer (the
       session is refused, not deleted), so parallel requests on a page
       can't turn "restricted" into "session ended". */
    var rec = findMaster(s.studentId);
    if (!rec || rec.status !== "enrolled") {
      throw new ApiError("ACCOUNT_RESTRICTED", "Your account is currently restricted. Please contact the appropriate administrator.");
    }
    return s;
  }

  function getManage(state, token) {
    var m = state.manageTokens[token];
    if (!m || now() > m.expiresAt) {
      throw new ApiError("MANAGE_EXPIRED", "Your verification expired. Please verify your Gmail again.");
    }
    return m;
  }

  function contactsView(reg) {
    return {
      maskedEmail: maskEmail(reg.gclassEmail),
      recoveryEmail: reg.recoveryEmail,
      recoveryEmailVerified: reg.recoveryEmailVerified,
      phone: reg.phone,
      phoneMasked: maskPhone(reg.phone),
      phoneVerified: reg.phoneVerified,
    };
  }

  function appealView(a) {
    return {
      reference: a.reference,
      studentId: a.studentId,
      maskedCurrentEmail: maskEmail(a.currentEmail),
      maskedRequestedEmail: maskEmail(a.requestedEmail),
      reason: a.reason,
      status: a.status,
      submittedAt: a.submittedAt,
      history: a.history.slice(),
    };
  }

  /* ---- adapter ----------------------------------------------------------- */

  var adapter = {

    /* Registration ------------------------------------------------------- */

    lookupStudent: function (studentId) {
      var state = load();
      var rec = findMaster(studentId);
      if (!rec) return fail("NOT_IN_MASTERLIST", "This Student ID is not on the ICCT Engineering masterlist.");
      if (rec.status !== "enrolled") return fail("NOT_ELIGIBLE", "This Student ID is not currently eligible. Please contact the registrar.");
      if (state.registrations[rec.studentId]) return fail("ALREADY_REGISTERED", "This Student ID is already registered. Sign in instead.");
      return delay({
        studentId: rec.studentId, maskedName: maskName(rec),
        program: rec.program, yearLevel: rec.yearLevel,
      });
    },

    startRegistration: function (input) {
      var state = load();
      var rec = findMaster(input.studentId);
      if (!rec) return fail("NOT_IN_MASTERLIST", "This Student ID is not on the ICCT Engineering masterlist.");
      if (rec.status !== "enrolled") return fail("NOT_ELIGIBLE", "This Student ID is not currently eligible.");
      if (state.registrations[rec.studentId]) return fail("ALREADY_REGISTERED", "This Student ID is already registered.");

      var email = V.normalizeEmail(input.gclassEmail);
      if (V.gclassEmail(email)) return fail("INVALID_EMAIL", V.gclassEmail(email));
      if (email !== rec.gclassEmail) {
        return fail("EMAIL_MISMATCH", "This Gmail does not match the Google Classroom Gmail on your masterlist record.", { field: "gclassEmail" });
      }
      if (emailOwner(state, email)) return fail("EMAIL_IN_USE", "This Gmail is already linked to another account.", { field: "gclassEmail" });

      var recovery = V.normalizeEmail(input.recoveryEmail);
      if (V.optionalEmail(recovery, email)) return fail("INVALID_RECOVERY_EMAIL", V.optionalEmail(recovery, email), { field: "recoveryEmail" });
      if (V.optionalPhone(input.phone)) return fail("INVALID_PHONE", V.optionalPhone(input.phone), { field: "phone" });

      var ch = issueChallenge(state, "register", email, {
        studentId: rec.studentId, gclassEmail: email,
        recoveryEmail: recovery || null,
        phone: input.phone ? V.normalizePhone(input.phone) : null,
      });
      save(state);
      return delay(challengeView(ch));
    },

    /* OTP --------------------------------------------------------------- */

    verifyOtp: function (challengeId, code) {
      if (typeof challengeId === "string" && challengeId.indexOf(LIVE_CHALLENGE_PREFIX) === 0) {
        var liveLoginId = liveChallenges[challengeId];
        var liveLogin = liveLoginId && liveLogins[liveLoginId];
        if (!liveLogin || now() > liveLogin.expiresAt) {
          return fail("LOGIN_EXPIRED", "This sign-in attempt expired. Please start again.");
        }
        return ExamApp.studentIdentityAuth.verify(challengeId.slice(LIVE_CHALLENGE_PREFIX.length), code).then(function (verified) {
          if (verified.externalId !== liveLogin.studentId || verified.portal !== "student") {
            throw new ApiError("BAD_RESPONSE", "The verified account did not match this Student ID. Start sign-in again.");
          }
          liveLogin.verified = verified;
          delete liveChallenges[challengeId];
          return delay({
            purpose: "login",
            login: {
              loginId: liveLoginId,
              studentId: liveLogin.studentId,
              maskedEmail: verified.maskedEmail,
              hasRecoveryEmail: false,
              steps: [{ factor: "email-otp", status: "verified", method: "gclass-email" }],
              complete: true,
              expiresAt: liveLogin.expiresAt,
            },
          });
        });
      }
      var state = load();
      var ch = state.challenges[challengeId];
      if (!ch) return fail("CHALLENGE_NOT_FOUND", "This code request was not found. Please request a new code.");
      if (ch.status === "verified") return fail("OTP_ALREADY_USED", "This code has already been used.");
      if (ch.status === "locked") return fail("OTP_LOCKED", "Too many incorrect attempts. Please start again.");
      if (now() > ch.expiresAt) {
        ch.status = "expired"; save(state);
        return fail("OTP_EXPIRED", "This code has expired. Request a new one.");
      }
      if (String(code) !== ch.code) {
        ch.attemptsLeft -= 1;
        if (ch.attemptsLeft <= 0) {
          ch.status = "locked"; save(state);
          return fail("OTP_LOCKED", "Too many incorrect attempts. Please start again.", { attemptsLeft: 0 });
        }
        save(state);
        return fail("OTP_INVALID", "Incorrect code.", { attemptsLeft: ch.attemptsLeft });
      }

      ch.status = "verified";
      var p = ch.payload;
      var result = { purpose: ch.purpose };

      try {
        if (ch.purpose === "register") {
          if (state.registrations[p.studentId]) throw new ApiError("ALREADY_REGISTERED", "This Student ID is already registered.");
          state.registrations[p.studentId] = {
            gclassEmail: p.gclassEmail,
            recoveryEmail: p.recoveryEmail, recoveryEmailVerified: false,
            phone: p.phone, phoneVerified: false,
            passkeyCredentialIds: [],
            registeredAt: iso(now()),
          };
          result.account = {
            studentId: p.studentId,
            maskedEmail: maskEmail(p.gclassEmail),
            recoveryEmailPending: !!p.recoveryEmail,
            phoneSaved: !!p.phone,
          };
        } else if (ch.purpose === "login") {
          var login = getLogin(state, p.loginId);
          var step = assertCurrent(login, "email-otp");
          step.status = "verified";
          step.method = p.channel === "recovery" ? "recovery-email" : "gclass-email";
          result.login = loginView(state, login);
        } else if (ch.purpose === "manage") {
          var token = "mng_" + randomId(24);
          state.manageTokens[token] = { studentId: p.studentId, expiresAt: now() + MANAGE_TTL_MS };
          result.manageToken = token;
          result.contacts = contactsView(state.registrations[p.studentId]);
        } else if (ch.purpose === "recovery-email") {
          var reg = state.registrations[p.studentId];
          reg.recoveryEmail = p.email;
          reg.recoveryEmailVerified = true;
          result.contacts = contactsView(reg);
        } else if (ch.purpose === "step-up") {
          var sess = getSession(state, p.token);
          sess.reauthenticatedAt = now();
          result.reauthenticatedAt = iso(sess.reauthenticatedAt);
        } else if (ch.purpose === "ownership") {
          var own = "own_" + randomId(24);
          state.ownershipTokens = state.ownershipTokens || {};
          state.ownershipTokens[own] = { studentId: p.studentId, expiresAt: now() + MANAGE_TTL_MS };
          result.ownershipToken = own;
          result.studentId = p.studentId;
        }
      } catch (err) {
        save(state);
        return delay().then(function () { throw err; });
      }

      save(state);
      return delay(result);
    },

    resendOtp: function (challengeId) {
      if (typeof challengeId === "string" && challengeId.indexOf(LIVE_CHALLENGE_PREFIX) === 0) {
        var liveLoginId = liveChallenges[challengeId];
        var liveLogin = liveLoginId && liveLogins[liveLoginId];
        if (!liveLogin || now() > liveLogin.expiresAt) {
          return fail("LOGIN_EXPIRED", "This sign-in attempt expired. Please start again.");
        }
        return ExamApp.studentIdentityAuth.resend(challengeId.slice(LIVE_CHALLENGE_PREFIX.length)).then(function (challenge) {
          liveChallenges[LIVE_CHALLENGE_PREFIX + challenge.challengeId] = liveLoginId;
          delete liveChallenges[challengeId];
          challenge.challengeId = LIVE_CHALLENGE_PREFIX + challenge.challengeId;
          return challenge;
        });
      }
      var state = load();
      var ch = state.challenges[challengeId];
      if (!ch) return fail("CHALLENGE_NOT_FOUND", "This code request was not found.");
      if (ch.status === "locked") return fail("OTP_LOCKED", "Too many incorrect attempts. Please start again.");
      if (ch.status === "verified") return fail("OTP_ALREADY_USED", "This code has already been used.");
      if (now() < ch.resendAvailableAt) {
        return fail("RESEND_COOLDOWN", "Please wait before requesting another code.", { resendAvailableAt: ch.resendAvailableAt });
      }
      if (ch.resendsLeft <= 0) return fail("RESEND_LIMIT", "Resend limit reached. Please start again later.");

      var t = now();
      ch.code = randomDigits(cfg.otp.length);
      ch.expiresAt = t + cfg.otp.ttlSeconds * 1000;
      ch.resendAvailableAt = t + cfg.otp.resendCooldownSeconds * 1000;
      ch.resendsLeft -= 1;
      ch.status = "active";
      // attemptsLeft is intentionally NOT reset: resending must not grant extra guesses.
      deliver(state, ch);
      save(state);
      return delay(challengeView(ch));
    },

    /* Login ------------------------------------------------------------- */

    startLogin: function (studentId) {
      var idError = V.studentId(studentId);
      if (idError) return fail("INVALID_STUDENT_ID", idError);
      var state = load();
      var rec = findMaster(studentId);
      if (!rec) {
        var liveLogin = {
          id: LIVE_LOGIN_PREFIX + randomId(20),
          studentId: V.normalizeStudentId(studentId),
          expiresAt: now() + LOGIN_TTL_MS,
        };
        liveLogins[liveLogin.id] = liveLogin;
        return delay(liveLoginView(liveLogin));
      }
      if (rec.status !== "enrolled") return fail("NOT_ELIGIBLE", "This Student ID is not currently eligible. Please contact the registrar.");
      if (!state.registrations[rec.studentId]) {
        /* First sign-in: no registration needed. The code goes to the Gmail
           on the registrar's masterlist record, which proves the student. */
        var email = V.normalizeEmail(rec.gclassEmail);
        if (!email || V.gclassEmail(email)) return fail("NO_GMAIL_ON_FILE", "The registrar's masterlist has no valid Google Classroom Gmail for this Student ID. Please contact the registrar.");
        var owner = emailOwner(state, email);
        if (owner && owner !== rec.studentId) return fail("EMAIL_IN_USE", "The Gmail on your masterlist record is already linked to another account. Please contact the registrar.");
      }

      var login = {
        id: "lgn_" + randomId(20),
        studentId: rec.studentId,
        steps: cfg.auth.loginSequence.map(function (f) { return { factor: f, status: "pending", method: null }; }),
        expiresAt: now() + LOGIN_TTL_MS,
      };
      state.logins[login.id] = login;
      save(state);
      return delay(loginView(state, login));
    },

    sendLoginOtp: function (loginId, channel) {
      var liveLogin = liveLogins[loginId];
      if (liveLogin) {
        if (now() > liveLogin.expiresAt) return fail("LOGIN_EXPIRED", "This sign-in attempt expired. Please start again.");
        if (!ExamApp.studentIdentityAuth) {
          return fail("SERVICE_UNAVAILABLE", "Student email sign-in is not configured. Contact the administrator.");
        }
        return ExamApp.studentIdentityAuth.start(liveLogin.studentId).then(function (challenge) {
          var challengeId = LIVE_CHALLENGE_PREFIX + challenge.challengeId;
          liveChallenges[challengeId] = loginId;
          return Object.assign({}, challenge, { challengeId: challengeId });
        });
      }
      var state = load();
      try {
        var login = getLogin(state, loginId);
        assertCurrent(login, "email-otp");
      } catch (e) { return delay().then(function () { throw e; }); }
      var reg = accountFor(state, login.studentId);
      var to = reg.gclassEmail;
      if (channel === "recovery") {
        if (!reg.recoveryEmail || !reg.recoveryEmailVerified) return fail("NO_RECOVERY_EMAIL", "No verified recovery e-mail on this account.");
        to = reg.recoveryEmail;
      }
      var ch = issueChallenge(state, "login", to, { loginId: loginId, channel: channel === "recovery" ? "recovery" : "primary" });
      save(state);
      return delay(challengeView(ch));
    },

    getPasskeyOptions: function (loginId) {
      var state = load();
      try {
        var login = getLogin(state, loginId);
        assertCurrent(login, "passkey");
      } catch (e) { return delay().then(function () { throw e; }); }
      var reg = accountFor(state, login.studentId);
      var ids = passkeyIds(login.studentId, reg);
      if (!ids.length && vaultHooks() && !cfg.vault.allowEnrollmentDuringSignIn) {
        return fail("NO_PASSKEY_ENROLLED",
          "No fingerprint / passkey is enrolled for this account. Use another verification method, then enroll one in the Biometric Vault.");
      }
      var challenge = new Uint8Array(32);
      crypto.getRandomValues(challenge);
      return delay({
        mode: ids.length ? "get" : "create",
        challenge: challenge,
        rpName: "ICCT Engineering Online Examination",
        user: { id: new TextEncoder().encode(login.studentId), name: login.studentId, displayName: login.studentId },
        allowCredentialIds: ids,
        timeoutMs: 60000,
      });
    },

    verifyPasskey: function (loginId, credential) {
      var state = load();
      try {
        var login = getLogin(state, loginId);
        assertCurrent(login, "passkey");
      } catch (e) { return delay().then(function () { throw e; }); }
      var reg = accountFor(state, login.studentId);
      var hooks = vaultHooks();
      if (hooks) {
        // The Vault records the PUBLIC credential id / the attempt in its own
        // store and history. It never reports the signature as verified.
        if (credential && credential.mode === "create") hooks.registerFromLogin(login.studentId, credential);
        else hooks.recordLoginAttempt(login.studentId, credential);
      } else if (credential && credential.mode === "create" && credential.id &&
          reg.passkeyCredentialIds.indexOf(credential.id) === -1) {
        // Remember the PUBLIC credential id so the next sign-in uses get()
        // instead of creating another passkey on the device. Not biometric data.
        reg.passkeyCredentialIds.push(credential.id);
        save(state);
      }
      return fail("SERVER_VERIFICATION_UNAVAILABLE",
        "Your device completed the passkey prompt, but the signature can only be verified by the server, which is not connected yet.",
        { deviceCeremonyCompleted: true });
    },

    verifyFace: function (loginId) {
      var state = load();
      try {
        var login = getLogin(state, loginId);
        assertCurrent(login, "face");
      } catch (e) { return delay().then(function () { throw e; }); }
      return fail("SERVER_VERIFICATION_UNAVAILABLE",
        "Face matching and liveness checks must run on the server, which is not connected yet. No face was matched.");
    },

    bypassFactor: function (loginId, factor) {
      if (!cfg.auth.allowMockBiometricBypass) return fail("BYPASS_DISABLED", "Mock bypass is disabled.");
      if (factor !== "passkey" && factor !== "face") return fail("BYPASS_NOT_ALLOWED", "Only biometric steps can be skipped in mock mode.");
      var state = load();
      try {
        var login = getLogin(state, loginId);
        var step = assertCurrent(login, factor);
      } catch (e) { return delay().then(function () { throw e; }); }
      step.status = "bypassed";
      step.method = factor;
      save(state);
      return delay(loginView(state, login));
    },

    completeLogin: function (loginId) {
      var liveLogin = liveLogins[loginId];
      if (liveLogin) {
        if (!liveLogin.verified || now() > liveLogin.expiresAt) {
          return fail("LOGIN_INCOMPLETE", "Verify the code before continuing.");
        }
        var verified = liveLogin.verified;
        var attrs = verified.attributes || {};
        var issuedAt = iso(now());
        var token = "live_student_" + randomId(32);
        var profile = {
          studentId: liveLogin.studentId,
          fullName: verified.displayName || liveLogin.studentId,
          program: attrs.program || "",
          yearLevel: attrs.yearLevel || "",
          section: attrs.section || null,
          academicYear: attrs.academicYear || cfg.academicTerm.academicYear,
          semester: attrs.semester || cfg.academicTerm.semester,
          enrollmentStatus: attrs.status || "enrolled",
          gclassEmail: verified.maskedEmail,
          recoveryEmail: null,
          recoveryEmailVerified: false,
          phoneMasked: null,
          phoneVerified: false,
          passkeyCount: 0,
          registeredAt: "",
          sessionIssuedAt: issuedAt,
        };
        var state = load();
        state.sessions = state.sessions || {};
        state.sessions[token] = {
          studentId: liveLogin.studentId,
          issuedAt: issuedAt,
          expiresAt: now() + SESSION_TTL_MS,
          identityProfile: profile,
        };
        save(state);
        delete liveLogins[loginId];
        return delay({
          studentId: liveLogin.studentId,
          maskedEmail: verified.maskedEmail,
          factors: [{ factor: "email-otp", method: "gclass-email", status: "verified" }],
          assurance: "verified",
          token: token,
          issuedAt: issuedAt,
          identityUserId: verified.authUserId,
          identitySession: verified.session,
          identityProfile: profile,
        });
      }
      var state = load();
      try { var login = getLogin(state, loginId); } catch (e) { return delay().then(function () { throw e; }); }
      if (currentStep(login)) return fail("LOGIN_INCOMPLETE", "Complete every verification step first.");
      var reg = accountFor(state, login.studentId);
      var bypassed = login.steps.some(function (s) { return s.status === "bypassed"; });
      if (reg.provisional) {
        /* Activation from the masterlist needs the Gmail code to have been
           confirmed (proof the student controls the Gmail on file) and the
           record to still be enrolled at this moment. */
        var rec = findMaster(login.studentId);
        var mailed = login.steps.some(function (s) { return s.factor === "email-otp" && s.status === "verified" && s.method === "gclass-email"; });
        if (!rec || rec.status !== "enrolled") return fail("NOT_ELIGIBLE", "This Student ID is not currently eligible. Please contact the registrar.");
        if (!mailed) return fail("ACTIVATION_NEEDS_GMAIL", "Your first sign-in must include the code sent to the Gmail on the registrar's masterlist.");
        if (emailOwner(state, reg.gclassEmail)) return fail("EMAIL_IN_USE", "The Gmail on your masterlist record is already linked to another account. Please contact the registrar.");
        state.registrations[login.studentId] = {
          gclassEmail: reg.gclassEmail,
          recoveryEmail: null, recoveryEmailVerified: false,
          phone: null, phoneVerified: false,
          passkeyCredentialIds: [],
          registeredAt: iso(now()),
          activatedVia: "central-masterlist",
        };
        reg = state.registrations[login.studentId];
      }
      var session = {
        studentId: login.studentId,
        maskedEmail: maskEmail(reg.gclassEmail),
        factors: login.steps.map(function (s) { return { factor: s.factor, method: s.method, status: s.status }; }),
        assurance: bypassed ? "mock-unverified" : "mock-verified",
        token: "mock_" + randomId(32),
        issuedAt: iso(now()),
      };
      delete state.logins[loginId];
      state.sessions = state.sessions || {};
      // A Gmail code entered during this sign-in counts as a fresh
      // re-authentication (like "sudo mode"); it ages out after the vault window.
      var otpDone = login.steps.some(function (s) { return s.factor === "email-otp" && s.status === "verified"; });
      state.sessions[session.token] = {
        studentId: session.studentId, issuedAt: session.issuedAt,
        expiresAt: now() + SESSION_TTL_MS,
        reauthenticatedAt: otpDone ? now() : null,
      };
      save(state);
      return delay(session);
    },

    /* Signed-in area ---------------------------------------------------- */

    getProfile: function (token) {
      var state = load();
      try { var s = getSession(state, token); } catch (e) { return delay().then(function () { throw e; }); }
      if (s.identityProfile) return delay(s.identityProfile);
      var rec = findMaster(s.studentId);
      var reg = state.registrations[s.studentId];
      return delay({
        studentId: s.studentId,
        fullName: rec.firstName + " " + rec.lastName,
        program: rec.program,
        yearLevel: rec.yearLevel,
        section: rec.section || null,
        academicYear: cfg.academicTerm.academicYear,
        semester: cfg.academicTerm.semester,
        enrollmentStatus: rec.status,
        gclassEmail: reg.gclassEmail,
        recoveryEmail: reg.recoveryEmail,
        recoveryEmailVerified: reg.recoveryEmailVerified,
        phoneMasked: maskPhone(reg.phone),
        phoneVerified: reg.phoneVerified,
        passkeyCount: passkeyIds(s.studentId, reg).length,
        registeredAt: reg.registeredAt,
        sessionIssuedAt: s.issuedAt,
      });
    },

    /* The real schedule comes from the backend. In mock mode the only events
       are the DEMO class exams (flagged demo: true) from the classroom mock,
       for classes the student is enrolled in and has not archived. */
    getCalendarEvents: function (token, fromISO, toISO) {
      var state = load();
      try { var s = getSession(state, token); } catch (e) { return delay().then(function () { throw e; }); }
      var classroom = ExamApp.mockClassroomTools;
      return delay(classroom ? classroom.calendarEvents(s.studentId, fromISO, toISO) : []);
    },

    endSession: function (token) {
      var state = load();
      if (state.sessions) delete state.sessions[token];
      save(state);
      return delay({ ended: true });
    },

    getSessionStatus: function (token) {
      var state = load();
      try { var s = getSession(state, token); } catch (e) { return delay().then(function () { throw e; }); }
      return delay({
        studentId: s.studentId, issuedAt: s.issuedAt, expiresAt: iso(s.expiresAt),
        reauthenticatedAt: s.reauthenticatedAt ? iso(s.reauthenticatedAt) : null,
      });
    },

    /* Step-up re-authentication: a fresh code to the registered Gmail. */
    startStepUp: function (token) {
      var state = load();
      try { var s = getSession(state, token); } catch (e) { return delay().then(function () { throw e; }); }
      var ch = issueChallenge(state, "step-up", state.registrations[s.studentId].gclassEmail, { token: token });
      save(state);
      return delay(challengeView(ch));
    },

    /* Signed-out proof that the student controls the registered Gmail. */
    startOwnershipCheck: function (studentId) {
      var state = load();
      var rec = findMaster(studentId);
      var reg = rec && state.registrations[rec.studentId];
      if (!reg) return fail("NOT_REGISTERED", "No registered account was found for this Student ID.", { field: "studentId" });
      var ch = issueChallenge(state, "ownership", reg.gclassEmail, { studentId: rec.studentId });
      save(state);
      return delay(challengeView(ch));
    },

    /* Recovery contacts ------------------------------------------------- */

    startManageContacts: function (studentId) {
      var state = load();
      var rec = findMaster(studentId);
      var reg = rec && state.registrations[rec.studentId];
      if (!reg) return fail("NOT_REGISTERED", "No registered account was found for this Student ID.");
      var ch = issueChallenge(state, "manage", reg.gclassEmail, { studentId: rec.studentId });
      save(state);
      return delay(challengeView(ch));
    },

    getContacts: function (token) {
      var state = load();
      try { var m = getManage(state, token); } catch (e) { return delay().then(function () { throw e; }); }
      return delay(contactsView(state.registrations[m.studentId]));
    },

    startRecoveryEmailVerification: function (token, email) {
      var state = load();
      try { var m = getManage(state, token); } catch (e) { return delay().then(function () { throw e; }); }
      var reg = state.registrations[m.studentId];
      var v = V.normalizeEmail(email);
      var err = V.requiredEmail(v) || V.optionalEmail(v, reg.gclassEmail);
      if (err) return fail("INVALID_RECOVERY_EMAIL", err, { field: "recoveryEmail" });
      var ch = issueChallenge(state, "recovery-email", v, { studentId: m.studentId, email: v });
      save(state);
      return delay(challengeView(ch));
    },

    savePhone: function (token, phone) {
      var state = load();
      try { var m = getManage(state, token); } catch (e) { return delay().then(function () { throw e; }); }
      var err = V.optionalPhone(phone);
      if (err) return fail("INVALID_PHONE", err, { field: "phone" });
      var reg = state.registrations[m.studentId];
      reg.phone = phone ? V.normalizePhone(phone) : null;
      reg.phoneVerified = false;
      save(state);
      return delay(contactsView(reg));
    },

    /* Appeals ----------------------------------------------------------- */

    submitAppeal: function (input) {
      var state = load();
      var id = V.normalizeStudentId(input.studentId);
      var reg = state.registrations[id];
      if (!reg) return fail("NOT_REGISTERED", "No registered account was found for this Student ID.", { field: "studentId" });

      var current = V.normalizeEmail(input.currentEmail);
      var requested = V.normalizeEmail(input.requestedEmail);
      if (current !== reg.gclassEmail) {
        return fail("CURRENT_EMAIL_MISMATCH", "This is not the Gmail currently registered to this Student ID.", { field: "currentEmail" });
      }
      if (V.gclassEmail(requested)) return fail("INVALID_EMAIL", V.gclassEmail(requested, "Requested Gmail"), { field: "requestedEmail" });
      if (requested === current) return fail("SAME_EMAIL", "The requested Gmail is the same as the current one.", { field: "requestedEmail" });
      if (emailOwner(state, requested)) return fail("EMAIL_IN_USE", "The requested Gmail is already linked to another account.", { field: "requestedEmail" });

      var open = Object.keys(state.appeals).map(function (k) { return state.appeals[k]; }).filter(function (a) {
        return a.studentId === id && (a.status === "pending" || a.status === "under-review");
      })[0];
      if (open) {
        return fail("APPEAL_OPEN", "You already have an open appeal (" + open.reference + "). Track it instead of submitting a new one.", { reference: open.reference });
      }

      var t = iso(now());
      var appeal = {
        reference: "APL-" + randomId(6),
        studentId: id, currentEmail: current, requestedEmail: requested,
        reason: input.reason, explanation: String(input.explanation).trim(),
        status: "pending", submittedAt: t,
        history: [{ status: "pending", at: t, note: "Appeal received. An administrator will review it." }],
      };
      state.appeals[appeal.reference] = appeal;
      save(state);
      return delay(appealView(appeal));
    },

    getAppeal: function (studentId, reference) {
      var state = load();
      var a = state.appeals[String(reference || "").trim().toUpperCase()];
      if (!a || a.studentId !== V.normalizeStudentId(studentId)) {
        return fail("APPEAL_NOT_FOUND", "No appeal matches this Student ID and reference number.");
      }
      return delay(appealView(a));
    },
  };

  ExamApp.api.registerAdapter("mock", adapter);

  /* ---- Mock-only tools used by the dev panel (never part of the API) --- */

  var TRANSITIONS = {
    "pending": ["under-review", "rejected"],
    "under-review": ["approved", "rejected"],
  };

  ExamApp.mockTools = Object.freeze({
    inbox: function () { return load().inbox.slice(); },
    students: function () {
      var state = load();
      return ExamApp.mockMasterlist.map(function (r) {
        return { studentId: r.studentId, name: r.firstName + " " + r.lastName, status: r.status,
                 gclassEmail: (state.registrations[r.studentId] || r).gclassEmail,
                 registered: !!state.registrations[r.studentId] };
      });
    },
    appeals: function () {
      var state = load();
      return Object.keys(state.appeals).map(function (k) { return state.appeals[k]; });
    },
    nextStatuses: function (status) { return TRANSITIONS[status] || []; },
    /* Simulated ADMINISTRATOR decision. Approval is the only way the
       registered Gmail changes — it never happens automatically. */
    setAppealStatus: function (reference, status, note) {
      var state = load();
      var a = state.appeals[reference];
      if (!a || (TRANSITIONS[a.status] || []).indexOf(status) === -1) return false;
      a.status = status;
      a.history.push({ status: status, at: iso(now()), note: note || "" });
      if (status === "approved" && state.registrations[a.studentId]) {
        state.registrations[a.studentId].gclassEmail = a.requestedEmail;
        state.registrations[a.studentId].passkeyCredentialIds = [];
        if (vaultHooks()) vaultHooks().revokeAll(a.studentId, "gmail-change-approved", "administrator");
      }
      save(state);
      return true;
    },
    reset: function () {
      memoryState = null;
      try { localStorage.removeItem(MOCK_KEY); } catch (e) { /* ignore */ }
      save(seed());
    },
  });

  /* ---- Mock token introspection for the Biometric Vault mock -----------
     Stands in for the server-to-server check a real vault service makes
     against the authentication server. Never part of the browser API.   */
  ExamApp.mockAuthority = Object.freeze({
    /* -> { studentId, issuedAt, reauthenticatedAt (ms | null) }; throws SESSION_INVALID */
    resolveSession: function (token) {
      var s = getSession(load(), token);
      return { studentId: s.studentId, issuedAt: s.issuedAt, reauthenticatedAt: s.reauthenticatedAt || null };
    },
    /* Single use. -> studentId; throws OWNERSHIP_INVALID */
    consumeOwnershipToken: function (token, studentId) {
      var state = load();
      var o = state.ownershipTokens && state.ownershipTokens[token];
      if (o) delete state.ownershipTokens[token];
      save(state);
      if (!o || now() > o.expiresAt || o.studentId !== V.normalizeStudentId(studentId)) {
        throw new ApiError("OWNERSHIP_INVALID", "Your Gmail verification expired or does not match this Student ID. Verify again.");
      }
      return o.studentId;
    },
    isRegistered: function (studentId) {
      return !!load().registrations[V.normalizeStudentId(studentId)];
    },
    /* For the Super Admin mock: has this student's account been activated
       (first sign-in or registration)? Returns the account's sign-in Gmail
       (it may differ from the masterlist after an approved e-mail change),
       never recovery contacts, phone numbers or credentials. */
    accountStatus: function (studentId) {
      var r = load().registrations[V.normalizeStudentId(studentId)];
      return r ? { activated: true, activatedAt: r.registeredAt, via: r.activatedVia || "registration", gclassEmail: r.gclassEmail } : { activated: false };
    },
  });
})(window.ExamApp);
