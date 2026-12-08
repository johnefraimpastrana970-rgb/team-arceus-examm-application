/* ==========================================================================
   Answer outbox — keeps a student's unsent answers on this device until the
   server confirms them. Uses IndexedDB (asynchronous, large quota, survives
   reloads and crashes); falls back to localStorage, then memory, when
   IndexedDB is unavailable (e.g. some private-browsing modes).

   Record (one per attempt):
     { attemptId, answers, flags, versions, pending: {qid: true},
       pendingFlags: {qid: bool}, inflight, submitKey, final, updatedAt }

   ExamApp.answerStore.get(attemptId)  -> Promise<record|null>
   ExamApp.answerStore.put(record)     -> Promise   (writes are applied in order)
   ExamApp.answerStore.remove(attemptId) -> Promise
   ExamApp.answerStore.kind()          -> "indexeddb" | "localstorage" | "memory"
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var DB = "icct-exam", STORE = "outbox", LS = "icct-exam.outbox.";
  var dbPromise = null, kind = "indexeddb";
  var memory = {};
  var chain = Promise.resolve();

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      try {
        if (!window.indexedDB) throw new Error("no indexedDB");
        var req = indexedDB.open(DB, 1);
        req.onupgradeneeded = function () { req.result.createObjectStore(STORE, { keyPath: "attemptId" }); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    }).then(function (db) {
      if (!db) {
        try { localStorage.setItem(LS + "probe", "1"); localStorage.removeItem(LS + "probe"); kind = "localstorage"; }
        catch (e) { kind = "memory"; }
      }
      return db;
    });
    return dbPromise;
  }

  function tx(db, mode, fn) {
    return new Promise(function (resolve, reject) {
      var t = db.transaction(STORE, mode);
      var store = t.objectStore(STORE);
      var out = fn(store);
      t.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : undefined); };
      t.onerror = function () { reject(t.error); };
      t.onabort = function () { reject(t.error); };
    });
  }

  /* Drafts saved by the previous version (localStorage "icct-exam.draft.<id>"). */
  function legacy(attemptId) {
    try {
      var d = JSON.parse(localStorage.getItem("icct-exam.draft." + attemptId) || "null");
      if (!d) return null;
      var pending = {};
      Object.keys((d.dirty && d.dirty.answers) || {}).forEach(function (k) { pending[k] = true; });
      return { attemptId: attemptId, answers: d.answers || {}, flags: d.flags || {}, versions: {}, pending: pending,
        pendingFlags: (d.dirty && d.dirty.flags) || {}, inflight: null, submitKey: null, final: false, updatedAt: d.at || Date.now(), legacy: true };
    } catch (e) { return null; }
  }

  function get(attemptId) {
    return openDb().then(function (db) {
      if (db) {
        return tx(db, "readonly", function (s) { return s.get(attemptId); }).then(function (r) { return r || legacy(attemptId); });
      }
      if (kind === "localstorage") {
        try { return JSON.parse(localStorage.getItem(LS + attemptId) || "null") || legacy(attemptId); } catch (e) { return null; }
      }
      return memory[attemptId] || null;
    }).catch(function () { return memory[attemptId] || null; });
  }

  function put(rec) {
    var copy = JSON.parse(JSON.stringify(rec));
    copy.updatedAt = Date.now();
    memory[copy.attemptId] = copy;
    chain = chain.then(function () {
      return openDb().then(function (db) {
        if (db) return tx(db, "readwrite", function (s) { return s.put(copy); });
        if (kind === "localstorage") localStorage.setItem(LS + copy.attemptId, JSON.stringify(copy));
      });
    }).catch(function () {
      try { localStorage.setItem(LS + copy.attemptId, JSON.stringify(copy)); } catch (e) { /* memory copy remains */ }
    });
    return chain;
  }

  function remove(attemptId) {
    delete memory[attemptId];
    try { localStorage.removeItem("icct-exam.draft." + attemptId); localStorage.removeItem(LS + attemptId); } catch (e) { /* ignore */ }
    chain = chain.then(function () {
      return openDb().then(function (db) { if (db) return tx(db, "readwrite", function (s) { return s.delete(attemptId); }); });
    }).catch(function () { /* ignore */ });
    return chain;
  }

  ExamApp.answerStore = Object.freeze({
    get: get, put: put, remove: remove,
    kind: function () { return kind; },
    ready: openDb,
  });
})(window.ExamApp);
