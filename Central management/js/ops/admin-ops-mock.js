/* ==========================================================================
   CENTRAL MANAGEMENT — Operations DEMO adapter (browser simulation).

   DEMO DATA ONLY. Nothing here is real telemetry, a real alert or a real
   record, and nothing is sent anywhere. Read/unread state is kept in this
   browser's localStorage so the bell behaves sensibly between pages.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ApiError = ExamApp.ApiError;
  var STORE_KEY = "icct-exam.admin-ops.demo.v1";
  var MIN = 60 * 1000;

  /* Fixed demo alerts, timed relative to "now" so they always look recent. */
  var SEED = [
    { id: "DN-0006", severity: "critical", source: "Examination engine", ago: 6 * MIN,
      title: "Submission failure spike", text: "Failed final submissions rose above the alert threshold for one exam session." },
    { id: "DN-0005", severity: "high", source: "Security", ago: 25 * MIN,
      title: "Repeated sign-in failures", text: "Several failed sign-ins for one Student ID within 15 minutes." },
    { id: "DN-0004", severity: "medium", source: "API", ago: 70 * MIN,
      title: "API latency increase", text: "p95 response time was above 1.5 s for 10 minutes, then recovered." },
    { id: "DN-0003", severity: "medium", source: "Storage", ago: 5 * 60 * MIN,
      title: "Storage approaching capacity", text: "Examination file storage is above 80% of its quota." },
    { id: "DN-0002", severity: "low", source: "Teacher Access", ago: 26 * 60 * MIN,
      title: "New teacher appeal", text: "A teacher submitted a subject-assignment appeal." },
    { id: "DN-0001", severity: "info", source: "System", ago: 3 * 24 * 60 * MIN,
      title: "Scheduled maintenance window", text: "A maintenance window is planned for Saturday 02:00–03:00." },
  ];

  function readState() {
    try { var raw = localStorage.getItem(STORE_KEY); var s = raw ? JSON.parse(raw) : null; if (s && Array.isArray(s.read)) return s; } catch (e) { /* fall through */ }
    return { read: [] };
  }
  function writeState(s) { try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch (e) { /* demo only */ } }

  function requireToken(token) {
    if (!token) throw new ApiError("ADMIN_SESSION_INVALID", "Your session has ended. Please sign in again.");
  }

  function delay(v) { return new Promise(function (r) { setTimeout(function () { r(v); }, 120 + Math.random() * 180); }); }

  function items() {
    var read = readState().read, now = Date.now();
    return SEED.map(function (n) {
      return { id: n.id, severity: n.severity, source: n.source, title: n.title, text: n.text,
        at: new Date(now - n.ago).toISOString(), read: read.indexOf(n.id) !== -1, href: null, demo: true };
    });
  }

  ExamApp.adminOpsApi.registerAdapter({
    mode: "demo",

    listNotifications: function (token) {
      requireToken(token);
      var list = items();
      return delay({ items: list, unread: list.filter(function (n) { return !n.read; }).length, demo: true });
    },

    markNotificationRead: function (token, id) {
      requireToken(token);
      if (!SEED.some(function (n) { return n.id === id; })) return Promise.reject(new ApiError("NOT_FOUND", "This notification no longer exists."));
      var s = readState();
      if (s.read.indexOf(id) === -1) { s.read.push(id); writeState(s); }
      return delay({ id: id, read: true, demo: true });
    },

    markAllNotificationsRead: function (token) {
      requireToken(token);
      var s = readState(), before = s.read.length;
      s.read = SEED.map(function (n) { return n.id; });
      writeState(s);
      return delay({ updated: s.read.length - before, demo: true });
    },

    /* No demo records exist yet; later phases add exams, incidents, requests. */
    searchDemo: function (token, q) {
      requireToken(token);
      return delay({ groups: [], q: String(q || ""), demo: true });
    },
  });
})(window.ExamApp);
