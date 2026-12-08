/* ==========================================================================
   Client telemetry — request latency, error codes and exam reliability
   events (saves, retries, conflicts, timeouts, submissions).

   PRIVACY: only allow-listed fields are kept. Tokens, OTP codes, names,
   e-mails, student IDs, attempt IDs and answers are NEVER recorded.
   config.telemetry.endpoint = null keeps everything in memory (shown in
   the Mock mode panel); an approved endpoint receives batches via
   navigator.sendBeacon when the page is hidden.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var cfg = (ExamApp.config && ExamApp.config.telemetry) || { endpoint: null, bufferSize: 200 };
  var ALLOWED = { method: 1, code: 1, ms: 1, state: 1, count: 1, reason: 1, attempt: 1, outcome: 1, page: 1, kind: 1 };
  var events = [];
  var stats = {};          // method -> { ok, err, codes: {code: n}, lat: [ms…] }
  var counters = {};       // event name -> n

  function clean(fields) {
    var out = {};
    Object.keys(fields || {}).forEach(function (k) {
      if (!ALLOWED[k]) return;
      var v = fields[k];
      if (typeof v === "number" || typeof v === "boolean") out[k] = v;
      else if (typeof v === "string") out[k] = v.slice(0, 40);
    });
    return out;
  }

  function push(name, fields) {
    var e = clean(fields);
    e.event = name;
    e.t = new Date().toISOString();
    e.page = (location.pathname.split("/").pop() || "").slice(0, 40);
    events.push(e);
    if (events.length > (cfg.bufferSize || 200)) events.shift();
    counters[name] = (counters[name] || 0) + 1;
  }

  function request(method, ms, code) {
    var s = stats[method] || (stats[method] = { ok: 0, err: 0, codes: {}, lat: [] });
    if (code) { s.err++; s.codes[code] = (s.codes[code] || 0) + 1; push("request-error", { method: method, code: code, ms: ms }); }
    else s.ok++;
    s.lat.push(ms);
    if (s.lat.length > 200) s.lat.shift();
  }

  function pct(arr, p) {
    if (!arr.length) return null;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    return a[Math.min(a.length - 1, Math.floor(p * a.length))];
  }

  function summary() {
    var methods = Object.keys(stats).map(function (m) {
      var s = stats[m];
      return { method: m, ok: s.ok, err: s.err, p50: pct(s.lat, 0.5), p95: pct(s.lat, 0.95), codes: s.codes };
    });
    return { methods: methods, counters: JSON.parse(JSON.stringify(counters)), recent: events.slice(-15) };
  }

  function flush() {
    if (!cfg.endpoint || !events.length || !navigator.sendBeacon) return;
    try {
      var ok = navigator.sendBeacon(cfg.endpoint, new Blob([JSON.stringify({ events: events })], { type: "application/json" }));
      if (ok) events = [];
    } catch (e) { /* telemetry must never break the page */ }
  }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") flush(); });

  ExamApp.telemetry = Object.freeze({ event: push, request: request, summary: summary, flush: flush });
})((window.ExamApp = window.ExamApp || {}));
