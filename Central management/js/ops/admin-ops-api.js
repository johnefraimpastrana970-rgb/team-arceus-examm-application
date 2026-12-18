/* ==========================================================================
   CENTRAL MANAGEMENT — Operations API (frontend facade).

   The header notifications. Deliberately separate from ExamApp.adminApi:

     ExamApp.adminApi     → live Supabase (masterlists, appeals, activity, sign-in)
     ExamApp.adminOpsApi  → ExamApp.adminLiveOps from admin-live.js, when loaded

   Rules
     • Operations without a live adapter are unavailable; they never return
       browser-generated notifications or search results.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ApiError = ExamApp.ApiError;

  var METHODS = [
    "listNotifications",       // (token) -> { items: [Notification], unread, overdue }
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

  if (ExamApp.adminLiveOps) api.registerAdapter(ExamApp.adminLiveOps);

  ExamApp.adminOpsApi = Object.freeze(api);
})(window.ExamApp);
