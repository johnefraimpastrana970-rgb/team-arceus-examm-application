/* ==========================================================================
   Single active tab per attempt (same browser).

   The newest tab that opens an attempt becomes the active one; any other
   tab with the same attempt is told to go read-only and offers
   "Continue here", which takes over again. Uses BroadcastChannel, with a
   localStorage "storage" event fallback. Different devices are protected
   by answer versions on the server, not by this module.

   ExamApp.singleTab.claim(attemptId, { onLost(), onTakeover() }) -> { takeOver(), release() }
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var KEY = "icct-exam.tab-claim";
  var tabId = "tab_" + Math.random().toString(36).slice(2) + Date.now().toString(36);

  function claim(attemptId, handlers) {
    handlers = handlers || {};
    var active = true;
    var channel = null;
    try { channel = new BroadcastChannel("icct-exam-tabs"); } catch (e) { channel = null; }

    function announce() {
      var msg = { type: "claim", attemptId: attemptId, tab: tabId, at: Date.now() };
      if (channel) channel.postMessage(msg);
      try { localStorage.setItem(KEY, JSON.stringify(msg)); } catch (e) { /* ignore */ }
    }

    function onMessage(msg) {
      if (!msg || msg.type !== "claim" || msg.attemptId !== attemptId || msg.tab === tabId) return;
      if (active) { active = false; if (handlers.onLost) handlers.onLost(); }
    }

    if (channel) channel.onmessage = function (e) { onMessage(e.data); };
    function onStorage(e) {
      if (e.key !== KEY || !e.newValue) return;
      try { onMessage(JSON.parse(e.newValue)); } catch (x) { /* ignore */ }
    }
    window.addEventListener("storage", onStorage);

    announce();

    return {
      takeOver: function () {
        active = true;
        announce();
        if (handlers.onTakeover) handlers.onTakeover();
      },
      isActive: function () { return active; },
      release: function () {
        if (channel) channel.close();
        window.removeEventListener("storage", onStorage);
      },
    };
  }

  ExamApp.singleTab = Object.freeze({ claim: claim, tabId: tabId });
})(window.ExamApp);
