/* ==========================================================================
   Unified authentication gateway (index.html) — one entry point for every
   user. Option A of the access-control plan: it ROUTES, it never grants.

     Student ID       → Student sign-in        (ID + code to registered Gmail)
     Employee ID      → Teacher sign-in        (4-20 letters, digits or hyphens)
     Gmail address    → Central Management     (Super Admins only; confirmed first)

   The identifier's format is only a routing hint. Choosing a portal gives
   no access: the portal's own sign-in authenticates against its server,
   and the role always comes from that server. A wrong guess just fails
   sign-in there. See docs/security/access-control.md §6.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui, V = ExamApp.validate, portals = ExamApp.portals, handoff = ExamApp.gatewayHandoff;
  var tcfg = ExamApp.teacherConfig;

  var root = document.getElementById("gateway-root");
  var form = document.getElementById("gateway-form");
  var input = document.getElementById("account-id");
  var alertEl = document.getElementById("gateway-alert");
  var attempted = false;
  var pendingEmail = "";
  var pendingId = "";

  /* ---- classification (routing hint only) -------------------------------- */

  function classify(raw) {
    var v = String(raw || "").trim();
    if (!v) return { error: "Enter your Student ID, Employee ID or Gmail." };
    if (v.indexOf("@") !== -1) {
      return V.requiredEmail(v) ? { error: "Enter a valid e-mail address." } : { portal: "admin", id: V.normalizeEmail(v) };
    }
    var id = v.replace(/\s/g, "").toUpperCase();
    var teacherId = tcfg.employeeIdPattern.test(id);
    var studentError = V.studentId(v);
    var studentId = !studentError;
    if (teacherId && studentId && !/^T-\d{4}-\d{4}$/.test(id)) return { portal: "choice", id: id };
    if (teacherId) return { portal: "teacher", id: id };
    if (!studentId) return { error: studentError || "IDs contain only letters, numbers and hyphens, with no spaces." };
    return { portal: "student", id: V.normalizeStudentId(v) };
  }

  var fields = [{ input: input, check: function (v) { return classify(v).error || ""; } }];
  ui.liveValidate(fields, function () { return attempted; });

  /* ---- routing ----------------------------------------------------------- */

  function go(portalKey, identifier) {
    var env = portals.get(portalKey);
    handoff.give(portalKey, identifier);
    document.getElementById("routing-target").textContent = env.label;
    ui.showStep(root, "routing");
    window.location.assign(portals.url(env, env.signIn));
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    attempted = true;
    ui.hideAlert(alertEl);
    var errors = ui.validateFields(fields);
    if (errors.length) { ui.showAlert(alertEl, { title: "Check the form", items: errors }); return; }

    var result = classify(input.value);
    if (result.portal === "admin") {
      // Students and teachers also have Gmails: confirm before leaving.
      pendingEmail = result.id;
      document.getElementById("confirm-email").textContent = pendingEmail;
      ui.showStep(root, "email-confirm");
      return;
    }
    if (result.portal === "choice") {
      pendingId = result.id;
      document.getElementById("confirm-id").textContent = pendingId;
      ui.showStep(root, "portal-choice");
      return;
    }
    go(result.portal, result.id);
  });

  document.getElementById("confirm-admin").addEventListener("click", function () { go("admin", pendingEmail); });
  document.getElementById("choose-teacher").addEventListener("click", function () { go("teacher", pendingId); });
  document.getElementById("choose-student").addEventListener("click", function () { go("student", pendingId); });
  document.getElementById("back-to-id").addEventListener("click", function () {
    pendingId = "";
    attempted = false;
    ui.setFieldError(input, "");
    ui.showStep(root, "id", false);
    input.focus();
  });
  document.getElementById("use-id").addEventListener("click", function () {
    pendingEmail = "";
    pendingId = "";
    input.value = "";
    attempted = false;
    ui.setFieldError(input, "");
    ui.showStep(root, "id", false);
    input.focus();
  });

  /* ---- already signed in on this tab (display only) ---------------------- */

  function renderSessions() {
    var list = portals.signedIn();
    var region = document.getElementById("gateway-sessions");
    if (!list.length) { region.hidden = true; return; }

    var ul = region.querySelector("ul");
    ul.innerHTML = "";
    list.forEach(function (x) {
      var a = document.createElement("a");
      a.className = "btn btn--ghost btn--block";
      a.href = portals.url(x.env, x.env.dashboard);
      a.textContent = "Continue to " + x.env.label + " as " + x.who;
      var li = document.createElement("li");
      li.appendChild(a);
      ul.appendChild(li);
    });
    region.hidden = false;
  }

  /* Back/forward cache: a restored page must not stay on "Opening…". */
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) { ui.showStep(root, "id", false); renderSessions(); }
  });

  renderSessions();

  // Sent here by the route guard. Only this fixed code is recognised; nothing
  // from the URL is displayed.
  if (new URLSearchParams(window.location.search).get("reason") === "unauthenticated") {
    ui.showAlert(alertEl, { tone: "info", title: "Sign-in required",
      message: "Your session is not authenticated. Please log in to continue.", focus: false });
  }
})(window.ExamApp);
