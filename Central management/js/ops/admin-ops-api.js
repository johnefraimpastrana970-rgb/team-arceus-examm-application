/* ==========================================================================
   CENTRAL MANAGEMENT — Operations API (frontend facade).

   The institution-wide modules (notifications, incidents, monitoring,
   examination control, …) have NO backend yet. They talk to this facade,
   which is deliberately separate from ExamApp.adminApi:

     ExamApp.adminApi     → live Supabase (masterlists, activity, sign-in)
     ExamApp.adminOpsApi  → live operations adapter, when one is registered

   Rules
     • Operations without a live adapter are unavailable; they never return
       browser-generated notifications or search results.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ApiError = ExamApp.ApiError;

  var METHODS = [
    "listNotifications",       // (token) -> { items: [Notification], unread }
    "markNotificationRead",    // (token, id) -> { id, read: true }
    "markAllNotificationsRead",// (token) -> { updated }
  ];

  var adapter = null;

  var api = {
    METHODS: METHODS,
    mode: function () { return adapter ? adapter.mode : "none"; },
    registerAdapter: function (a) {
      if (!a || a.mode !== "live") throw new Error("Central Management operations adapters must use live data.");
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
