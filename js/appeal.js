/* ==========================================================================
   Email change appeal controller — submit + status tracking.
   Approval is an ADMINISTRATOR action (simulated in the mock dev panel);
   the student-facing UI can never change the registered Gmail.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.api;
  var ui = ExamApp.ui;
  var V = ExamApp.validate;
  var cfg = ExamApp.config;
  var alertEl = document.getElementById("ap-alert");

  ui.initReturnLink();

  var REASONS = {};
  cfg.appealReasons.forEach(function (r) { REASONS[r.value] = r.label; });

  /* ---- tabs (WAI-ARIA tabs pattern) ------------------------------------- */

  var tabs = [document.getElementById("tab-submit"), document.getElementById("tab-track")];

  function selectTab(tab, focus) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    ui.hideAlert(alertEl);
    if (focus) tab.focus();
    try { history.replaceState(null, "", tab.id === "tab-track" ? "#track" : "#"); } catch (e) { /* file:// */ }
  }

  tabs.forEach(function (t, i) {
    t.addEventListener("click", function () { selectTab(t); });
    t.addEventListener("keydown", function (e) {
      var next = null;
      if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
      if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
      if (e.key === "Home") next = tabs[0];
      if (e.key === "End") next = tabs[tabs.length - 1];
      if (next) { e.preventDefault(); selectTab(next, true); }
    });
  });

  /* ---- submit ----------------------------------------------------------- */

  var form = document.getElementById("appeal-form");
  var f = {
    id: document.getElementById("ap-student-id"),
    current: document.getElementById("ap-current"),
    requested: document.getElementById("ap-requested"),
    reason: document.getElementById("ap-reason"),
    explanation: document.getElementById("ap-explanation"),
    ack: document.getElementById("ap-ack"),
  };
  var counter = document.getElementById("ap-explanation-count");
  var submitBtn = document.getElementById("ap-submit");
  var attempted = false;

  cfg.appealReasons.forEach(function (r) {
    var o = document.createElement("option");
    o.value = r.value;
    o.textContent = r.label;
    f.reason.appendChild(o);
  });

  var fields = [
    { input: f.id, check: V.studentId },
    { input: f.current, check: function (v) { return V.gclassEmail(v, "Current registered Gmail"); } },
    { input: f.requested, check: function (v) {
        var err = V.gclassEmail(v, "Requested new Gmail");
        if (!err && V.normalizeEmail(v) === V.normalizeEmail(f.current.value)) err = "The requested Gmail must be different from the current one.";
        return err;
      } },
    { input: f.reason, check: function (v) { return v ? "" : "Select a reason."; } },
    { input: f.explanation, check: V.explanation },
  ];
  ui.liveValidate(fields, function () { return attempted; });

  function updateCounter() {
    var n = f.explanation.value.trim().length;
    var min = cfg.validation.appealExplanationMin;
    counter.textContent = n + " / " + cfg.validation.appealExplanationMax + (n < min ? " · at least " + min : "");
  }
  f.explanation.addEventListener("input", updateCounter);
  updateCounter();

  f.ack.addEventListener("change", function () { if (f.ack.checked) ui.setFieldError(f.ack, ""); });

  function showView(name) {
    document.querySelectorAll("[data-ap-view]").forEach(function (el) {
      el.hidden = el.getAttribute("data-ap-view") !== name;
    });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    attempted = true;
    ui.hideAlert(alertEl);
    var errors = ui.validateFields(fields);
    if (!f.ack.checked) {
      ui.setFieldError(f.ack, "Please confirm you understand the review process.");
      errors.push({ input: f.ack, message: "Please confirm you understand the review process." });
    }
    if (errors.length) {
      ui.showAlert(alertEl, { title: "Please fix the following", items: errors });
      return;
    }

    ui.setBusy(submitBtn, true, "Submitting");
    api.submitAppeal({
      studentId: f.id.value,
      currentEmail: f.current.value,
      requestedEmail: f.requested.value,
      reason: f.reason.value,
      explanation: f.explanation.value,
    }).then(function (appeal) {
      ui.setBusy(submitBtn, false);
      document.getElementById("ap-done-ref").textContent = appeal.reference;
      document.getElementById("ap-done-email").textContent = appeal.maskedRequestedEmail;
      document.getElementById("ap-track-this").dataset.ref = appeal.reference;
      document.getElementById("ap-track-this").dataset.id = appeal.studentId;
      showView("submitted");
      document.getElementById("ap-done-title").focus();
    }).catch(function (err) {
      ui.setBusy(submitBtn, false);
      var field = err && err.details && err.details.field;
      var input = { studentId: f.id, currentEmail: f.current, requestedEmail: f.requested }[field];
      if (input) {
        ui.setFieldError(input, err.message);
        input.focus();
      } else if (err && err.code === "APPEAL_OPEN") {
        ui.showAlert(alertEl, {
          tone: "warning", title: "Appeal already open", message: err.message,
          html: '<p><button type="button" class="link-btn" data-open-ref="' + err.details.reference + '">Track ' + err.details.reference + "</button></p>",
        });
      } else {
        ui.showAlert(alertEl, { title: "Unable to submit", message: ui.errorMessage(err) });
      }
    });
  });

  alertEl.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-open-ref]");
    if (btn) openTracking(f.id.value, btn.getAttribute("data-open-ref"));
  });

  document.getElementById("ap-new").addEventListener("click", function () {
    form.reset();
    attempted = false;
    updateCounter();
    showView("form");
    f.id.focus();
  });

  document.getElementById("ap-track-this").addEventListener("click", function (e) {
    openTracking(e.currentTarget.dataset.id, e.currentTarget.dataset.ref);
  });

  /* ---- track ------------------------------------------------------------ */

  var trForm = document.getElementById("track-form");
  var trId = document.getElementById("tr-student-id");
  var trRef = document.getElementById("tr-ref");
  var trBtn = document.getElementById("tr-submit");
  var trResult = document.getElementById("tr-result");
  var trAttempted = false;
  var trFields = [
    { input: trId, check: V.studentId },
    { input: trRef, check: function (v) {
        if (!v.trim()) return "Reference number is required.";
        return /^APL-[A-Z0-9]{6}$/i.test(v.trim()) ? "" : "Use the format APL-XXXXXX.";
      } },
  ];
  ui.liveValidate(trFields, function () { return trAttempted; });

  var STATUS_META = {
    "pending":      { label: "Pending",      tone: "info" },
    "under-review": { label: "Under review", tone: "warning" },
    "approved":     { label: "Approved",     tone: "success" },
    "rejected":     { label: "Rejected",     tone: "error" },
  };

  function openTracking(id, ref) {
    selectTab(tabs[1]);
    trId.value = id || "";
    trRef.value = ref || "";
    lookup(true);
  }

  function renderAppeal(a) {
    document.getElementById("tr-ref-out").textContent = a.reference;
    var meta = STATUS_META[a.status];
    var badge = document.getElementById("tr-badge");
    badge.className = "badge badge--" + meta.tone;
    badge.textContent = meta.label;
    document.getElementById("tr-submitted").textContent = ui.formatDate(a.submittedAt);
    document.getElementById("tr-current").textContent = a.maskedCurrentEmail;
    document.getElementById("tr-requested").textContent = a.maskedRequestedEmail;
    document.getElementById("tr-reason").textContent = REASONS[a.reason] || a.reason;

    // Timeline: Pending → Under review → Decision
    var reached = {};
    a.history.forEach(function (h) { reached[h.status] = h; });
    var decision = reached.approved ? "approved" : reached.rejected ? "rejected" : null;
    var stages = [
      { key: "pending", title: "Pending" },
      { key: "under-review", title: "Under review" },
      { key: decision || "decision", title: decision ? STATUS_META[decision].label : "Decision" },
    ];

    var ol = document.getElementById("tr-timeline");
    ol.innerHTML = "";
    stages.forEach(function (s) {
      var h = reached[s.key];
      var li = document.createElement("li");
      li.className = "timeline__item";
      if (s.key === "approved") li.classList.add("is-approved");
      else if (s.key === "rejected") li.classList.add("is-rejected");
      else if (h && s.key === a.status) li.classList.add("is-current");
      else if (h) li.classList.add("is-done");
      if (s.key === a.status) li.setAttribute("aria-current", "step");

      var t = document.createElement("p");
      t.className = "timeline__title";
      t.textContent = s.title;
      li.appendChild(t);
      var m = document.createElement("p");
      m.className = "timeline__meta";
      m.textContent = h ? ui.formatDate(h.at) : "Not yet";
      li.appendChild(m);
      if (h && h.note) {
        var n = document.createElement("p");
        n.className = "timeline__note";
        n.textContent = h.note;
        li.appendChild(n);
      }
      ol.appendChild(li);
    });

    var outcome = {
      "pending": "Your appeal is waiting to be assigned to an administrator.",
      "under-review": "An administrator is reviewing your appeal. You may be contacted to confirm your identity.",
      "approved": "Approved. Your registered Gmail has been updated by an administrator. Sign in with your Student ID.",
      "rejected": "Your appeal was not approved. Contact the registrar if you need further help.",
    };
    document.getElementById("tr-outcome").textContent = outcome[a.status];
    trResult.hidden = false;
  }

  function lookup(focusResult) {
    trAttempted = true;
    ui.hideAlert(alertEl);
    if (ui.validateFields(trFields).length) {
      trResult.hidden = true;
      return;
    }
    ui.setBusy(trBtn, true, "Checking");
    api.getAppeal(trId.value, trRef.value).then(function (a) {
      ui.setBusy(trBtn, false);
      renderAppeal(a);
      if (focusResult !== false) document.getElementById("tr-title").focus();
    }).catch(function (err) {
      ui.setBusy(trBtn, false);
      trResult.hidden = true;
      ui.showAlert(alertEl, { title: "Not found", message: ui.errorMessage(err) });
    });
  }

  trForm.addEventListener("submit", function (e) { e.preventDefault(); lookup(true); });
  document.getElementById("tr-refresh").addEventListener("click", function () { lookup(false); });

  if (location.hash === "#track") selectTab(tabs[1]);
})(window.ExamApp);
