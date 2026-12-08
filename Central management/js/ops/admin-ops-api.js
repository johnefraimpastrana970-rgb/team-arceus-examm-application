/* ==========================================================================
   CENTRAL MANAGEMENT — Operations API (frontend facade), DEMO ONLY.

   The institution-wide modules (notifications, incidents, monitoring,
   examination control, …) have NO backend yet. They talk to this facade,
   which is deliberately separate from ExamApp.adminApi:

     ExamApp.adminApi     → live Supabase (masterlists, activity, sign-in)
     ExamApp.adminOpsApi  → browser simulation (this file + admin-ops-mock.js)

   Rules
     • There is only one mode: "demo". A live adapter may be registered
       later, after the matching backend is approved and built.
     • Every response carries demo: true so pages can never present it as
       real data. Pages must show ExamApp.adminUI.demoBadge() next to it.
     • Nothing here reads or writes Supabase.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ApiError = ExamApp.ApiError;

  var METHODS = [
    "listNotifications",       // (token) -> { items: [Notification], unread, demo }
    "markNotificationRead",    // (token, id) -> { id, read: true, demo }
    "markAllNotificationsRead",// (token) -> { updated, demo }
    "searchDemo",              // (token, q) -> { groups: [{ label, items: [{ title, meta, href }] }], demo }
  ];

  var adapter = null;

  var api = {
    METHODS: METHODS,
    mode: function () { return adapter ? adapter.mode : "none"; },
    isDemo: function () { return !adapter || adapter.mode === "demo"; },
    registerAdapter: function (a) {
      METHODS.forEach(function (m) {
        if (typeof a[m] !== "function") throw new Error("Operations adapter \"" + a.mode + "\" is missing " + m + "()");
      });
      adapter = a;
    },
  };

  METHODS.forEach(function (name) {
    api[name] = function () {
      var args = arguments;
      return Promise.resolve().then(function () {
        if (!adapter) throw new ApiError("NO_ADAPTER", "Operations data is not available on this page.");
        return adapter[name].apply(adapter, args);
      });
    };
  });

  ExamApp.adminOpsApi = Object.freeze(api);
})(window.ExamApp);
