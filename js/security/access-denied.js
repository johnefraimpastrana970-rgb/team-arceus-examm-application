/* ==========================================================================
   Access-denied page (access-denied.html?reason=<code>).

   Shows ONE of a fixed set of messages (docs/security/access-control.md §8).
   Nothing from the URL is ever displayed: unknown or missing codes fall
   back to the generic "restricted resource" message. Messages never say
   why access was refused.

   Return actions: "Sign in" for session problems; otherwise a link to the
   dashboard of any environment this tab is signed in to (that dashboard
   re-checks the session with its server), or the gateway.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var portals = ExamApp.portals;

  var REASONS = {
    "unauthenticated": { title: "Sign-in required", text: "Your session is not authenticated. Please log in to continue.", signIn: true },
    "expired":         { title: "Session expired", text: "Your session has expired. Please sign in again.", signIn: true },
    "role":            { title: "Access denied", text: "You do not have permission to access this section." },
    "restricted":      { title: "Account restricted", text: "Your account is currently restricted. Please contact the appropriate administrator.", signIn: true },
    "class":           { title: "Class unavailable", text: "This class is not currently available to your account." },
    "exam-code":       { title: "Code not accepted", text: "The examination code is invalid or unavailable." },
    "resource":        { title: "Access denied", text: "You cannot access this resource with your current permissions." },
  };

  var code = new URLSearchParams(window.location.search).get("reason");
  var reason = Object.prototype.hasOwnProperty.call(REASONS, code) ? REASONS[code] : REASONS.resource;

  document.getElementById("denied-title").textContent = reason.title;
  document.getElementById("denied-text").textContent = reason.text;
  document.title = reason.title + " · ICCT Engineering Online Examination";

  var actions = document.getElementById("denied-actions");

  function link(href, label, primary) {
    var a = document.createElement("a");
    a.className = "btn " + (primary ? "btn--primary" : "btn--ghost");
    a.href = href;
    a.textContent = label;
    actions.appendChild(a);
  }

  var sessions = reason.signIn ? [] : portals.signedIn();
  if (sessions.length) {
    sessions.forEach(function (x, i) {
      link(portals.url(x.env, x.env.dashboard), "Return to " + x.env.label + " dashboard", i === 0);
    });
    // Wrong environment for this tab's account: allow switching accounts.
    if (code === "role") link(portals.gateway, "Sign in with a different account", false);
  } else {
    link(portals.gateway, reason.signIn ? "Sign in" : "Go to sign-in", true);
  }
})(window.ExamApp);
