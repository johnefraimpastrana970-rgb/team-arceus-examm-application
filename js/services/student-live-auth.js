/* Supabase-backed Student sign-in adapter. */
(function (ExamApp) {
  "use strict";

  if (!ExamApp.api || !ExamApp.studentIdentityAuth || !ExamApp.validate || !ExamApp.ApiError) {
    throw new Error("Student live sign-in dependencies are not loaded.");
  }

  var pendingLogins = Object.create(null);
  var challengeLogins = Object.create(null);
  var LOGIN_TTL_MS = 10 * 60 * 1000;

  function fail(code, message) {
    return Promise.reject(new ExamApp.ApiError(code, message));
  }

  function randomId() {
    var bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (byte) {
      return ("0" + byte.toString(16)).slice(-2);
    }).join("");
  }

  function findLogin(loginId) {
    var login = pendingLogins[loginId];
    if (!login || Date.now() > login.expiresAt) {
      delete pendingLogins[loginId];
      return null;
    }
    return login;
  }

  function loginView(login) {
    return {
      loginId: login.id,
      studentId: login.studentId,
      maskedEmail: login.verified ? login.verified.maskedEmail : "",
      hasRecoveryEmail: false,
      steps: [{ factor: "email-otp", status: login.verified ? "verified" : "pending",
        method: login.verified ? "gclass-email" : null }],
      complete: !!login.verified,
      expiresAt: login.expiresAt,
    };
  }

  ExamApp.api.registerPartialAdapter("live", {
    startLogin: function (studentId) {
      var error = ExamApp.validate.studentId(studentId);
      if (error) return fail("INVALID_STUDENT_ID", error);
      var id = "student_" + randomId();
      var login = {
        id: id,
        studentId: ExamApp.validate.normalizeStudentId(studentId),
        expiresAt: Date.now() + LOGIN_TTL_MS,
        challengeId: null,
        verified: null,
      };
      pendingLogins[id] = login;
      return Promise.resolve(loginView(login));
    },

    sendLoginOtp: function (loginId, channel) {
      var login = findLogin(loginId);
      if (!login) return fail("LOGIN_EXPIRED", "This sign-in attempt expired. Please start again.");
      if (channel && channel !== "primary") return fail("NO_RECOVERY_EMAIL", "No verified recovery e-mail is available.");
      if (login.verified) return fail("OUT_OF_SEQUENCE", "This sign-in code has already been verified.");
      if (login.challengeId) {
        return Promise.resolve(login.challenge);
      }
      return ExamApp.studentIdentityAuth.start(login.studentId).then(function (challenge) {
        login.challengeId = challenge.challengeId;
        login.challenge = challenge;
        challengeLogins[challenge.challengeId] = login.id;
        return challenge;
      });
    },

    verifyOtp: function (challengeId, code) {
      var loginId = challengeLogins[challengeId];
      var login = loginId && findLogin(loginId);
      if (!login || login.challengeId !== challengeId) {
        return fail("CHALLENGE_NOT_FOUND", "This sign-in code request was not found. Start again.");
      }
      return ExamApp.studentIdentityAuth.verify(challengeId, code).then(function (verified) {
        if (verified.portal !== "student" ||
            ExamApp.validate.normalizeStudentId(verified.externalId) !== login.studentId) {
          throw new ExamApp.ApiError("BAD_RESPONSE", "The verified account did not match this Student ID. Start again.");
        }
        login.verified = verified;
        delete challengeLogins[challengeId];
        return { purpose: "login", login: loginView(login) };
      });
    },

    resendOtp: function (challengeId) {
      var loginId = challengeLogins[challengeId];
      var login = loginId && findLogin(loginId);
      if (!login || login.challengeId !== challengeId) {
        return fail("CHALLENGE_NOT_FOUND", "This sign-in code request was not found. Start again.");
      }
      return ExamApp.studentIdentityAuth.resend(challengeId).then(function (challenge) {
        login.challenge = challenge;
        return challenge;
      });
    },

    completeLogin: function (loginId) {
      var login = findLogin(loginId);
      if (!login || !login.verified) {
        return fail("LOGIN_INCOMPLETE", "Verify the code before continuing.");
      }
      var verified = login.verified;
      var attrs = verified.attributes || {};
      var issuedAt = new Date().toISOString();
      var profile = {
        studentId: login.studentId,
        fullName: verified.displayName || login.studentId,
        program: typeof attrs.program === "string" ? attrs.program : "",
        yearLevel: attrs.yearLevel == null ? "" : attrs.yearLevel,
        section: typeof attrs.section === "string" ? attrs.section : null,
        academicYear: typeof attrs.academicYear === "string" ? attrs.academicYear : ExamApp.config.academicTerm.academicYear,
        semester: typeof attrs.semester === "string" ? attrs.semester : ExamApp.config.academicTerm.semester,
        enrollmentStatus: typeof attrs.status === "string" ? attrs.status : "enrolled",
        gclassEmail: verified.maskedEmail,
        recoveryEmail: null,
        recoveryEmailVerified: false,
        phoneMasked: null,
        phoneVerified: false,
        passkeyCount: 0,
        registeredAt: "",
        sessionIssuedAt: issuedAt,
      };
      delete pendingLogins[loginId];
      return Promise.resolve({
        studentId: login.studentId,
        maskedEmail: verified.maskedEmail,
        factors: [{ factor: "email-otp", method: "gclass-email", status: "verified" }],
        assurance: "verified",
        token: verified.session.access_token,
        issuedAt: issuedAt,
        identityUserId: verified.authUserId,
        identitySession: verified.session,
        identityProfile: profile,
      });
    },
  });
})(window.ExamApp);
