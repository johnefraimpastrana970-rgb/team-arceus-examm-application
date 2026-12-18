/* ==========================================================================
   Supabase Realtime — one PRIVATE broadcast channel, without supabase-js
   (the pages only run scripts from this site).

   ExamApp.realtimeChannel.open({
     portal: "teacher" | "admin",
     topic: "violations:exam:<id>",
     connection: () => Promise<{ url, anonKey, token }>,   // optional
     onSignal(payload),        // something changed: fetch through the RPCs
     onStatus(state, info),    // "connecting" | "live" | "reconnecting" | "unavailable"
   }) -> { close() }

   The channel carries only a signal (record id and exam). The page then
   reads the records through its RPCs, so a missed or repeated signal can
   never add or duplicate a row. After a reconnect onStatus("live",
   { reconnected: true }) asks the page to read again.

   Phoenix protocol (vsn 1.0.0): phx_join with the user's access token and
   config.private = true; a heartbeat every 25 s; a new access token is sent
   when it changes. The server decides who may join (RLS on
   realtime.messages), never this file.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var HEARTBEAT_MS = 25000;
  var TOKEN_CHECK_MS = 4 * 60000;
  var BACKOFF = [1000, 2000, 5000, 10000, 20000, 30000];
  var FAILS_BEFORE_UNAVAILABLE = 3;

  function defaultConnection(portal) {
    if (portal === "admin" && ExamApp.adminLive && typeof ExamApp.adminLive.connection === "function") return ExamApp.adminLive.connection();
    var api = ExamApp.portalAcademicApi;
    if (!api || typeof api.connection !== "function") return Promise.reject(new Error("Realtime is not configured."));
    return api.connection(portal);
  }

  function socketUrl(c) {
    return String(c.url).replace(/\/+$/, "").replace(/^http/i, "ws") + "/realtime/v1/websocket?apikey=" +
      encodeURIComponent(c.anonKey) + "&vsn=1.0.0";
  }

  function open(opts) {
    var topic = "realtime:" + opts.topic;
    var getConnection = opts.connection || function () { return defaultConnection(opts.portal); };
    var ws = null, ref = 0, joinRef = null, token = null;
    var heartbeat = null, tokenTimer = null, retryTimer = null;
    var closed = false, wasLive = false, tries = 0, failures = 0, state = null;

    function status(s, info) {
      if (s === state && !info) return;
      state = s;
      if (opts.onStatus) { try { opts.onStatus(s, info || {}); } catch (e) { /* page error must not stop the channel */ } }
    }
    function send(msg) {
      if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(msg)); } catch (e) { /* closing */ } }
    }
    function nextRef() { ref += 1; return String(ref); }

    function stopTimers() {
      clearInterval(heartbeat); heartbeat = null;
      clearInterval(tokenTimer); tokenTimer = null;
    }

    function scheduleRetry() {
      if (closed) return;
      stopTimers();
      failures += 1;
      status(failures >= FAILS_BEFORE_UNAVAILABLE ? "unavailable" : "reconnecting");
      clearTimeout(retryTimer);
      retryTimer = setTimeout(connect, BACKOFF[Math.min(tries, BACKOFF.length - 1)]);
      tries += 1;
    }

    function refreshToken() {
      getConnection().then(function (c) {
        if (closed || !c || c.token === token) return;
        token = c.token;
        send({ topic: topic, event: "access_token", payload: { access_token: token }, ref: nextRef(), join_ref: joinRef });
      }, function () { /* the next RPC call will ask the user to sign in again */ });
    }

    function connect() {
      if (closed) return;
      // After a failure keep the state the page already shows, so a retry
      // never flips it back to "connecting".
      status(failures >= FAILS_BEFORE_UNAVAILABLE ? "unavailable" : wasLive || failures ? "reconnecting" : "connecting");
      getConnection().then(function (c) {
        if (closed) return;
        token = c.token;
        try { ws = new WebSocket(socketUrl(c)); } catch (e) { scheduleRetry(); return; }
        var socket = ws;
        socket.onopen = function () {
          joinRef = nextRef();
          send({ topic: topic, event: "phx_join", ref: joinRef, join_ref: joinRef, payload: {
            config: { broadcast: { self: false, ack: false }, presence: { key: "" }, postgres_changes: [], private: true },
            access_token: token,
          } });
          heartbeat = setInterval(function () { send({ topic: "phoenix", event: "heartbeat", payload: {}, ref: nextRef() }); }, HEARTBEAT_MS);
          tokenTimer = setInterval(refreshToken, TOKEN_CHECK_MS);
        };
        socket.onmessage = function (e) {
          var msg;
          try { msg = JSON.parse(e.data); } catch (x) { return; }
          if (!msg || msg.topic !== topic) return;
          if (msg.event === "phx_reply" && msg.ref === joinRef) {
            if (msg.payload && msg.payload.status === "ok") {
              var again = wasLive;
              wasLive = true; tries = 0; failures = 0;
              status("live", again ? { reconnected: true } : null);
            } else {
              // Refused (not allowed, or Realtime turned off): stop trying so
              // the page keeps its own regular check.
              failures = FAILS_BEFORE_UNAVAILABLE;
              status("unavailable", { refused: true });
              closed = true;
              stopTimers();
              try { socket.close(); } catch (x) { /* already closed */ }
            }
            return;
          }
          if (msg.event === "broadcast") {
            var p = msg.payload || {};
            if (opts.onSignal) { try { opts.onSignal(p.payload || p); } catch (x) { /* page error */ } }
            return;
          }
          if (msg.event === "phx_error" || msg.event === "phx_close") {
            try { socket.close(); } catch (x) { /* already closed */ }
          }
        };
        socket.onclose = function () {
          if (ws === socket) ws = null;
          stopTimers();
          if (!closed) scheduleRetry();
        };
        socket.onerror = function () { /* onclose follows */ };
      }, function () { scheduleRetry(); });
    }

    function onOnline() { if (!closed && !ws) { clearTimeout(retryTimer); tries = 0; connect(); } }
    window.addEventListener("online", onOnline);

    if (typeof WebSocket !== "function") { status("unavailable", { unsupported: true }); }
    else connect();

    return {
      close: function () {
        closed = true;
        stopTimers();
        clearTimeout(retryTimer);
        window.removeEventListener("online", onOnline);
        if (ws) {
          send({ topic: topic, event: "phx_leave", payload: {}, ref: nextRef(), join_ref: joinRef });
          try { ws.close(); } catch (e) { /* already closed */ }
          ws = null;
        }
      },
      state: function () { return state; },
    };
  }

  ExamApp.realtimeChannel = Object.freeze({ open: open, socketUrl: socketUrl });
})(window.ExamApp = window.ExamApp || {});
