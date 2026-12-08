/* ==========================================================================
   UI helpers — reusable DOM behaviour for components in components.css.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  /* ---- Password visibility toggle ---------------------------------------
     Markup: <button class="icon-btn" data-password-toggle="<inputId>"
                     aria-controls="<inputId>" aria-pressed="false">
               <svg data-icon="show">…</svg><svg data-icon="hide" hidden>…</svg>
               <span class="visually-hidden">Show password</span>
             </button>                                                     */
  function initPasswordToggles(root) {
    (root || document).querySelectorAll("[data-password-toggle]").forEach(function (btn) {
      var input = document.getElementById(btn.getAttribute("data-password-toggle"));
      if (!input) return;

      var label = btn.querySelector(".visually-hidden");
      var iconShow = btn.querySelector('[data-icon="show"]');
      var iconHide = btn.querySelector('[data-icon="hide"]');

      function render(visible) {
        input.type = visible ? "text" : "password";
        btn.setAttribute("aria-pressed", String(visible));
        if (label) label.textContent = visible ? "Hide password" : "Show password";
        btn.title = visible ? "Hide password" : "Show password";
        if (iconShow) iconShow.hidden = visible;
        if (iconHide) iconHide.hidden = !visible;
      }

      btn.addEventListener("click", function () {
        var visible = input.type === "password";
        // Keep the caret where it was when the type flips.
        var start = input.selectionStart;
        var end = input.selectionEnd;
        render(visible);
        input.focus();
        try { input.setSelectionRange(start, end); } catch (e) { /* unsupported */ }
      });

      // Never submit a form with the password visible in the field.
      if (input.form) {
        input.form.addEventListener("submit", function () { render(false); });
      }

      render(false);
    });
  }

  /* ---- Field error state ------------------------------------------------
     Expects: <input id="x" aria-describedby="x-hint x-error">
              <p class="field__error" id="x-error" hidden></p>            */
  function setFieldError(input, message) {
    var errorEl = document.getElementById(input.id + "-error");
    if (message) {
      input.setAttribute("aria-invalid", "true");
      if (errorEl) {
        errorEl.textContent = message;
        errorEl.hidden = false;
      }
    } else {
      input.removeAttribute("aria-invalid");
      if (errorEl) {
        errorEl.textContent = "";
        errorEl.hidden = true;
      }
    }
  }

  /* ---- Button busy state ------------------------------------------------ */
  function setBusy(button, busy, busyLabel) {
    var isBusy = button.getAttribute("aria-busy") === "true";
    if (busy && !isBusy) button.dataset.label = button.textContent.trim();
    button.disabled = busy;
    button.setAttribute("aria-busy", String(busy));
    if (busy) {
      button.innerHTML = '<span class="btn__spinner" aria-hidden="true"></span>';
      button.appendChild(document.createTextNode(busyLabel || "Please wait"));
    } else if (isBusy) {
      button.textContent = button.dataset.label;
    }
  }

  /* ---- Alert ------------------------------------------------------------
     tone: "error" | "warning" | "info" | "success"
     items: optional [{ message, input? }] — inputs become focus links.   */
  function showAlert(el, opts) {
    el.className = "alert cut-frame alert--" + (opts.tone || "error");
    el.innerHTML = "";
    if (opts.title) {
      var t = document.createElement("strong");
      t.className = "alert__title";
      t.textContent = opts.title;
      el.appendChild(t);
    }
    if (opts.message) {
      var p = document.createElement("p");
      p.textContent = opts.message;
      el.appendChild(p);
    }
    if (opts.items && opts.items.length) {
      var ul = document.createElement("ul");
      opts.items.forEach(function (item) {
        var li = document.createElement("li");
        if (item.input) {
          var a = document.createElement("a");
          a.href = "#" + item.input.id;
          a.textContent = item.message;
          a.addEventListener("click", function (e) { e.preventDefault(); item.input.focus(); });
          li.appendChild(a);
        } else {
          li.textContent = item.message;
        }
        ul.appendChild(li);
      });
      el.appendChild(ul);
    }
    if (opts.html) el.insertAdjacentHTML("beforeend", opts.html);
    el.hidden = false;
    if (opts.focus !== false) el.focus();
  }

  function hideAlert(el) {
    el.hidden = true;
    el.innerHTML = "";
  }

  /* ---- Form validation helper -------------------------------------------
     fields: [{ input, check: (value) => message }]
     Returns [{ input, message }] for the invalid ones.                    */
  function validateFields(fields) {
    var errors = [];
    fields.forEach(function (f) {
      var message = f.check(f.input.value);
      setFieldError(f.input, message);
      if (message) errors.push({ input: f.input, message: message });
    });
    return errors;
  }

  /* Re-validate a field as the user types once a submit has been attempted. */
  function liveValidate(fields, isAttempted) {
    fields.forEach(function (f) {
      var run = function () {
        if (isAttempted()) setFieldError(f.input, f.check(f.input.value));
        else if (f.input.getAttribute("aria-invalid")) setFieldError(f.input, "");
      };
      f.input.addEventListener("input", run);
      f.input.addEventListener("change", run);
    });
  }

  /* Human-readable message for any thrown value. */
  function errorMessage(err) {
    if (err && err.code === "NETWORK") return "Network problem. Check your connection and try again.";
    return (err && err.message) || "Something went wrong. Please try again.";
  }

  function formatDuration(ms) {
    var total = Math.max(0, Math.ceil(ms / 1000));
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function formatDate(isoString) {
    try {
      return new Date(isoString).toLocaleString(undefined, {
        year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
      });
    } catch (e) {
      return isoString;
    }
  }

  /* Show one [data-step] panel inside root and move focus to its heading. */
  function showStep(root, name, focus) {
    root.querySelectorAll("[data-step]").forEach(function (el) {
      el.hidden = el.getAttribute("data-step") !== name;
    });
    var active = root.querySelector('[data-step="' + name + '"]');
    if (active && focus !== false) {
      var h = active.querySelector("[data-step-focus]") || active.querySelector("h2, h3");
      if (h) {
        if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
        h.focus();
      }
    }
    return active;
  }

  /* Update an <ol class="stepper"> to mark progress. */
  function setStepper(list, index) {
    list.querySelectorAll(".stepper__item").forEach(function (li, i) {
      li.classList.toggle("is-done", i < index);
      li.classList.toggle("is-current", i === index);
      if (i === index) li.setAttribute("aria-current", "step");
      else li.removeAttribute("aria-current");
    });
  }

  /* ---- State card -------------------------------------------------------
     tone: "info" | "busy" | "warning" | "error" | "success" | "unavailable" */
  var STATE_ICONS = {
    info:        '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
    unavailable: '<circle cx="12" cy="12" r="9"/><path d="M6 18 18 6"/>',
    busy:        '<path d="M12 3a9 9 0 1 0 9 9"/>',
    warning:     '<path d="M12 3 22 20H2Z"/><path d="M12 10v4M12 17v.5"/>',
    error:       '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
    success:     '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  };

  function stateCard(opts) {
    var tone = opts.tone || "info";
    var cls = { busy: "busy", warning: "warning", error: "error", success: "success" }[tone];
    var el = document.createElement("div");
    el.className = "state-card cut-frame fade-in" + (cls ? " state-card--" + cls : "");
    el.innerHTML =
      '<svg class="state-card__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (STATE_ICONS[tone] || STATE_ICONS.info) + "</svg><div><p class=\"state-card__title\"></p><p class=\"state-card__text\"></p></div>";
    el.querySelector(".state-card__title").textContent = opts.title || "";
    el.querySelector(".state-card__text").textContent = opts.text || "";
    return el;
  }

  function renderState(container, opts) {
    container.innerHTML = "";
    if (opts) container.appendChild(stateCard(opts));
  }

  function cloneTemplate(id) {
    return document.getElementById(id).content.firstElementChild.cloneNode(true);
  }

  /* Public pages (recovery, appeal, biometric recovery) can be opened while
     signed in. Turns their <a data-return-link> "Back to sign in" into
     "← Return to Dashboard" when a session exists (needs js/auth.js). */
  function initReturnLink() {
    var link = document.querySelector("[data-return-link]");
    var session = ExamApp.auth && ExamApp.auth.getSession();
    if (!link || !session) return;
    link.href = ExamApp.config.routes.dashboard;
    link.textContent = "← Return to Dashboard";
  }

  ExamApp.ui = Object.freeze({
    initReturnLink: initReturnLink,
    initPasswordToggles: initPasswordToggles,
    setFieldError: setFieldError,
    setBusy: setBusy,
    showAlert: showAlert,
    hideAlert: hideAlert,
    validateFields: validateFields,
    liveValidate: liveValidate,
    errorMessage: errorMessage,
    formatDuration: formatDuration,
    formatDate: formatDate,
    showStep: showStep,
    setStepper: setStepper,
    cloneTemplate: cloneTemplate,
    stateCard: stateCard,
    renderState: renderState,
  });
})(window.ExamApp);
