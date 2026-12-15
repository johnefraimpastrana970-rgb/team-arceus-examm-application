/* Supabase-backed Teacher sign-in adapter. */
(function (ExamApp) {
  "use strict";

  if (!ExamApp.teacherApi || !ExamApp.teacherIdentityAuth || !ExamApp.teacherConfig || !ExamApp.ApiError) {
    throw new Error("Teacher live sign-in dependencies are not loaded.");
  }

  var pendingChallenges = Object.create(null);

  function fail(code, message) {
    return Promise.reject(new ExamApp.ApiError(code, message));
  }

  function normalizeEmployeeId(value) {
    return String(value || "").replace(/\s/g, "").toUpperCase();
  }

  function sessionExpiry(session) {
    var timestamp = Number(session.expires_at);
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
      throw new ExamApp.ApiError("BAD_RESPONSE", "Supabase did not return a valid sign-in expiry.");
    }
    return new Date(timestamp * 1000).toISOString();
  }

  ExamApp.teacherApi.registerPartialAdapter("live", {
    startSignIn: function (employeeId) {
      var id = normalizeEmployeeId(employeeId);
      if (!ExamApp.teacherConfig.employeeIdPattern.test(id)) {
        return fail("VALIDATION", ExamApp.teacherConfig.employeeIdFormatMessage);
      }
      return ExamApp.teacherIdentityAuth.start(id).then(function (challenge) {
        pendingChallenges[challenge.challengeId] = { employeeId: id, challenge: challenge };
        return {
          signInId: challenge.challengeId,
          employeeId: id,
          maskedEmail: challenge.maskedDestination,
          challenge: challenge,
        };
      });
    },

    verifyOtp: function (challengeId, code) {
      var pending = pendingChallenges[challengeId];
      if (!pending) return fail("OTP_NOT_FOUND", "This code request was not found. Please start again.");
      return ExamApp.teacherIdentityAuth.verify(challengeId, code).then(function (verified) {
        var id = normalizeEmployeeId(verified.externalId);
        if (verified.portal !== "teacher" || id !== pending.employeeId ||
            !ExamApp.teacherConfig.employeeIdPattern.test(id)) {
          throw new ExamApp.ApiError("BAD_RESPONSE", "The verified account did not match this Employee ID. Start again.");
        }
        var attrs = verified.attributes || {};
        var issuedAt = new Date().toISOString();
        var expiresAt = sessionExpiry(verified.session);
        delete pendingChallenges[challengeId];
        return {
          purpose: "teacher-sign-in",
          session: {
            token: verified.session.access_token,
            employeeId: id,
            maskedEmail: verified.maskedEmail,
            issuedAt: issuedAt,
            expiresAt: expiresAt,
            identityUserId: verified.authUserId,
            identitySession: verified.session,
            identityProfile: {
              employeeId: id,
              fullName: verified.displayName || id,
              title: typeof attrs.title === "string" ? attrs.title : "",
              department: typeof attrs.department === "string" ? attrs.department : "",
              maskedEmail: verified.maskedEmail,
              role: "teacher",
              status: "active",
              permissions: attrs.permissions && typeof attrs.permissions === "object" && !Array.isArray(attrs.permissions)
                ? attrs.permissions : {},
              academicYear: typeof attrs.academicYear === "string" ? attrs.academicYear : "",
              semester: typeof attrs.semester === "string" ? attrs.semester : "",
            },
          },
        };
      });
    },

    resendOtp: function (challengeId) {
      if (!pendingChallenges[challengeId]) {
        return fail("OTP_NOT_FOUND", "This code request was not found. Please start again.");
      }
      return ExamApp.teacherIdentityAuth.resend(challengeId).then(function (challenge) {
        pendingChallenges[challengeId].challenge = challenge;
        return challenge;
      });
    },
  });
})(window.ExamApp);
