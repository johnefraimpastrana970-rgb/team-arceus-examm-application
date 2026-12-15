/* ==========================================================================
   OTP verifier — reusable one-time-code component.

   ExamApp.OtpVerifier.mount(container, {
     challenge,               // OtpChallenge from the API
     verify(challengeId, code) -> Promise<result>
     resend(challengeId)       -> Promise<OtpChallenge>
     onVerified(result)
     onLocked()               // optional: challenge locked (too many attempts)
     onRestart()              // optional: shows a "Start over" button when stuck
   }) -> { destroy() }

   Expiry, cooldown and attempt limits are enforced by the server;
   this component only mirrors them for feedback.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var uid = 0;

  var STATUS = {
    awaiting:  { label: "Awaiting code", tone: "info" },
    verifying: { label: "Verifying",     tone: "info" },
    invalid:   { label: "Incorrect code", tone: "warning" },
    expired:   { label: "Expired",       tone: "warning" },
    locked:    { label: "Locked",        tone: "error" },
    verified:  { label: "Verified",      tone: "success" },
    error:     { label: "Error",         tone: "error" },
  };

  function mount(container, opts) {
    var id = "otp" + (++uid);
    var ch = opts.challenge;
    var state = "awaiting";
    var timer = null;

    var root = document.createElement("div");
    root.className = "otp";
    root.innerHTML =
      '<div class="otp__head">' +
        '<p class="otp__dest">Enter the ' + ch.length + '-digit code sent to <strong class="otp__email"></strong>.</p>' +
        '<span class="badge" data-otp-badge></span>' +
      '</div>' +
      '<fieldset class="otp__fieldset">' +
        '<legend class="field__label">Verification code</legend>' +
        '<div class="otp__boxes" role="group"></div>' +
      '</fieldset>' +
      '<p class="otp__status" id="' + id + '-status" role="status" aria-live="polite"></p>' +
      '<div class="otp__meta">' +
        '<span data-otp-timer></span>' +
        '<span data-otp-attempts></span>' +
      '</div>' +
      '<div class="otp__actions">' +
        '<button class="btn btn--primary" type="button" data-otp-verify>Verify code</button>' +
        '<button class="btn btn--ghost" type="button" data-otp-resend>Resend code</button>' +
        '<button class="btn btn--ghost" type="button" data-otp-restart hidden>Start over</button>' +
      '</div>';

    var boxesEl = root.querySelector(".otp__boxes");
    var statusEl = root.querySelector(".otp__status");
    var badgeEl = root.querySelector("[data-otp-badge]");
    var timerEl = root.querySelector("[data-otp-timer]");
    var attemptsEl = root.querySelector("[data-otp-attempts]");
    var verifyBtn = root.querySelector("[data-otp-verify]");
    var resendBtn = root.querySelector("[data-otp-resend]");
    var restartBtn = root.querySelector("[data-otp-restart]");
    root.querySelector(".otp__email").textContent = ch.maskedDestination;

    var inputs = [];
    for (var i = 0; i < ch.length; i++) {
      var input = document.createElement("input");
      input.className = "otp__digit";
      input.type = "text";
      input.inputMode = "numeric";
      input.maxLength = ch.length;           // allows paste / autofill of the whole code
      input.autocomplete = i === 0 ? "one-time-code" : "off";
      input.setAttribute("aria-label", "Digit " + (i + 1) + " of " + ch.length);
      input.setAttribute("aria-describedby", id + "-status");
      input.dataset.index = i;
      boxesEl.appendChild(input);
      inputs.push(input);
    }

    function code() {
      return inputs.map(function (x) { return x.value; }).join("");
    }

    function clearBoxes() {
      inputs.forEach(function (x) { x.value = ""; x.classList.remove("is-filled"); });
    }

    function fillFrom(index, text) {
      var digits = text.replace(/\D/g, "").split("");
      for (var k = 0; k < digits.length && index + k < inputs.length; k++) {
        inputs[index + k].value = digits[k];
        inputs[index + k].classList.add("is-filled");
      }
      var next = Math.min(index + digits.length, inputs.length - 1);
      inputs[next].focus();
      inputs[next].select();
    }

    function setStatus(next, message) {
      state = next;
      var s = STATUS[next];
      badgeEl.textContent = s.label;
      badgeEl.className = "badge badge--" + s.tone;
      statusEl.textContent = message || "";
      statusEl.className = "otp__status otp__status--" + s.tone;
      root.dataset.state = next;

      var dead = next === "locked" || next === "verified";
      inputs.forEach(function (x) {
        x.disabled = dead || next === "expired" || next === "verifying";
        x.setAttribute("aria-invalid", String(next === "invalid"));
      });
      verifyBtn.disabled = dead || next === "expired" || next === "verifying";
      restartBtn.hidden = !(opts.onRestart && (next === "locked"));
      renderMeta();
    }

    function renderMeta() {
      var t = Date.now();
      if (state === "verified" || state === "locked") {
        timerEl.textContent = "";
        resendBtn.disabled = true;
        resendBtn.textContent = "Resend code";
        attemptsEl.textContent = state === "locked" ? "No attempts left" : "";
        return;
      }
      var left = ch.expiresAt - t;
      if (left <= 0 && state !== "expired" && state !== "verifying") {
        setStatus("expired", "This code has expired. Request a new one.");
        return;
      }
      timerEl.textContent = left > 0 ? "Code expires in " + ui.formatDuration(left) : "Code expired";
      attemptsEl.textContent = ch.attemptsLeft + (ch.attemptsLeft === 1 ? " attempt" : " attempts") + " left";

      var wait = ch.resendAvailableAt - t;
      if (ch.resendsLeft <= 0) {
        resendBtn.disabled = true;
        resendBtn.textContent = "No resends left";
      } else if (wait > 0) {
        resendBtn.disabled = true;
        resendBtn.textContent = "Resend in " + ui.formatDuration(wait);
      } else if (resendBtn.getAttribute("aria-busy") !== "true") {
        resendBtn.disabled = false;
        resendBtn.textContent = "Resend code (" + ch.resendsLeft + " left)";
      }
    }

    function submit() {
      if (state === "verifying" || state === "verified" || state === "locked" || state === "expired") return;
      var value = code();
      var err = ExamApp.validate.otp(value, ch.length);
      if (err) {
        setStatus("invalid", err);
        var firstEmpty = inputs.filter(function (x) { return !x.value; })[0] || inputs[0];
        firstEmpty.focus();
        return;
      }
      setStatus("verifying", "Verifying code…");
      ui.setBusy(verifyBtn, true, "Verifying");
      opts.verify(ch.challengeId, value).then(function (result) {
        ui.setBusy(verifyBtn, false);
        setStatus("verified", "Code verified.");
        stopTimer();
        opts.onVerified(result);
      }).catch(function (e) {
        ui.setBusy(verifyBtn, false);
        handleError(e);
      });
    }

    function handleError(e) {
      var d = (e && e.details) || {};
      if (typeof d.attemptsLeft === "number") ch.attemptsLeft = d.attemptsLeft;
      switch (e && e.code) {
        case "OTP_INVALID":
          clearBoxes();
          setStatus("invalid", "Incorrect code. " + ch.attemptsLeft + (ch.attemptsLeft === 1 ? " attempt" : " attempts") + " left.");
          inputs[0].focus();
          break;
        case "OTP_EXPIRED":
          ch.expiresAt = Date.now();
          setStatus("expired", "This code has expired. Request a new one.");
          resendBtn.focus();
          break;
        case "OTP_LOCKED":
          ch.attemptsLeft = 0;
          stopTimer();
          setStatus("locked", "Too many incorrect attempts. For your security this code is locked.");
          if (opts.onLocked) opts.onLocked();
          if (!restartBtn.hidden) restartBtn.focus();
          break;
        case "RESEND_COOLDOWN":
          if (d.resendAvailableAt) ch.resendAvailableAt = d.resendAvailableAt;
          statusEl.textContent = "Please wait before requesting another code.";
          renderMeta();
          break;
        case "RESEND_LIMIT":
          ch.resendsLeft = 0;
          statusEl.textContent = e.message;
          renderMeta();
          break;
        default:
          setStatus("error", ui.errorMessage(e));
          // allow trying again after a transient error
          inputs.forEach(function (x) { x.disabled = false; });
          verifyBtn.disabled = false;
      }
    }

    function resend() {
      ui.setBusy(resendBtn, true, "Sending");
      opts.resend(ch.challengeId).then(function (next) {
        resendBtn.setAttribute("aria-busy", "false");
        resendBtn.disabled = false;
        ch = next;
        clearBoxes();
        setStatus("awaiting", "A new code was sent to " + ch.maskedDestination + ". Previous codes no longer work.");
        startTimer();
        inputs[0].focus();
      }).catch(function (e) {
        resendBtn.setAttribute("aria-busy", "false");
        handleError(e);
      });
    }

    function startTimer() {
      stopTimer();
      timer = setInterval(renderMeta, 1000);
    }

    function stopTimer() {
      if (timer) clearInterval(timer);
      timer = null;
    }

    /* ---- keyboard / input handling -------------------------------------- */

    boxesEl.addEventListener("input", function (e) {
      var el = e.target;
      var idx = +el.dataset.index;
      var v = el.value.replace(/\D/g, "");
      if (v.length > 1) {              // autofill or fast paste into one box
        el.value = "";
        fillFrom(idx, v);
      } else {
        el.value = v;
        el.classList.toggle("is-filled", !!v);
        if (v && idx < inputs.length - 1) inputs[idx + 1].focus();
      }
      if (state === "invalid" || state === "error") setStatus("awaiting", "");
      if (code().length === inputs.length) submit();
    });

    boxesEl.addEventListener("keydown", function (e) {
      var idx = +e.target.dataset.index;
      if (e.key === "Backspace" && !e.target.value && idx > 0) {
        inputs[idx - 1].focus();
        inputs[idx - 1].value = "";
        inputs[idx - 1].classList.remove("is-filled");
        e.preventDefault();
      } else if (e.key === "ArrowLeft" && idx > 0) {
        inputs[idx - 1].focus(); e.preventDefault();
      } else if (e.key === "ArrowRight" && idx < inputs.length - 1) {
        inputs[idx + 1].focus(); e.preventDefault();
      } else if (e.key === "Enter") {
        e.preventDefault(); submit();
      }
    });

    boxesEl.addEventListener("paste", function (e) {
      var text = (e.clipboardData || window.clipboardData).getData("text");
      if (!text) return;
      e.preventDefault();
      fillFrom(+e.target.dataset.index, text);
      if (code().length === inputs.length) submit();
    });

    boxesEl.addEventListener("focusin", function (e) {
      if (e.target.select) e.target.select();
    });

    verifyBtn.addEventListener("click", submit);
    resendBtn.addEventListener("click", resend);
    restartBtn.addEventListener("click", function () { if (opts.onRestart) opts.onRestart(); });

    container.innerHTML = "";
    container.appendChild(root);
    setStatus("awaiting", "Code sent to " + ch.maskedDestination + ".");
    startTimer();
    inputs[0].focus();

    return {
      destroy: function () { stopTimer(); root.remove(); },
    };
  }

  ExamApp.OtpVerifier = Object.freeze({ mount: mount });
})(window.ExamApp);
