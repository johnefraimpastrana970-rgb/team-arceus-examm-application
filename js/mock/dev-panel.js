/* ==========================================================================
   ⚠ MOCK DEV PANEL — development aid shown only when config.mode === "mock".
   Shows the simulated e-mail inbox (OTP codes), fictional test students,
   and lets a developer act as an ADMINISTRATOR on e-mail change appeals.
   Remove this script tag from pages when a live backend is connected.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  if (ExamApp.config.mode !== "mock" || !ExamApp.mockTools) return;

  var tools = ExamApp.mockTools;
  var open = false;
  var seenCount = 0;

  try { open = sessionStorage.getItem("icct-exam.devpanel") === "open"; } catch (e) { /* ignore */ }

  var toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "devpanel-toggle";
  toggle.setAttribute("aria-controls", "devpanel");

  var panel = document.createElement("aside");
  panel.className = "devpanel";
  panel.id = "devpanel";
  panel.setAttribute("aria-label", "Mock development panel");

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function time(isoStr) {
    try { return new Date(isoStr).toLocaleTimeString(); } catch (e) { return isoStr; }
  }

  function render() {
    var inbox = tools.inbox();
    var unseen = Math.max(0, inbox.length - seenCount);
    toggle.innerHTML = "Mock mode" + (unseen && !open ? ' <span class="devpanel-toggle__count">' + unseen + "</span>" : "");
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", "Mock mode panel" + (unseen && !open ? ", " + unseen + " new mock e-mails" : ""));
    panel.hidden = !open;
    if (!open) return;
    seenCount = inbox.length;

    var html = "<h2>Mock mode</h2>" +
      '<p class="text-muted">Frontend simulation. No e-mail, SMS, biometric check or database is involved. Data is stored only in this browser.</p>';

    html += "<h3>Mock inbox (OTP codes)</h3>";
    if (!inbox.length) {
      html += '<p class="text-muted">No codes sent yet.</p>';
    } else {
      html += "<table><thead><tr><th>Code</th><th>To / purpose</th><th>Sent</th></tr></thead><tbody>";
      inbox.slice(0, 6).forEach(function (m) {
        html += '<tr><td><code class="devpanel__code">' + esc(m.code) + "</code></td><td>" + esc(m.to) +
          "<br><span class=\"text-muted\">" + esc(m.purpose) + "</span></td><td>" + esc(time(m.sentAt)) + "</td></tr>";
      });
      html += "</tbody></table>";
    }

    html += "<h3>Test students (fictional masterlist)</h3><table><thead><tr><th>Student ID</th><th>GClass Gmail</th><th>State</th></tr></thead><tbody>";
    tools.students().forEach(function (s) {
      var state = s.status !== "enrolled" ? "Inactive" : s.registered ? "Registered" : "Not registered";
      html += "<tr><td><code>" + esc(s.studentId) + "</code></td><td>" + esc(s.gclassEmail) + "</td><td>" + state + "</td></tr>";
    });
    html += "</tbody></table>";

    html += "<h3>Appeals — simulated administrator</h3>";
    var appeals = tools.appeals();
    if (!appeals.length) html += '<p class="text-muted">No appeals.</p>';
    appeals.forEach(function (a) {
      html += '<div style="margin-bottom:10px"><code>' + esc(a.reference) + "</code> · " + esc(a.studentId) +
        ' · <strong>' + esc(a.status) + "</strong><br><span class=\"text-muted\">" + esc(a.currentEmail) + " → " + esc(a.requestedEmail) + "</span>";
      var next = tools.nextStatuses(a.status);
      if (next.length) {
        html += '<div class="devpanel__actions">';
        next.forEach(function (s) {
          html += '<button type="button" class="devpanel__btn" data-appeal="' + esc(a.reference) + '" data-status="' + s + '">Mark ' + s + "</button>";
        });
        html += "</div>";
      }
      html += "</div>";
    });

    var vt = ExamApp.mockVaultTools;
    if (vt) {
      html += "<h3>Biometric Vault — simulated administrator</h3>" +
        '<p class="text-muted">Read-only counts and event metadata. Admins never see keys, templates or images and cannot sign in as a student.</p>';
      var sum = vt.summary();
      if (!sum.length) {
        html += '<p class="text-muted">No vault activity.</p>';
      } else {
        html += "<table><thead><tr><th>Student</th><th>Active / revoked</th><th>Suspicious</th></tr></thead><tbody>";
        sum.forEach(function (s) {
          html += "<tr><td><code>" + esc(s.studentId) + "</code></td><td>" + s.active + " / " + s.revoked + "</td><td>" + s.suspicious + "</td></tr>";
        });
        html += "</tbody></table>";
      }
      var recs = vt.recoveryRequests();
      recs.forEach(function (r) {
        html += '<div style="margin:10px 0"><code>' + esc(r.reference) + "</code> · " + esc(r.studentId) +
          " · <strong>" + esc(r.status) + "</strong><br><span class=\"text-muted\">" + esc(r.scenario) + "</span>";
        var nx = vt.nextStatuses(r.status);
        if (nx.length) {
          html += '<div class="devpanel__actions">';
          nx.forEach(function (s) {
            html += '<button type="button" class="devpanel__btn" data-recovery="' + esc(r.reference) + '" data-status="' + s + '">Mark ' + s + "</button>";
          });
          html += "</div>";
        }
        html += "</div>";
      });
    }

    var ct = ExamApp.mockClassroomTools;
    if (ct) {
      html += "<h3>Classroom — demo class codes</h3>" +
        '<p class="text-muted">Every student starts enrolled in the demo class. To test Join class, leave it (class page → About → Leave class) and join again with this code.</p>' +
        "<table><thead><tr><th>Code</th><th>Class</th></tr></thead><tbody>";
      ct.demoCodes().forEach(function (c) {
        html += '<tr><td><code class="devpanel__code">' + esc(c.code) + "</code></td><td>" + esc(c.title) + "</td></tr>";
      });
      html += "</tbody></table>";

      var pend = ct.pendingRelease();
      html += "<h3>Examinations — simulated instructor</h3>" +
        '<p class="text-muted">Submitted attempts are graded only when an instructor releases results. Students never see answer keys.</p>' +
        "<p>" + pend.length + " submission" + (pend.length === 1 ? "" : "s") + " awaiting release" +
        (pend.length ? ": " + pend.map(function (p) { return esc(p.title) + " (" + esc(p.studentId) + ")"; }).join(", ") : "") + ".</p>" +
        '<div class="devpanel__actions"><button type="button" class="devpanel__btn" data-release' + (pend.length ? "" : " disabled") + ">Grade &amp; release results</button></div>" +
        '<p style="margin-top:8px"><label><input type="checkbox" data-offline' + (ct.isOffline() ? " checked" : "") +
        "> Simulate connection loss (exam autosave and submit fail on this page)</label></p>";
    }

    // Exam reliability tools: exam-taking page only.
    if (ct && ExamApp.examTools) {
      html += '<p><label><input type="checkbox" data-drop' + (ct.isDropResponses() ? " checked" : "") +
        "> Simulate lost replies (server applies the request, reply never arrives → client timeout)</label></p>";

      html += "<h3>Operations — simulated examination office</h3>" +
        '<p><label><input type="checkbox" data-pause' + (ct.isAdmissionsPaused() ? " checked" : "") +
        "> Pause new exam starts (running attempts continue)</label></p>" +
        '<div class="devpanel__form"><select data-ext-exam aria-label="Examination">' +
        ct.examList().map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(e.title) + "</option>"; }).join("") +
        '</select><input data-ext-min type="number" min="1" max="240" value="10" aria-label="Minutes" style="width:70px">' +
        '<input data-ext-reason type="text" placeholder="Reason (required)" aria-label="Reason">' +
        '<button type="button" class="devpanel__btn" data-extend>Extend time</button></div><p class="text-muted" data-ext-status></p>';
      var log = ct.incidentLog().slice(0, 6);
      html += "<h3>Incident log</h3>" + (log.length ? "<ul class=\"devpanel__log\">" + log.map(function (l) {
        return "<li><code>" + esc(time(l.at)) + "</code> " + esc(l.action) + " " + esc(JSON.stringify(l.details)) + "</li>";
      }).join("") + "</ul>" : '<p class="text-muted">No incidents recorded.</p>');
    }

    if (ExamApp.telemetry) {
      var sum = ExamApp.telemetry.summary();
      html += "<h3>Telemetry (this page, no personal data)</h3>";
      if (!sum.methods.length) html += '<p class="text-muted">No requests yet.</p>';
      else {
        html += "<table><thead><tr><th>Request</th><th>OK / err</th><th>p50 / p95 ms</th></tr></thead><tbody>";
        sum.methods.forEach(function (m) {
          html += "<tr><td>" + esc(m.method) + "</td><td>" + m.ok + " / " + m.err + "</td><td>" + (m.p50 == null ? "–" : m.p50) + " / " + (m.p95 == null ? "–" : m.p95) + "</td></tr>";
        });
        html += "</tbody></table>";
      }
      var cn = Object.keys(sum.counters).map(function (k) { return esc(k) + ": " + sum.counters[k]; }).join(" · ");
      if (cn) html += '<p class="text-muted">' + cn + "</p>";
    }

    if (ExamApp.securityLog) {
      var events = ExamApp.securityLog.list().slice(-8).reverse();
      html += "<h3>Security events (this tab, no personal data)</h3>" +
        '<p class="text-muted">Client buffer for review only; the user can edit it, so nothing relies on it. The real log is server-side.</p>';
      if (!events.length) html += '<p class="text-muted">No events recorded.</p>';
      else {
        html += "<table><thead><tr><th>Time</th><th>Event</th><th>Reason / code</th><th>Page</th></tr></thead><tbody>";
        events.forEach(function (ev) {
          html += "<tr><td>" + esc(time(ev.at)) + "</td><td>" + esc(ev.event) + (ev.env ? '<br><span class="text-muted">' + esc(ev.env) + "</span>" : "") +
            "</td><td>" + esc(ev.reason || "–") + (ev.code ? "<br><code>" + esc(ev.code) + "</code>" : "") + "</td><td>" + esc(ev.path || "–") + "</td></tr>";
        });
        html += "</tbody></table>";
        html += '<div class="devpanel__actions"><button type="button" class="devpanel__btn" data-clear-security>Clear security events</button></div>';
      }
    }

    html += '<div class="devpanel__actions" style="margin-top:14px">' +
      '<button type="button" class="devpanel__btn devpanel__btn--danger" data-reset>Reset mock data</button></div>';

    panel.innerHTML = html;
  }

  toggle.addEventListener("click", function () {
    open = !open;
    try { sessionStorage.setItem("icct-exam.devpanel", open ? "open" : "closed"); } catch (e) { /* ignore */ }
    render();
  });

  panel.addEventListener("click", function (e) {
    var btn = e.target.closest("button");
    if (!btn) return;
    if (btn.hasAttribute("data-reset")) {
      if (window.confirm("Reset all mock registrations, codes, appeals, vault and classroom data in this browser?")) {
        tools.reset();
        if (ExamApp.mockVaultTools) ExamApp.mockVaultTools.reset();
        if (ExamApp.mockClassroomTools) ExamApp.mockClassroomTools.reset();
        else { try { localStorage.removeItem("icct-exam.classroom.mock.v2"); localStorage.removeItem("icct-exam.classroom.mock.v1"); } catch (e2) { /* ignore */ } }
        seenCount = 0;
      }
    } else if (btn.hasAttribute("data-clear-security")) {
      ExamApp.securityLog.clear();
    } else if (btn.hasAttribute("data-extend")) {
      var st = panel.querySelector("[data-ext-status]");
      try {
        var n2 = ExamApp.mockClassroomTools.extendTime(panel.querySelector("[data-ext-exam]").value,
          panel.querySelector("[data-ext-min]").value, panel.querySelector("[data-ext-reason]").value);
        st.textContent = "Extended for " + n2 + " student record(s). Recorded in the incident log.";
      } catch (err) { st.textContent = err.message; }
      return;
    } else if (btn.hasAttribute("data-release")) {
      var n = ExamApp.mockClassroomTools.releaseResults();
      btn.textContent = n ? "Released " + n + " result" + (n === 1 ? "" : "s") + " — reload the page" : "Nothing to release";
      if (ExamApp.shell && ExamApp.shell.refreshUnread) ExamApp.shell.refreshUnread();
      return;
    } else if (btn.dataset.recovery) {
      var rnotes = {
        "under-review": "Assigned to an administrator for review.",
        "approved": "Approved. Registered biometric credentials revoked — sign in with your Gmail code and enroll again.",
        "rejected": "Rejected. Your credentials were not changed. Contact the registrar for details.",
      };
      ExamApp.mockVaultTools.setRecoveryStatus(btn.dataset.recovery, btn.dataset.status, rnotes[btn.dataset.status]);
    } else if (btn.dataset.appeal) {
      var notes = {
        "under-review": "Assigned to an administrator for review.",
        "approved": "Approved by administrator. Registered Gmail updated.",
        "rejected": "Rejected by administrator. Contact the registrar for details.",
      };
      tools.setAppealStatus(btn.dataset.appeal, btn.dataset.status, notes[btn.dataset.status]);
    }
    render();
  });

  panel.addEventListener("change", function (e) {
    if (!ExamApp.mockClassroomTools) return;
    if (e.target.hasAttribute("data-offline")) ExamApp.mockClassroomTools.setOffline(e.target.checked);
    if (e.target.hasAttribute("data-drop")) ExamApp.mockClassroomTools.setDropResponses(e.target.checked);
    if (e.target.hasAttribute("data-pause")) ExamApp.mockClassroomTools.setAdmissionsPaused(e.target.checked, "dev panel");
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && open) { open = false; render(); toggle.focus(); }
  });

  /* Re-render at most every 400 ms (autosave fires often), and never while
     the developer is typing in a panel field. */
  var renderTimer = null;
  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(function () {
      renderTimer = null;
      var a = document.activeElement;
      if (open && a && panel.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) { scheduleRender(); return; }
      render();
    }, 400);
  }
  window.addEventListener("mock:changed", scheduleRender);
  window.addEventListener("storage", scheduleRender);   // other tabs

  seenCount = tools.inbox().length;
  document.body.appendChild(panel);
  document.body.appendChild(toggle);
  render();
})(window.ExamApp);
