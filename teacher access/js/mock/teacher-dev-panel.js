/* ==========================================================================
   ⚠ TEACHER MOCK DEV PANEL — development aid shown only in mock mode.
   Shows the simulated inbox (sign-in codes), the fictional test teachers,
   a backend-outage switch and a reset. Same look as the student dev panel
   (.devpanel in ../student access/css/flows.css).
   Remove this script tag from pages when a live backend is connected.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  if (ExamApp.config.mode !== "mock" || !ExamApp.mockTeacherTools) return;

  var tools = ExamApp.mockTeacherTools;
  var esc = ExamApp.teacherUI.esc;
  var KEY = "icct-exam.teacher-devpanel";
  var open = false;
  var seen = 0;
  try { open = sessionStorage.getItem(KEY) === "open"; } catch (e) { /* ignore */ }

  var toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "devpanel-toggle";
  toggle.setAttribute("aria-controls", "teacher-devpanel");

  var panel = document.createElement("aside");
  panel.className = "devpanel";
  panel.id = "teacher-devpanel";
  panel.setAttribute("aria-label", "Teacher mock development panel");

  function time(s) { try { return new Date(s).toLocaleTimeString(); } catch (e) { return s; } }

  function render() {
    var inbox = tools.inbox();
    var unseen = Math.max(0, inbox.length - seen);
    toggle.innerHTML = "Mock mode" + (unseen && !open ? ' <span class="devpanel-toggle__count">' + unseen + "</span>" : "");
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", "Teacher mock panel" + (unseen && !open ? ", " + unseen + " new mock e-mails" : ""));
    panel.hidden = !open;
    if (!open) return;
    seen = inbox.length;

    var html = "<h2>Teacher Portal · mock mode</h2>" +
      '<p class="text-muted">Frontend simulation. No e-mail, server or database is involved. Data is stored only in this browser, separately from the Student Portal mock.</p>';

    html += "<h3>Mock inbox (sign-in codes)</h3>";
    if (!inbox.length) html += '<p class="text-muted">No codes sent yet.</p>';
    else {
      html += "<table><thead><tr><th>Code</th><th>To</th><th>Sent</th></tr></thead><tbody>";
      inbox.slice(0, 6).forEach(function (m) {
        html += '<tr><td><code class="devpanel__code">' + esc(m.code) + "</code></td><td>" + esc(m.to) + "</td><td>" + esc(time(m.sentAt)) + "</td></tr>";
      });
      html += "</tbody></table>";
    }

    html += "<h3>Test teachers (fictional)</h3><table><thead><tr><th>Employee ID</th><th>Assigned subjects</th><th>Status</th></tr></thead><tbody>";
    tools.teachers().forEach(function (t) {
      html += "<tr><td><code>" + esc(t.employeeId) + "</code><br><span class=\"text-muted\">" + esc(t.fullName) + "</span></td><td>" +
        (t.subjects.length ? esc(t.subjects.join(", ")) : "—") + "</td><td>" + esc(t.status) + "</td></tr>";
    });
    html += "</tbody></table>";

    var pending = tools.pendingExams();
    html += "<h3>Department approvals (simulated)</h3>";
    if (!pending.length) html += '<p class="text-muted">No examination is waiting for approval.</p>';
    else {
      html += "<table><thead><tr><th>Examination</th><th>Decision</th></tr></thead><tbody>";
      pending.forEach(function (e) {
        html += "<tr><td>" + esc(e.title) + '<br><span class="text-muted">' + esc(e.classLabel) + " · " + esc(e.teacherId) + "</span></td><td>" +
          '<button type="button" class="devpanel__btn" data-approve="' + esc(e.id) + '">Approve</button> ' +
          '<button type="button" class="devpanel__btn devpanel__btn--danger" data-return="' + esc(e.id) + '">Return</button></td></tr>';
      });
      html += "</tbody></table>";
    }

    var open2 = tools.openAppeals();
    html += "<h3>Appeal decisions (simulated administrator)</h3>";
    if (!open2.length) html += '<p class="text-muted">No open appeals.</p>';
    else {
      html += "<table><thead><tr><th>Appeal</th><th>Decision</th></tr></thead><tbody>";
      open2.forEach(function (a) {
        html += "<tr><td><code>" + esc(a.reference) + "</code><br><span class=\"text-muted\">" + esc(a.teacherId) + " · " + esc(a.status) + "</span></td><td>" +
          ["under-review", "info-requested", "approved", "rejected", "resolved"].filter(function (s) { return s !== a.status; }).map(function (s) {
            return '<button type="button" class="devpanel__btn' + (s === "rejected" ? " devpanel__btn--danger" : "") + '" data-appeal="' + esc(a.reference) + '" data-status="' + s + '">' + esc(s) + "</button>";
          }).join(" ") + "</td></tr>";
      });
      html += "</tbody></table>";
    }

    html += "<h3>Failure simulation</h3>" +
      '<p><label><input type="checkbox" data-outage' + (tools.isOutage() ? " checked" : "") +
      "> Simulate backend outage (every teacher request fails with SERVICE_UNAVAILABLE in this tab)</label></p>" +
      '<p><label><input type="checkbox" data-failuploads' + (tools.isFailingUploads() ? " checked" : "") +
      "> Make uploads fail before the server confirms them (no record must remain)</label></p>" +
      '<p><button type="button" class="devpanel__btn" data-notice>Send an institutional notice to all teachers</button></p>' +
      '<p class="text-muted">Access tests: on the dashboard, add <code>?subject=sub-ee-301</code> (another teacher\'s subject) or <code>?subject=sub-draw-102</code> (unassigned) to the URL.</p>';

    html += '<div class="devpanel__actions" style="margin-top:14px">' +
      '<button type="button" class="devpanel__btn devpanel__btn--danger" data-reset>Reset teacher mock data</button></div>';
    panel.innerHTML = html;
  }

  toggle.addEventListener("click", function () {
    open = !open;
    try { sessionStorage.setItem(KEY, open ? "open" : "closed"); } catch (e) { /* ignore */ }
    render();
  });

  panel.addEventListener("click", function (e) {
    var btn = e.target.closest("button");
    if (!btn) return;
    var reloadSoon = function () { setTimeout(function () { window.location.reload(); }, 150); };
    if (btn.hasAttribute("data-approve")) { tools.decideExam(btn.getAttribute("data-approve"), true); reloadSoon(); return; }
    if (btn.hasAttribute("data-return")) {
      var note = window.prompt("Reason for returning the examination (shown to the teacher):", "Please check the answer key of item 3.");
      if (note != null) { tools.decideExam(btn.getAttribute("data-return"), false, note); reloadSoon(); }
      return;
    }
    if (btn.hasAttribute("data-appeal")) {
      var st = btn.getAttribute("data-status");
      var msg = st === "under-review" ? "" : window.prompt("Administrator response (shown to the teacher):", st === "info-requested" ? "Please send more details." : "");
      if (msg != null) { tools.setAppealStatus(btn.getAttribute("data-appeal"), st, msg || undefined); reloadSoon(); }
      return;
    }
    if (btn.hasAttribute("data-notice")) { tools.sendAdminNotice("Institutional notice (simulated)", "Final examination schedules will be released next week."); reloadSoon(); return; }
    if (!btn.hasAttribute("data-reset")) return;
    if (window.confirm("Reset all Teacher Portal mock data in this browser? You will be signed out.")) {
      tools.reset();
      ExamApp.teacherAuth.clear();
      window.location.replace(ExamApp.teacherConfig.routes.signIn);
    }
  });

  panel.addEventListener("change", function (e) {
    if (e.target.hasAttribute("data-outage")) tools.setOutage(e.target.checked);
    if (e.target.hasAttribute("data-failuploads")) tools.setFailUploads(e.target.checked);
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && open) { open = false; render(); toggle.focus(); }
  });

  var timer = null;
  function schedule() { if (!timer) timer = setTimeout(function () { timer = null; render(); }, 400); }
  window.addEventListener("mock:changed", schedule);
  window.addEventListener("storage", schedule);

  seen = tools.inbox().length;
  document.body.appendChild(panel);
  document.body.appendChild(toggle);
  render();
})(window.ExamApp);
