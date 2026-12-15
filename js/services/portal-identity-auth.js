/* Supabase identity OTP and token refresh shared by Student and Teacher portals. */
(function (ExamApp) {
  "use strict";

  var OTP_LENGTH = 8;
  var ENDPOINT = "/functions/v1/identifier-auth";

  function config() {
    var value = ExamApp.supabaseConfig;
    if (!value || !value.url || !value.anonKey) {
      throw new ExamApp.ApiError("CONFIGURATION", "Supabase sign-in is not configured.");
    }
    return value;
  }

  function requestJson(url, options, failureMessage) {
    return fetch(url, options).then(function (response) {
      return response.text().then(function (text) {
        var body;
        try {
          body = text ? JSON.parse(text) : {};
        } catch (e) {
          throw new ExamApp.ApiError("BAD_RESPONSE", "Supabase returned an invalid response.");
        }
        if (!response.ok) {
          var message = body && (body.msg || body.message || body.error_description || body.error);
          throw new ExamApp.ApiError(
            response.status === 429 ? "RATE_LIMITED" : response.status >= 500 ? "SERVICE_UNAVAILABLE" : "SIGNIN_FAILED",
            typeof message === "string" ? message : failureMessage,
            { status: response.status },
          );
        }
        if (!body || typeof body !== "object") {
          throw new ExamApp.ApiError("BAD_RESPONSE", "Supabase returned an invalid response.");
        }
        return body;
      });
    }).catch(function (error) {
      if (error instanceof ExamApp.ApiError) throw error;
      return diagnoseFailedRequest(url);
    });
  }

  /* A browser reports a CORS refusal exactly like a lost connection. The
     sign-in function only answers the site addresses in its ALLOWED_ORIGINS
     secret, so tell those cases apart instead of blaming the network. */
  function diagnoseFailedRequest(url) {
    var location = window.location;
    if (location && location.protocol === "file:") {
      return Promise.reject(new ExamApp.ApiError("ORIGIN_NOT_ALLOWED",
        "Sign-in does not work on a page opened as a file. Open the app through its web address " +
        "(for example http://localhost:8080) and try again."));
    }
    var origin = location && typeof location.origin === "string" ? location.origin : "";
    // An opaque "no-cors" request still succeeds when the server is reachable.
    return fetch(url, { method: "GET", mode: "no-cors", cache: "no-store" }).then(function () {
      if (typeof console !== "undefined" && console.error) {
        console.error("The sign-in service refused this site address (" + (origin || "unknown origin") +
          "). Add it to the identifier-auth ALLOWED_ORIGINS secret (see docs/supabase-setup.md).");
      }
      throw new ExamApp.ApiError("ORIGIN_NOT_ALLOWED",
        "Sign-in is not enabled for this site address" + (origin ? " (" + origin + ")" : "") +
        ". Open the app from its approved address (for example http://localhost:8080) or ask the administrator to allow this one.");
    }, function () {
      throw new ExamApp.ApiError("NETWORK", "Could not reach Supabase. Check your connection and try again.");
    });
  }

  function sessionShape(value) {
    var expiresAt = Number(value && value.expires_at);
    if (!expiresAt && value && Number.isFinite(value.expires_in)) {
      expiresAt = Math.floor(Date.now() / 1000) + value.expires_in;
    }
    if (!value || typeof value.access_token !== "string" || typeof value.refresh_token !== "string" ||
        !Number.isFinite(expiresAt)) {
      throw new ExamApp.ApiError("BAD_RESPONSE", "Supabase did not return a valid sign-in session.");
    }
    return {
      access_token: value.access_token,
      refresh_token: value.refresh_token,
      expires_at: expiresAt,
      token_type: typeof value.token_type === "string" ? value.token_type : "bearer",
    };
  }

  function challengeFrom(body) {
    var challenge = body && body.challenge;
    if (!challenge || typeof challenge.challengeId !== "string" || challenge.length !== OTP_LENGTH ||
        typeof challenge.maskedDestination !== "string" || !Number.isFinite(challenge.expiresAt) ||
        !Number.isFinite(challenge.resendAvailableAt) || !Number.isFinite(challenge.attemptsLeft) ||
        !Number.isFinite(challenge.resendsLeft)) {
      throw new ExamApp.ApiError("BAD_RESPONSE", "Sign-in did not return a valid code request.");
    }
    return challenge;
  }

  function forPortal(portal) {
    function functionRequest(action, details) {
      var cfg;
      try {
        cfg = config();
      } catch (error) {
        return Promise.reject(error);
      }
      return requestJson(cfg.url.replace(/\/+$/, "") + ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: cfg.anonKey,
          Authorization: "Bearer " + cfg.anonKey,
        },
        body: JSON.stringify(Object.assign({ action: action, portal: portal }, details || {})),
      }, "Portal sign-in could not be completed.");
    }

    return Object.freeze({
      start: function (identifier) {
        return functionRequest("start", { identifier: identifier }).then(challengeFrom);
      },
      verify: function (challengeId, code) {
        return functionRequest("verify", { challengeId: challengeId, code: code }).then(function (body) {
          if (!body || body.portal !== portal || typeof body.externalId !== "string" ||
              !body.session || typeof body.session.access_token !== "string") {
            throw new ExamApp.ApiError("BAD_RESPONSE", "Supabase did not return a valid verified portal session.");
          }
          var authUserId = typeof body.authUserId === "string" ? body.authUserId :
            body.session.user && typeof body.session.user.id === "string" ? body.session.user.id : "";
          var attributes = body.attributes && typeof body.attributes === "object" && !Array.isArray(body.attributes)
            ? body.attributes : {};
          return {
            portal: body.portal,
            externalId: body.externalId,
            authUserId: authUserId,
            displayName: typeof body.displayName === "string" ? body.displayName : "",
            maskedEmail: typeof body.maskedEmail === "string" ? body.maskedEmail : "",
            attributes: attributes,
            session: sessionShape(body.session),
          };
        });
      },
      resend: function (challengeId) {
        return functionRequest("resend", { challengeId: challengeId }).then(challengeFrom);
      },
    });
  }

  function refreshSession(refreshToken) {
    var cfg;
    try {
      cfg = config();
    } catch (error) {
      return Promise.reject(error);
    }
    return requestJson(cfg.url.replace(/\/+$/, "") + "/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: cfg.anonKey,
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    }, "Your Supabase session could not be refreshed. Sign in again.").then(sessionShape);
  }

  ExamApp.portalIdentityAuth = Object.freeze({
    forPortal: forPortal,
    refreshSession: refreshSession,
  });
  ExamApp.studentIdentityAuth = forPortal("student");
  ExamApp.teacherIdentityAuth = forPortal("teacher");
})(window.ExamApp);
