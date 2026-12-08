/* ==========================================================================
   Biometric Vault — shared UI: section navigation, labels, step-up
   re-authentication dialog, confirm dialog, small formatters.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var api = ExamApp.api;
  var routes = ExamApp.config.routes;

  var NAV = [
    { key: "overview",    label: "Overview",     href: routes.vault },
    { key: "fingerprint", label: "Fingerprint",  href: routes.vaultFingerprint },
    { key: "face",        label: "Face",         href: routes.vaultFace },
    { key: "verify",      label: "Verify",       href: routes.vaultVerify },
    { key: "devices",     label: "Devices",      href: routes.vaultDevices },
    { key: "history",     label: "History",      href: routes.vaultHistory },
    { key: "recovery",    label: "Recovery",     href: routes.vaultRecovery },
  ];

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var EMBLEM =
    '<svg viewBox="0 0 76 84" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M38 3 72 15v26c0 20-14 33-34 40C18 74 4 61 4 41V15Z"/>' +
      '<path d="M38 11 64 20v21c0 15-10 25-26 31-16-6-26-16-26-31V20Z" stroke-opacity=".4"/>' +
      '<g class="vault-emblem__core" stroke-linecap="round" stroke-width="2.2">' +
        '<path d="M25 37a13.5 13.5 0 0 1 26 0"/>' +
        '<path d="M30 52c-1-3-1.5-7-1.5-10a9.5 9.5 0 0 1 19 0v2"/>' +
        '<path d="M34.5 56c-1.3-4-2-8.5-2-13a5.5 5.5 0 0 1 11 0c0 4 .5 7.5 1.6 10.5"/>' +
        '<path d="M38 43c0 5 .8 9.5 2.6 13.5"/>' +
      "</g>" +
    "</svg>";

  function renderNav(active) {
    document.querySelectorAll("[data-vault-emblem]").forEach(function (e) { e.innerHTML = EMBLEM; });
    var el = document.querySelector("[data-vault-nav]");
    if (!el) return;
    el.innerHTML = '<ul class="vault-nav__list">' + NAV.map(function (n) {
      return '<li><a class="vault-nav__link" href="' + n.href + '"' + (n.key === active ? ' aria-current="page"' : "") + ">" + n.label + "</a></li>";
    }).join("") + "</ul>";
    var current = el.querySelector('[aria-current="page"]');
    if (current && current.scrollIntoView && el.scrollWidth > el.clientWidth) {
      el.scrollLeft = current.offsetLeft - 16;
    }
  }

  function badge(tone, text) {
    var b = document.createElement("span");
    b.className = "badge badge--" + tone;
    b.textContent = text;
    return b;
  }

  var TYPE = {
    "platform": "Built-in (this device)",
    "cross-platform": "Phone or security key",
    "unknown": "Passkey",
  };

  var REASON = {
    "lost-device": "Lost device", "replaced": "Device replaced", "no-longer-used": "No longer used",
    "compromised": "Possibly compromised", "other": "Other", "recovery-approved": "Recovery approved",
    "gmail-change-approved": "Gmail change approved",
  };

  var EVENT = {
    "registration": "Credential registered", "authentication": "Verification attempt",
    "revocation": "Credential revoked", "recovery-request": "Recovery requested",
    "recovery-decision": "Recovery decision", "face-enrollment": "Face enrollment",
    "face-verification": "Face verification", "consent": "Privacy consent",
  };

  /* outcome -> [tone, label] */
  var OUTCOME = {
    "registered-unverified": ["warning", "Registered · unverified (mock)"],
    "server-unavailable": ["info", "Not verified · server offline"],
    "rejected": ["error", "Rejected"],
    "blocked": ["error", "Blocked"],
    "revoked": ["warning", "Revoked"],
    "pending": ["info", "Pending"],
    "under-review": ["info", "Under review"],
    "approved": ["success", "Approved"],
    "rejected-request": ["error", "Rejected"],
    "provider-not-configured": ["info", "Provider not configured"],
    "recorded": ["success", "Recorded"],
    "seed": ["mock", "Mock seed"],
  };

  function credentialStatus(c) {
    if (c.status === "revoked") return ["error", "Revoked"];
    if (c.verification === "unverified-mock") return ["warning", "Active · unverified (mock)"];
    return ["success", "Active"];
  }

  function outcome(o) { return OUTCOME[o] || ["info", o]; }

  function when(isoStr, fallback) { return isoStr ? ui.formatDate(isoStr) : (fallback || "—"); }

  /* Best-effort default device name from the browser (student can edit). */
  function guessDeviceName() {
    var ua = navigator.userAgent || "";
    var os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone / iPad"
      : /Mac OS X/.test(ua) ? "Mac" : /CrOS/.test(ua) ? "Chromebook" : /Linux/.test(ua) ? "Linux" : "Device";
    var br = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox"
      : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
    return os + " · " + br;
  }

  /* ---- Dialogs (native <dialog>: focus is trapped, Esc cancels) ----------- */

  function makeDialog(labelId) {
    var d = document.createElement("dialog");
    d.className = "vault-dialog";
    d.setAttribute("aria-labelledby", labelId);
    document.body.appendChild(d);
    return d;
  }

  /* Ask the student to confirm. -> Promise<boolean> */
  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      var d = makeDialog("vd-confirm-title");
      d.innerHTML =
        '<div class="vault-dialog__body">' +
          '<h2 class="vault-dialog__title" id="vd-confirm-title"></h2>' +
          '<div class="vault-dialog__text"></div>' +
          '<div class="form-actions">' +
            '<button class="btn btn--ghost" type="button" data-no>Cancel</button>' +
            '<button class="btn ' + (opts.danger ? "btn--danger" : "btn--primary") + '" type="button" data-yes></button>' +
          "</div>" +
        "</div>";
      d.querySelector(".vault-dialog__title").textContent = opts.title;
      var text = d.querySelector(".vault-dialog__text");
      if (opts.node) text.appendChild(opts.node); else text.textContent = opts.text || "";
      d.querySelector("[data-yes]").textContent = opts.confirmLabel || "Confirm";
      var done = function (v) { if (d.open) d.close(); d.remove(); resolve(v); };
      d.querySelector("[data-no]").addEventListener("click", function () { done(false); });
      d.querySelector("[data-yes]").addEventListener("click", function () { done(true); });
      d.addEventListener("cancel", function (e) { e.preventDefault(); done(false); });
      d.showModal();
      d.querySelector("[data-no]").focus();
    });
  }

  /* Step-up: code to the registered Gmail. Resolves when verified; rejects
     with { code: "REAUTH_CANCELLED" } if the student closes it. */
  function reauthDialog(session) {
    return new Promise(function (resolve, reject) {
      var d = makeDialog("vd-reauth-title");
      var verifier = null;
      d.innerHTML =
        '<div class="vault-dialog__body stack">' +
          '<h2 class="vault-dialog__title" id="vd-reauth-title">Confirm it\'s you</h2>' +
          '<p class="text-muted">Changes to biometric credentials need a fresh check. We\'ll send a code to your registered Gmail ' +
            "<strong>" + esc(session.maskedEmail || "") + "</strong>.</p>" +
          '<div class="alert cut-frame" role="alert" tabindex="-1" hidden data-alert></div>' +
          '<div data-otp></div>' +
          '<div class="form-actions" style="margin-top:0">' +
            '<button class="btn btn--ghost" type="button" data-cancel>Cancel</button>' +
            '<button class="btn btn--primary" type="button" data-send>Send code</button>' +
          "</div>" +
        "</div>";
      var sendBtn = d.querySelector("[data-send]");
      var alertEl = d.querySelector("[data-alert]");
      var finish = function (ok, err) {
        if (verifier) verifier.destroy();
        if (d.open) d.close();
        d.remove();
        if (ok) resolve(); else reject(err || { code: "REAUTH_CANCELLED", message: "Confirmation cancelled. Nothing was changed." });
      };
      d.querySelector("[data-cancel]").addEventListener("click", function () { finish(false); });
      d.addEventListener("cancel", function (e) { e.preventDefault(); finish(false); });

      sendBtn.addEventListener("click", function () {
        ui.hideAlert(alertEl);
        ui.setBusy(sendBtn, true, "Sending code");
        api.startStepUp(session.token).then(function (challenge) {
          sendBtn.hidden = true;
          verifier = ExamApp.OtpVerifier.mount(d.querySelector("[data-otp]"), {
            challenge: challenge,
            verify: api.verifyOtp,
            resend: api.resendOtp,
            onVerified: function () { setTimeout(function () { finish(true); }, 400); },
            onRestart: function () {
              verifier.destroy(); verifier = null;
              ui.setBusy(sendBtn, false);
              sendBtn.hidden = false;
              sendBtn.focus();
            },
          });
        }).catch(function (err) {
          ui.setBusy(sendBtn, false);
          if (err && err.code === "SESSION_INVALID") { finish(false, err); return; }
          ui.showAlert(alertEl, { title: "Unable to send code", message: ui.errorMessage(err) });
        });
      });

      d.showModal();
      sendBtn.focus();
    });
  }

  /* Run fn(); if the server asks for fresh re-authentication, do the
     step-up and retry once. The SERVER decides when this is needed. */
  function withReauth(session, fn) {
    return fn().catch(function (err) {
      if (!err || err.code !== "REAUTH_REQUIRED") throw err;
      return reauthDialog(session).then(fn);
    });
  }

  /* Map any failure from a passkey ceremony or vault call to a state card.
     Keeps "device unavailable" visibly different from "authentication
     failed" and from "cancelled". -> { step, flow, tone, title, text } */
  var CAP_TEXT = {
    "insecure-context": "Passkeys need a secure connection (HTTPS or localhost).",
    "unsupported": "This browser or device does not support passkeys (WebAuthn).",
  };

  function describeFailure(err, during) {
    var kind = err && err.kind;
    var code = err && err.code;
    var msg = err && err.message;
    if (kind === "cancelled") return { step: "device", flow: "failed", label: "Cancelled", tone: "warning", title: "Prompt cancelled or timed out", text: "Nothing was " + (during === "register" ? "registered" : "verified") + ". Try again when you're ready." };
    if (kind === "unsupported" || kind === "insecure-context") return { step: "device", flow: "unavailable", label: "Unavailable", tone: "unavailable", title: "Not available on this device", text: CAP_TEXT[kind] + " This is a device limitation, not a failed check." };
    if (kind === "already-registered") return { step: "device", flow: "failed", label: "Already registered", tone: "warning", title: "This authenticator is already registered", text: "Your account already has a passkey on this authenticator. Use it, or remove it in Devices first." };
    if (kind === "error") return { step: "device", flow: "failed", label: "Device error", tone: "error", title: "Device error", text: "Your device could not complete the prompt. Try again." };
    if (code === "REAUTH_CANCELLED") return { step: "reauth", flow: "failed", label: "Cancelled", tone: "info", title: "Cancelled", text: "You didn't confirm with a Gmail code, so nothing was changed." };
    if (code === "CONSENT_REQUIRED") return { step: "consent", flow: "failed", label: "Required", tone: "warning", title: "Consent required", text: msg };
    if (code === "SERVER_VERIFICATION_UNAVAILABLE") return { step: "server", flow: "unavailable", label: "Server offline", tone: "info", title: "Not verified — vault server not connected", text: msg };
    if (code === "RATE_LIMITED") return { step: "server", flow: "failed", label: "Paused", tone: "error", title: "Temporarily paused", text: msg };
    if (code === "NO_CREDENTIALS") return { step: "lookup", flow: "unavailable", label: "None enrolled", tone: "unavailable", title: "No credential enrolled", text: msg + " Register one first, or keep using your Gmail code." };
    if (code === "CREDENTIAL_LIMIT") return { step: "server", flow: "failed", label: "Limit reached", tone: "warning", title: "Device limit reached", text: msg };
    if (code === "CHALLENGE_EXPIRED" || code === "CHALLENGE_NOT_FOUND") return { step: "server", flow: "failed", label: "Expired", tone: "warning", title: "Request expired", text: msg };
    if (code) return { step: "server", flow: "failed", label: "Rejected", tone: "error", title: "Rejected by the vault", text: msg };
    return { step: "server", flow: "failed", label: "Error", tone: "error", title: "Something went wrong", text: ui.errorMessage(err) };
  }

  /* Drive an <ol class="flow"> with [data-flow] steps. */
  function flowController(list) {
    function step(name) { return list.querySelector('[data-flow="' + name + '"]'); }
    return {
      reset: function () {
        list.querySelectorAll("[data-flow]").forEach(function (li) {
          li.className = "flow__step";
          li.removeAttribute("aria-current");
          li.querySelector(".flow__state").textContent = "Waiting";
        });
      },
      set: function (name, state, label) {
        var li = step(name);
        if (!li) return;
        li.className = "flow__step" + (state ? " is-" + state : "");
        if (state === "active") li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
        li.querySelector(".flow__state").textContent = label || "";
      },
      active: function () {
        var li = list.querySelector(".flow__step.is-active");
        return li ? li.getAttribute("data-flow") : null;
      },
      /* Show a describeFailure() result on the step that was running
         (server/lookup errors can surface while an earlier step is active). */
      fail: function (f) {
        var running = this.active();
        var target = (f.step === "server" || f.step === "lookup") && running ? running : f.step;
        if (!step(target)) target = running || target;      // this flow has no such step
        if (running && running !== target) this.set(running, "", "Stopped");
        this.set(target, f.flow, f.label);
        this.skipAfter(target);
        return target;
      },
      /* Mark every step after `name` as skipped. */
      skipAfter: function (name) {
        var after = false;
        list.querySelectorAll("[data-flow]").forEach(function (li) {
          if (after && !/is-(done|failed|unavailable)/.test(li.className)) {
            li.className = "flow__step is-skipped";
            li.querySelector(".flow__state").textContent = "Not reached";
          }
          if (li.getAttribute("data-flow") === name) after = true;
        });
      },
    };
  }

  function renderChecks(list, checks, pending) {
    list.textContent = "";
    (checks || []).forEach(function (c) {
      var li = document.createElement("li");
      li.className = "checklist__item";
      li.append(c);
      li.appendChild(badge("success", "Passed (pre-check)"));
      list.appendChild(li);
    });
    (pending || []).forEach(function (c) {
      var li = document.createElement("li");
      li.className = "checklist__item";
      li.append(c);
      li.appendChild(badge("warning", "Needs vault server"));
      list.appendChild(li);
    });
  }

  /* Session errors on vault pages send the student back to sign-in. */
  function handleSessionError(err) {
    if (err && err.code === "SESSION_INVALID") { ExamApp.auth.signOut(); return true; }
    return false;
  }

  ExamApp.vaultUi = Object.freeze({
    renderNav: renderNav,
    badge: badge,
    esc: esc,
    TYPE: TYPE,
    REASON: REASON,
    EVENT: EVENT,
    outcome: outcome,
    credentialStatus: credentialStatus,
    when: when,
    guessDeviceName: guessDeviceName,
    confirmDialog: confirmDialog,
    reauthDialog: reauthDialog,
    withReauth: withReauth,
    handleSessionError: handleSessionError,
    describeFailure: describeFailure,
    flowController: flowController,
    renderChecks: renderChecks,
  });
})(window.ExamApp);
