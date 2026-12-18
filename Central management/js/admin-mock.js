/* ==========================================================================
   SUPER ADMIN — browser-local adapter (no server connected yet).

   Central Management runs without a backend: accounts, sessions, the audit
   log and the masterlists are kept in THIS browser's localStorage. It is
   NOT real security — anyone with access to this browser profile can read
   or change the stored data. Replace with a "live" adapter (server-side
   accounts, hashing and sessions) before real use.

   Sign-in: Gmail + password.
   • Each Super Admin creates their own password the first time they sign
     in on a browser. Passwords are never stored: only a salted
     PBKDF2-SHA-256 hash (WebCrypto), kept apart from the account list.
   • Each browser has its own store, so a password set on one computer is
     not known on another (set it again there).
   • 5 wrong passwords in 15 minutes lock that account for 15 minutes.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  if ((ExamApp.adminConfig.mode || ExamApp.config.mode) !== "mock") return;
  var CM = ExamApp.centralMasterlist;
  if (!CM || !ExamApp.adminApi) return;

  var ApiError = ExamApp.ApiError, acfg = ExamApp.adminConfig, V = ExamApp.validate;
  var ADMIN_KEY = "icct-exam.admin.v2";
  var SESSION_TTL_MS = 2 * 60 * 60 * 1000;            // admin sessions are short
  var FAIL_LIMIT = 5, FAIL_WINDOW_MS = 15 * 60 * 1000;
  var PBKDF2_ITERATIONS = 310000;

  /* The two Super Admins. Both have full access to everything in Central
     Management; there is no lesser admin role. */
  var FULL_ACCESS = ["dashboard", "students.read", "students.write", "students.import", "students.export",
    "teachers.read", "teachers.write", "teachers.import", "teachers.export", "class-masterlists.read", "activity.read"];
  var ADMINS = [
    { adminId: "SA-2026-0001", email: "johnefraimpastrana970@gmail.com", status: "active" },
    { adminId: "SA-2026-0002", email: "gonzalesrobin01@gmail.com", status: "active" },
  ];
  ADMINS.forEach(function (a) { a.fullName = a.email; a.office = "Super Admin"; });
  function adminByEmail(s, email) {
    var ids = Object.keys(s.admins);
    for (var i = 0; i < ids.length; i++) if (s.admins[ids[i]].email === email) return s.admins[ids[i]];
    return null;
  }

  /* ---- password hashing (WebCrypto PBKDF2) ------------------------------- */
  function b64(buf) { return btoa(String.fromCharCode.apply(null, new Uint8Array(buf))); }
  function unb64(s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); }
  function derive(password, salt, iterations) {
    return crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]).then(function (key) {
      return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt, iterations: iterations }, key, 256);
    });
  }
  function hashPassword(password) {
    var salt = new Uint8Array(16); crypto.getRandomValues(salt);
    return derive(password, salt, PBKDF2_ITERATIONS).then(function (bits) {
      return { algo: "PBKDF2-SHA256", iterations: PBKDF2_ITERATIONS, salt: b64(salt), hash: b64(bits), setAt: iso(now()) };
    });
  }
  function verifyPassword(password, cred) {
    return derive(password, unb64(cred.salt), cred.iterations).then(function (bits) {
      var a = new Uint8Array(bits), b = unb64(cred.hash), diff = a.length ^ b.length;
      for (var i = 0; i < a.length && i < b.length; i++) diff |= a[i] ^ b[i];   // constant-time compare
      return diff === 0;
    });
  }

  var COMMON = ["password", "123456", "qwerty", "admin", "letmein", "welcome", "iloveyou", "icct", "superadmin"];
  /* "" when acceptable, otherwise the reason. */
  function passwordProblem(pw, email) {
    pw = String(pw == null ? "" : pw);
    if (pw.length < acfg.passwordMinLength) return "Use at least " + acfg.passwordMinLength + " characters.";
    if (pw.length > 128) return "Use at most 128 characters.";
    if (/^(.)\1+$/.test(pw)) return "Do not repeat a single character.";
    var low = pw.toLowerCase(), local = String(email || "").split("@")[0];
    if (local && low.indexOf(local) !== -1) return "Do not include your Gmail address.";
    for (var i = 0; i < COMMON.length; i++) if (low.replace(/[^a-z0-9]/g, "").indexOf(COMMON[i]) !== -1 && low.length < 20) return "Avoid common words such as \"" + COMMON[i] + "\".";
    return "";
  }

  /* ---- helpers ------------------------------------------------------------ */

  function now() { return Date.now(); }
  function iso(t) { return new Date(t).toISOString(); }
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  function err(code, message, details) { return new ApiError(code, message, details); }
  function delay(v) { return new Promise(function (r) { setTimeout(function () { r(v); }, 180 + Math.random() * 220); }); }
  function fail(code, message, details) { return delay().then(function () { throw err(code, message, details); }); }
  function randomId(len, alphabet) {
    alphabet = alphabet || "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var limit = 256 - (256 % alphabet.length), out = "", b = new Uint8Array(1);
    while (out.length < len) { crypto.getRandomValues(b); if (b[0] < limit) out += alphabet[b[0] % alphabet.length]; }
    return out;
  }
  function maskEmail(e) { if (!e) return ""; var p = e.split("@"); return p[0].slice(0, 2) + "•••••@" + p[1]; }
  function str(v, max) { return String(v == null ? "" : v).trim().replace(/\s+/g, " ").slice(0, max || 200); }

  function seed() { return { admins: {}, credentials: {}, sessions: {}, failures: {}, activity: [], idem: {} }; }
  var memory = null;
  function load() {
    var s = null;
    try { var raw = localStorage.getItem(ADMIN_KEY); if (raw) s = JSON.parse(raw); } catch (e) { /* blocked */ }
    s = s || (memory ? clone(memory) : seed());
    if (!s.credentials) s.credentials = {};
    if (!s.failures) s.failures = {};
    /* The account list always equals ADMINS (credentials are kept apart, so
       this never touches a password hash). */
    s.admins = {};
    ADMINS.forEach(function (a) { s.admins[a.adminId] = clone(a); });
    return s;
  }
  function save(s) {
    try { localStorage.setItem(ADMIN_KEY, JSON.stringify(s)); } catch (e) { throw err("STORAGE_FULL", "This browser's storage is full. Nothing was saved."); }
    memory = s;
  }

  /* Append-only. */
  function audit(s, actor, action, target, result) {
    s.activity.unshift({ id: "aa-" + randomId(10), actor: actor, action: action, target: String(target), result: result || "success", at: iso(now()) });
    if (s.activity.length > 2000) s.activity.length = 2000;
  }

  var LABEL = {
    "auth.sign-in": "Signed in", "auth.sign-out": "Signed out", "auth.password-set": "Created password", "auth.password-change": "Changed password", "auth.password-reset": "Reset another admin's password",
    "masterlist.add": "Added student", "masterlist.edit": "Edited student", "masterlist.import": "Imported masterlist",
    "masterlist.preview": "Checked a masterlist file", "masterlist.export": "Exported masterlist", "student.view": "Viewed student record",
    "class-masterlist.view": "Viewed class masterlist",
  };

  /* Session → active Super Admin. opts.write saves the admin state after. */
  function guard(fn) {
    return function (token) {
      var rest = Array.prototype.slice.call(arguments, 1);
      var s = load();
      var sess = token && s.sessions[token];
      if (!sess || now() > sess.expiresAt) return fail("ADMIN_SESSION_INVALID", "Your session has ended. Please sign in again.");
      var admin = s.admins[sess.adminId];
      if (!admin || admin.status !== "active") { delete s.sessions[token]; save(s); return fail("ADMIN_SESSION_INVALID", "This administrator account is not active."); }
      var ctx = { state: s, admin: admin, me: admin.adminId };
      try {
        var out = fn.apply(null, [ctx].concat(rest));
        save(s);
        return delay(out);
      } catch (e) {
        if (s._keepAudit) { delete s._keepAudit; save(s); }
        if (e instanceof ApiError) return fail(e.code, e.message, e.details);
        throw e;
      }
    };
  }

  /* ---- student records ------------------------------------------------------ */

  function account(id) {
    var A = ExamApp.mockAuthority;
    return A && A.accountStatus ? A.accountStatus(id) : { activated: false, unknown: true };
  }

  function rostersOf(cm, id) {
    return Object.keys(cm.rosters).filter(function (k) { return cm.rosters[k].studentIds.indexOf(id) !== -1; })
      .map(function (k) { return cm.rosters[k].classLabel; });
  }

  function studentView(cm, r, full) {
    var acct = account(r.studentId);
    var v = {
      studentId: r.studentId, lastName: r.lastName, firstName: r.firstName, fullName: r.lastName + ", " + r.firstName,
      program: r.program, yearLevel: r.yearLevel, section: r.section, status: r.status, statusLabel: CM.STATUSES[r.status] || r.status,
      gclassEmail: r.gclassEmail, version: r.version, updatedAt: r.updatedAt, updatedBy: r.updatedBy,
      account: { activated: !!acct.activated, activatedAt: acct.activatedAt || null, via: acct.via || null,
        emailDiffers: !!(acct.activated && acct.gclassEmail && CM.normEmail(acct.gclassEmail) !== CM.normEmail(r.gclassEmail)) },
    };
    if (full) v.classMasterlists = rostersOf(cm, r.studentId);
    return v;
  }

  function normSection(v) {
    var s = str(v, 20).toUpperCase().replace(/\s*-\s*/, " - ");
    if (/^[A-Z]{2,8}\s*\d[A-Z]$/.test(s)) s = s.replace(/^([A-Z]{2,8})\s*(\d[A-Z])$/, "$1 - $2");
    return s;
  }

  /* Validate one record. -> { rec, problems } (rec normalized) */
  function validate(input) {
    var p = [];
    var id = CM.normId(input.studentId);
    if (!/^[A-Z0-9][A-Z0-9-]{3,19}$/.test(id)) p.push("Student ID must be 4–20 letters, digits or hyphens.");
    var last = str(input.lastName, 60), first = str(input.firstName, 60);
    if (!last || !/^[\p{L}][\p{L} .'-]*$/u.test(last)) p.push("Last name is required (letters, spaces, . ' - only).");
    if (!first || !/^[\p{L}][\p{L} .'-]*$/u.test(first)) p.push("First name is required (letters, spaces, . ' - only).");
    var program = str(input.program, 80);
    if (!program) p.push("Program is required.");
    var year = Math.round(+input.yearLevel);
    if (!(year >= 1 && year <= 6)) p.push("Year level must be 1 to 6.");
    var section = normSection(input.section);
    if (!/^[A-Z]{2,8} - \d[A-Z]$/.test(section)) p.push("Section must look like BSCE - 3A.");
    var status = str(input.status || "enrolled", 20).toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(CM.STATUSES, status)) p.push("Status must be one of: " + Object.keys(CM.STATUSES).join(", ") + ".");
    var email = CM.normEmail(input.gclassEmail != null ? input.gclassEmail : input.email);
    var emailProblem = V.gclassEmail(email);
    if (emailProblem) p.push("Gmail: " + emailProblem);
    return { rec: { studentId: id, lastName: last, firstName: first, program: program, yearLevel: year, section: section, status: status, gclassEmail: email }, problems: p };
  }

  var FIELDS = ["lastName", "firstName", "program", "yearLevel", "section", "status", "gclassEmail"];
  function changedFields(a, b) { return FIELDS.filter(function (f) { return String(a[f]) !== String(b[f]); }); }

  function studentEmailOwner(cm, email, exceptId) {
    var ids = Object.keys(cm.students);
    for (var i = 0; i < ids.length; i++) if (ids[i] !== exceptId && CM.normEmail(cm.students[ids[i]].gclassEmail) === email) return ids[i];
    return null;
  }
  /* A Gmail belongs to one person: unique across students AND teachers. */
  function emailTaken(cm, email, exceptId) {
    var own = studentEmailOwner(cm, email, exceptId);
    if (own) return own;
    var ids = Object.keys(cm.teachers || {});
    for (var i = 0; i < ids.length; i++) if (CM.normEmail(cm.teachers[ids[i]].email) === email) return ids[i];
    return null;
  }

  function activationWarning(id, before, after) {
    var acct = account(id);
    if (acct.activated && before && CM.normEmail(before.gclassEmail) !== after.gclassEmail) {
      return id + ": the account is already activated with its own Gmail. Changing the masterlist Gmail does not change the sign-in Gmail — use the e-mail change appeal for that.";
    }
    return null;
  }

  /* ---- adapter ------------------------------------------------------------------ */

  function startSession(s, a) {
    var token = "asess_" + randomId(32), t = now();
    s.sessions[token] = { adminId: a.adminId, issuedAt: t, expiresAt: t + SESSION_TTL_MS };
    return { token: token, adminId: a.adminId, maskedEmail: maskEmail(a.email), issuedAt: iso(t), expiresAt: iso(t + SESSION_TTL_MS) };
  }
  function recentFailures(s, email) {
    var t = now();
    s.failures[email] = (s.failures[email] || []).filter(function (x) { return t - x < FAIL_WINDOW_MS; });
    return s.failures[email];
  }
  function lockedMessage(s, email) {
    var f = recentFailures(s, email);
    if (f.length < FAIL_LIMIT) return null;
    var wait = Math.max(1, Math.ceil((f[0] + FAIL_WINDOW_MS - now()) / 60000));
    return "Too many incorrect passwords. Try again in " + wait + " minute" + (wait === 1 ? "" : "s") + ".";
  }
  function normEmailInput(email) {
    var e = CM.normEmail(email);
    return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) ? e : "";
  }

  var A = {
    /* Unknown addresses answer like an account with a password, so this
       step does not reveal who is an administrator. */
    checkAccount: function (email) {
      var e = normEmailInput(email);
      if (!e) return fail("VALIDATION", "Enter a valid Gmail address.");
      var s = load(), a = adminByEmail(s, e);
      return delay({ email: e, passwordSet: !a || !!s.credentials[a.adminId] });
    },

    setInitialPassword: function (email, password) {
      var e = normEmailInput(email), s = load(), a = e && adminByEmail(s, e);
      if (!a || a.status !== "active") return fail("NOT_ELIGIBLE", "This Gmail cannot sign in to Central Management.");
      if (s.credentials[a.adminId]) return fail("PASSWORD_ALREADY_SET", "A password is already set for this account. Sign in with it instead.");
      var problem = passwordProblem(password, e);
      if (problem) return fail("WEAK_PASSWORD", problem);
      return hashPassword(String(password)).then(function (cred) {
        var s2 = load();
        if (s2.credentials[a.adminId]) throw err("PASSWORD_ALREADY_SET", "A password is already set for this account. Sign in with it instead.");
        s2.credentials[a.adminId] = cred;
        audit(s2, a.adminId, "auth.password-set", "Central Management");
        audit(s2, a.adminId, "auth.sign-in", "Central Management");
        var session = startSession(s2, a);
        save(s2);
        return delay({ session: session });
      }).catch(function (e2) { if (e2 instanceof ApiError) return fail(e2.code, e2.message); throw e2; });
    },

    signIn: function (email, password) {
      var e = normEmailInput(email);
      var generic = "Incorrect Gmail or password.";
      if (!e || !password) return fail("INVALID_CREDENTIALS", generic);
      var s = load(), locked = lockedMessage(s, e);
      if (locked) return fail("RATE_LIMITED", locked);
      var a = adminByEmail(s, e), cred = a && s.credentials[a.adminId];
      /* Unknown accounts still run a hash so the answer takes the same time. */
      var check = cred ? verifyPassword(String(password), cred)
        : derive(String(password), new Uint8Array(16), PBKDF2_ITERATIONS).then(function () { return false; });
      return check.then(function (good) {
        var s2 = load();
        if (!good || !a || a.status !== "active") {
          recentFailures(s2, e).push(now());
          if (a) audit(s2, a.adminId, "auth.sign-in", "Central Management", "denied: wrong password");
          save(s2);
          var left = FAIL_LIMIT - recentFailures(s2, e).length;
          throw err("INVALID_CREDENTIALS", generic + (left > 0 && left <= 2 ? " " + left + " attempt" + (left === 1 ? "" : "s") + " left before a 15-minute lock." : ""));
        }
        s2.failures[e] = [];
        audit(s2, a.adminId, "auth.sign-in", "Central Management");
        var session = startSession(s2, a);
        save(s2);
        return delay({ session: session });
      }).catch(function (e2) { if (e2 instanceof ApiError) return fail(e2.code, e2.message); throw e2; });
    },

    changePassword: function (token, current, next) {
      var s = load(), sess = token && s.sessions[token];
      if (!sess || now() > sess.expiresAt) return fail("ADMIN_SESSION_INVALID", "Your session has ended. Please sign in again.");
      var a = s.admins[sess.adminId], cred = a && s.credentials[a.adminId];
      if (!a || !cred) return fail("ADMIN_SESSION_INVALID", "Your session has ended. Please sign in again.");
      var locked = lockedMessage(s, a.email);
      if (locked) return fail("RATE_LIMITED", locked);
      var problem = passwordProblem(next, a.email);
      if (problem) return fail("WEAK_PASSWORD", problem);
      if (String(next) === String(current)) return fail("WEAK_PASSWORD", "Choose a password different from the current one.");
      return verifyPassword(String(current || ""), cred).then(function (good) {
        if (!good) {
          var s2 = load(); recentFailures(s2, a.email).push(now()); save(s2);
          throw err("INVALID_CREDENTIALS", "The current password is incorrect.");
        }
        return hashPassword(String(next));
      }).then(function (newCred) {
        var s3 = load();
        s3.credentials[a.adminId] = newCred;
        /* Other sessions of this admin end; this one stays signed in. */
        Object.keys(s3.sessions).forEach(function (k) { if (k !== token && s3.sessions[k].adminId === a.adminId) delete s3.sessions[k]; });
        audit(s3, a.adminId, "auth.password-change", "Central Management");
        save(s3);
        return delay({ changed: true });
      }).catch(function (e2) { if (e2 instanceof ApiError) return fail(e2.code, e2.message); throw e2; });
    },
    listAdmins: guard(function (ctx) {
      return ADMINS.map(function (a) {
        var cred = ctx.state.credentials[a.adminId];
        return { adminId: a.adminId, email: a.email, status: a.status, passwordSet: !!cred, passwordSetAt: cred ? cred.setAt : null, isMe: a.adminId === ctx.me };
      });
    }),

    /* Recovery without a server: one Super Admin clears the OTHER one's
       password; that admin creates a new one at their next sign-in. */
    resetAdminPassword: guard(function (ctx, adminId) {
      var a = ctx.state.admins[adminId];
      if (!a) throw err("NOT_FOUND", "No such administrator.");
      if (a.adminId === ctx.me) throw err("NOT_ALLOWED", "Use Change password for your own account.");
      delete ctx.state.credentials[a.adminId];
      ctx.state.failures[a.email] = [];
      Object.keys(ctx.state.sessions).forEach(function (k) { if (ctx.state.sessions[k].adminId === a.adminId) delete ctx.state.sessions[k]; });
      audit(ctx.state, ctx.me, "auth.password-reset", a.email);
      return { reset: true };
    }),

    getProfile: guard(function (ctx) {
      var a = ctx.admin;
      return { adminId: a.adminId, fullName: a.email, email: a.email, office: a.office, role: "super-admin", access: FULL_ACCESS.slice(), maskedEmail: maskEmail(a.email) };
    }),

    endSession: function (token) {
      var s = load(), sess = s.sessions[token];
      if (sess) { audit(s, sess.adminId, "auth.sign-out", "Central Management"); delete s.sessions[token]; save(s); }
      return delay({ ended: true });
    },

    getOverview: guard(function (ctx) {
      var cm = CM.load(), list = Object.keys(cm.students).map(function (k) { return cm.students[k]; });
      var by = function (st) { return list.filter(function (r) { return r.status === st; }).length; };
      var activated = list.filter(function (r) { return account(r.studentId).activated; }).length;
      var programs = {};
      list.forEach(function (r) { programs[r.program] = (programs[r.program] || 0) + 1; });
      var rosters = Object.keys(cm.rosters).map(function (k) { return cm.rosters[k]; });
      var teachers = Object.keys(cm.teachers).map(function (k) { return cm.teachers[k]; });
      var activeT = teachers.filter(function (t) { return t.status === "active"; }).length;
      var attention = rosters.filter(function (r) { return r.studentIds.some(function (id) { var x = cm.students[id]; return !x || x.status !== "enrolled"; }); }).length;
      return {
        totals: { students: list.length, enrolled: by("enrolled"), inactive: list.length - by("enrolled"), activated: activated,
          notActivated: list.length - activated, classMasterlists: rosters.length,
          teachers: teachers.length, activeTeachers: activeT,
          teachersSignedIn: teachers.filter(function (t) { return cm.teacherAccounts[t.employeeId]; }).length, classMasterlistsNeedingAttention: attention },
        programs: Object.keys(programs).sort().map(function (p) { return { program: p, count: programs[p] }; }),
        activity: ctx.state.activity.slice(0, 6).map(activityView),
      };
    }),

    listMasterlist: guard(function (ctx, opts) {
      opts = opts || {};
      var cm = CM.load(), q = CM.normName(opts.q), size = Math.min(100, Math.max(5, +opts.pageSize || acfg.pageSize));
      var all = Object.keys(cm.students).map(function (k) { return cm.students[k]; });
      var programs = all.map(function (r) { return r.program; }).filter(function (p, i, a) { return a.indexOf(p) === i; }).sort();
      var list = all.filter(function (r) {
        if (opts.status && r.status !== opts.status) return false;
        if (opts.program && r.program !== opts.program) return false;
        if (q && [r.studentId, r.lastName + " " + r.firstName, r.firstName + " " + r.lastName, r.section, r.gclassEmail].map(CM.normName).join(" | ").indexOf(q) === -1) return false;
        if (opts.account) { var act = account(r.studentId).activated; if ((opts.account === "activated") !== act) return false; }
        return true;
      }).sort(function (a, b) { return (a.lastName + a.firstName).localeCompare(b.lastName + b.firstName) || a.studentId.localeCompare(b.studentId); });
      var pages = Math.max(1, Math.ceil(list.length / size)), page = Math.min(pages, Math.max(1, +opts.page || 1));
      return { items: list.slice((page - 1) * size, page * size).map(function (r) { return studentView(cm, r, false); }),
        total: list.length, page: page, pages: pages, pageSize: size, programs: programs };
    }),

    getStudent: guard(function (ctx, studentId) {
      var cm = CM.load(), r = cm.students[CM.normId(studentId)];
      if (!r) throw err("NOT_FOUND", "No student with this ID is on the central masterlist.");
      audit(ctx.state, ctx.me, "student.view", r.studentId);
      return studentView(cm, r, true);
    }),

    saveStudent: guard(function (ctx, input) {
      input = input || {};
      var v = validate(input);
      if (v.problems.length) throw err("VALIDATION", v.problems[0], { issues: v.problems });
      var rec = v.rec, warnings = [];
      var saved = CM.mutate(function (cm) {
        var cur = cm.students[rec.studentId];
        if (input.create && cur) throw err("DUPLICATE", "Student ID " + rec.studentId + " is already on the masterlist.");
        if (!input.create && !cur) throw err("NOT_FOUND", "No student with this ID is on the central masterlist.");
        if (cur && input.baseVersion != null && +input.baseVersion !== cur.version) {
          throw err("VERSION_CONFLICT", "This record was changed somewhere else after you opened it. Your changes were not saved.", { currentVersion: cur.version });
        }
        var owner = emailTaken(cm, rec.gclassEmail, rec.studentId);
        if (owner) throw err("EMAIL_IN_USE", "This Gmail is already on the masterlist for " + owner + ".");
        var w = activationWarning(rec.studentId, cur, rec); if (w) warnings.push(w);
        var changed = cur ? changedFields(cur, rec) : FIELDS;
        var out = Object.assign({}, rec, { version: cur ? cur.version + (changed.length ? 1 : 0) : 1,
          updatedAt: changed.length || !cur ? iso(now()) : cur.updatedAt, updatedBy: changed.length || !cur ? ctx.me : cur.updatedBy });
        cm.students[rec.studentId] = out;
        return { rec: out, changed: changed, created: !cur };
      });
      audit(ctx.state, ctx.me, saved.created ? "masterlist.add" : "masterlist.edit",
        rec.studentId + (saved.created ? "" : " · " + (saved.changed.length ? saved.changed.join(", ") : "no changes")));
      return { student: studentView(CM.load(), saved.rec, true), warnings: warnings };
    }),

    importMasterlist: guard(function (ctx, input) {
      input = input || {};
      var rows = Array.isArray(input.rows) ? input.rows : [];
      if (!rows.length) throw err("VALIDATION", "The file has no student rows.");
      if (rows.length > acfg.importMaxRows) throw err("VALIDATION", "Import at most " + acfg.importMaxRows + " students per file.");
      var key = input.apply && input.idempotencyKey ? String(input.idempotencyKey).slice(0, 100) : null;
      if (key && ctx.state.idem[key]) return clone(ctx.state.idem[key]);

      var plan = function (cm) {
        var seenId = {}, seenEmail = {}, added = [], updated = [], unchanged = 0, errors = [], warnings = [], writes = [];
        rows.forEach(function (row, i) {
          var line = +row.line || i + 2;
          var v = validate({ studentId: row.studentId, lastName: row.lastName, firstName: row.firstName, program: row.program,
            yearLevel: row.yearLevel, section: row.section, status: row.status, gclassEmail: row.email });
          var id = v.rec.studentId, problems = v.problems.slice();
          if (id && seenId[id]) problems.push("Student ID listed more than once (first on line " + seenId[id] + ").");
          if (v.rec.gclassEmail && seenEmail[v.rec.gclassEmail] && seenEmail[v.rec.gclassEmail] !== id) problems.push("Gmail listed for another student on line " + seenEmail[v.rec.gclassEmail + "#line"] + ".");
          var owner = v.rec.gclassEmail && emailTaken(cm, v.rec.gclassEmail, id);
          if (owner && !rows.some(function (x) { return CM.normId(x.studentId) === owner; })) problems.push("Gmail is already on the masterlist for " + owner + ".");
          if (id) seenId[id] = seenId[id] || line;
          if (v.rec.gclassEmail && !seenEmail[v.rec.gclassEmail]) { seenEmail[v.rec.gclassEmail] = id; seenEmail[v.rec.gclassEmail + "#line"] = line; }
          if (problems.length) { errors.push({ line: line, studentId: id || "—", problems: problems }); return; }
          var cur = cm.students[id];
          if (!cur) { added.push({ line: line, studentId: id, fullName: v.rec.lastName + ", " + v.rec.firstName }); writes.push({ rec: v.rec, cur: null, changed: FIELDS }); return; }
          var changed = changedFields(cur, v.rec);
          if (!changed.length) { unchanged++; return; }
          var w = activationWarning(id, cur, v.rec); if (w) warnings.push(w);
          updated.push({ line: line, studentId: id, fullName: v.rec.lastName + ", " + v.rec.firstName, fields: changed });
          writes.push({ rec: v.rec, cur: cur, changed: changed });
        });
        return { added: added, updated: updated, unchanged: unchanged, errors: errors, warnings: warnings, writes: writes };
      };

      var fileName = str(input.fileName, 150) || "masterlist.csv";
      if (!input.apply) {
        var p = plan(CM.load());
        audit(ctx.state, ctx.me, "masterlist.preview", fileName + " · " + p.added.length + " new, " + p.updated.length + " updated, " + p.errors.length + " errors");
        delete p.writes; p.applied = false;
        return p;
      }
      var result = CM.mutate(function (cm) {
        var p2 = plan(cm);
        if (!p2.writes.length) throw err("NOTHING_TO_IMPORT", p2.errors.length ? "Every row has a problem, so nothing was imported." : "Every row already matches the masterlist. Nothing to import.");
        var t = iso(now());
        p2.writes.forEach(function (w) {
          cm.students[w.rec.studentId] = Object.assign({}, w.rec, { version: w.cur ? w.cur.version + 1 : 1, updatedAt: t, updatedBy: ctx.me + " (import)" });
        });
        delete p2.writes; p2.applied = true;
        return p2;
      });
      audit(ctx.state, ctx.me, "masterlist.import", fileName + " · " + result.added.length + " added, " + result.updated.length + " updated, " + result.errors.length + " skipped");
      if (key) ctx.state.idem[key] = clone(result);
      return result;
    }),

    exportMasterlist: guard(function (ctx) {
      var cm = CM.load();
      var rows = Object.keys(cm.students).sort().map(function (k) {
        var r = cm.students[k];
        return [r.studentId, r.lastName, r.firstName, r.program, r.yearLevel, r.section, r.status, r.gclassEmail];
      });
      audit(ctx.state, ctx.me, "masterlist.export", rows.length + " students");
      return { fileName: "central-masterlist-" + iso(now()).slice(0, 10) + ".csv", csv: CM.toCsv(acfg.csvColumns.slice(0, 8), rows) };
    }),

    listClassMasterlists: guard(function () {
      var cm = CM.load();
      return Object.keys(cm.rosters).map(function (k) {
        var r = cm.rosters[k];
        var problem = r.studentIds.filter(function (id) { var x = cm.students[id]; return !x || x.status !== "enrolled"; }).length;
        var tr = cm.teachers[r.teacherId];
        return { classId: r.classId, classLabel: r.classLabel, teacherId: r.teacherId, teacherName: tr ? CM.teacherFullName(tr) : null,
          teacherStatus: tr ? tr.status : null, fileName: r.fileName, uploadedAt: r.uploadedAt,
          count: r.studentIds.length, notEnrolledNow: problem, version: r.version };
      }).sort(function (a, b) { return a.classLabel.localeCompare(b.classLabel); });
    }),

    getClassMasterlist: guard(function (ctx, classId) {
      var cm = CM.load(), r = cm.rosters[classId];
      if (!r) throw err("NOT_FOUND", "This class has no uploaded masterlist.");
      audit(ctx.state, ctx.me, "class-masterlist.view", r.classLabel);
      return {
        masterlist: { classId: r.classId, classLabel: r.classLabel, teacherId: r.teacherId,
          teacherName: cm.teachers[r.teacherId] ? CM.teacherFullName(cm.teachers[r.teacherId]) : null, fileName: r.fileName, uploadedAt: r.uploadedAt, count: r.studentIds.length },
        students: r.studentIds.map(function (id) {
          var x = cm.students[id];
          return { studentId: id, fullName: x ? x.lastName + ", " + x.firstName : "(no longer on the masterlist)", section: x ? x.section : "—", status: x ? x.status : "missing" };
        }).sort(function (a, b) { return a.fullName.localeCompare(b.fullName); }),
      };
    }),

    listActivity: guard(function (ctx, opts) {
      opts = opts || {};
      var size = Math.min(100, Math.max(5, +opts.pageSize || acfg.pageSize));
      var list = ctx.state.activity;
      var pages = Math.max(1, Math.ceil(list.length / size)), page = Math.min(pages, Math.max(1, +opts.page || 1));
      return { items: list.slice((page - 1) * size, page * size).map(activityView), total: list.length, page: page, pages: pages, pageSize: size };
    }),
  };

  function actorName(id) { for (var i = 0; i < ADMINS.length; i++) if (ADMINS[i].adminId === id) return ADMINS[i].email; return id; }
  function activityView(a) { return { id: a.id, actor: actorName(a.actor), actorId: a.actor, action: a.action, label: LABEL[a.action] || a.action, target: a.target, result: a.result, at: a.at }; }

  /* ---- TEACHER MASTERLIST -------------------------------------------------------
     Who may use the Teacher Portal. Only status "active" can sign in; a change
     here applies to the Teacher Portal on its next request. Subject
     assignments and portal permissions are not managed here. */

  Object.assign(LABEL, {
    "teachers.add": "Added teacher", "teachers.edit": "Edited teacher", "teachers.import": "Imported teacher masterlist",
    "teachers.preview": "Checked a teacher masterlist file", "teachers.export": "Exported teacher masterlist", "teacher.view": "Viewed teacher record",
  });
  var TSTAT = CM.TEACHER_STATUSES;
  var TFIELDS = ["honorific", "lastName", "firstName", "title", "department", "status", "email"];
  var HONORIFICS = ["", "Engr.", "Dr.", "Prof.", "Mr.", "Ms.", "Mrs.", "Arch."];
  var NAME_RE = /^[\p{L}][\p{L} .'-]*$/u;

  function teacherIdPattern() { var t = ExamApp.teacherConfig; return t && t.employeeIdPattern ? t.employeeIdPattern : /^[A-Z0-9][A-Z0-9-]{3,19}$/; }

  function validateTeacher(input) {
    var p = [];
    var id = CM.normId(input.employeeId);
    if (!teacherIdPattern().test(id)) p.push("Employee ID must be 4-20 letters, numbers or hyphens.");
    var hon = str(input.honorific, 10);
    if (HONORIFICS.indexOf(hon) === -1) p.push("Honorific must be blank or one of: " + HONORIFICS.slice(1).join(", ") + ".");
    var last = str(input.lastName, 60), first = str(input.firstName, 60);
    if (!last || !NAME_RE.test(last)) p.push("Last name is required (letters, spaces, . ' - only).");
    if (!first || !NAME_RE.test(first)) p.push("First name is required (letters, spaces, . ' - only).");
    var title = str(input.title, 60);
    if (!title) p.push("Title / position is required.");
    var dept = str(input.department, 100);
    if (!dept) p.push("Department is required.");
    var status = str(input.status || "active", 20).toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(TSTAT, status)) p.push("Status must be one of: " + Object.keys(TSTAT).join(", ") + ".");
    var email = CM.normEmail(input.email);
    var ep = V.gclassEmail(email, "Institutional Gmail");
    if (ep) p.push("Gmail: " + ep);
    return { rec: { employeeId: id, honorific: hon, lastName: last, firstName: first, title: title, department: dept, status: status, email: email }, problems: p };
  }
  function tChanged(a, b) { return TFIELDS.filter(function (f) { return String(a[f] == null ? "" : a[f]) !== String(b[f] == null ? "" : b[f]); }); }

  /* A Gmail belongs to one person: unique across teachers AND students. */
  function teacherEmailOwner(cm, email, exceptId) {
    var ids = Object.keys(cm.teachers);
    for (var i = 0; i < ids.length; i++) if (ids[i] !== exceptId && CM.normEmail(cm.teachers[ids[i]].email) === email) return ids[i];
    return studentEmailOwner(cm, email, null);
  }

  function teacherView(cm, t, full) {
    var acct = cm.teacherAccounts[t.employeeId] || null;
    var v = { employeeId: t.employeeId, honorific: t.honorific, lastName: t.lastName, firstName: t.firstName,
      fullName: CM.teacherFullName(t), sortName: t.lastName + ", " + t.firstName, title: t.title, department: t.department,
      status: t.status, statusLabel: TSTAT[t.status] || t.status, email: t.email,
      version: t.version, updatedAt: t.updatedAt, updatedBy: t.updatedBy,
      portal: { signedIn: !!acct, firstSignInAt: acct ? acct.firstSignInAt : null, lastSignInAt: acct ? acct.lastSignInAt : null } };
    if (full) {
      v.classMasterlists = Object.keys(cm.rosters).filter(function (k) { return cm.rosters[k].teacherId === t.employeeId; })
        .map(function (k) { return cm.rosters[k].classLabel; });
    }
    return v;
  }

  A.listTeachers = guard(function (ctx, opts) {
    opts = opts || {};
    var cm = CM.load(), q = CM.normName(opts.q), size = Math.min(100, Math.max(5, +opts.pageSize || acfg.pageSize));
    var all = Object.keys(cm.teachers).map(function (k) { return cm.teachers[k]; });
    var departments = all.map(function (t) { return t.department; }).filter(function (d, i, a) { return a.indexOf(d) === i; }).sort();
    var list = all.filter(function (t) {
      if (opts.status && t.status !== opts.status) return false;
      if (opts.department && t.department !== opts.department) return false;
      if (q && [t.employeeId, t.firstName + " " + t.lastName, t.lastName + " " + t.firstName, t.title, t.department, t.email].map(CM.normName).join(" | ").indexOf(q) === -1) return false;
      return true;
    }).sort(function (a, b) { return (a.lastName + a.firstName).localeCompare(b.lastName + b.firstName) || a.employeeId.localeCompare(b.employeeId); });
    var pages = Math.max(1, Math.ceil(list.length / size)), page = Math.min(pages, Math.max(1, +opts.page || 1));
    return { items: list.slice((page - 1) * size, page * size).map(function (t) { return teacherView(cm, t, false); }),
      total: list.length, page: page, pages: pages, pageSize: size, departments: departments };
  });

  A.getTeacher = guard(function (ctx, employeeId) {
    var cm = CM.load(), t = cm.teachers[CM.normId(employeeId)];
    if (!t) throw err("NOT_FOUND", "No teacher with this Employee ID is on the teacher masterlist.");
    audit(ctx.state, ctx.me, "teacher.view", t.employeeId);
    return teacherView(cm, t, true);
  });

  A.saveTeacher = guard(function (ctx, input) {
    input = input || {};
    var v = validateTeacher(input);
    if (v.problems.length) throw err("VALIDATION", v.problems[0], { issues: v.problems });
    var rec = v.rec, warnings = [];
    var saved = CM.mutate(function (cm) {
      var cur = cm.teachers[rec.employeeId];
      if (input.create && cur) throw err("DUPLICATE", "Employee ID " + rec.employeeId + " is already on the teacher masterlist.");
      if (!input.create && !cur) throw err("NOT_FOUND", "No teacher with this Employee ID is on the teacher masterlist.");
      if (cur && input.baseVersion != null && +input.baseVersion !== cur.version) {
        throw err("VERSION_CONFLICT", "This record was changed somewhere else after you opened it. Your changes were not saved.", { currentVersion: cur.version });
      }
      var owner = teacherEmailOwner(cm, rec.email, rec.employeeId);
      if (owner) throw err("EMAIL_IN_USE", "This Gmail is already on a masterlist for " + owner + ".");
      if (cur && cur.status === "active" && rec.status !== "active") warnings.push(rec.employeeId + " can no longer sign in to the Teacher Portal; an open session ends on its next request. Their classes and examinations are kept.");
      var changed = cur ? tChanged(cur, rec) : TFIELDS;
      cm.teachers[rec.employeeId] = Object.assign({}, rec, { version: cur ? cur.version + (changed.length ? 1 : 0) : 1,
        updatedAt: changed.length || !cur ? iso(now()) : cur.updatedAt, updatedBy: changed.length || !cur ? ctx.me : cur.updatedBy });
      return { rec: cm.teachers[rec.employeeId], changed: changed, created: !cur };
    });
    audit(ctx.state, ctx.me, saved.created ? "teachers.add" : "teachers.edit",
      rec.employeeId + (saved.created ? "" : " · " + (saved.changed.length ? saved.changed.join(", ") : "no changes")));
    return { teacher: teacherView(CM.load(), saved.rec, true), warnings: warnings };
  });

  A.importTeachers = guard(function (ctx, input) {
    input = input || {};
    var rows = Array.isArray(input.rows) ? input.rows : [];
    if (!rows.length) throw err("VALIDATION", "The file has no teacher rows.");
    if (rows.length > 2000) throw err("VALIDATION", "Import at most 2000 teachers per file.");
    var key = input.apply && input.idempotencyKey ? String(input.idempotencyKey).slice(0, 100) : null;
    if (key && ctx.state.idem[key]) return clone(ctx.state.idem[key]);

    var plan = function (cm) {
      var seenId = {}, seenEmail = {}, out = { added: [], updated: [], unchanged: 0, errors: [], warnings: [], writes: [] };
      rows.forEach(function (row, i) {
        var line = +row.line || i + 2;
        var v = validateTeacher(row), id = v.rec.employeeId, problems = v.problems.slice();
        if (id && seenId[id]) problems.push("Employee ID listed more than once (first on line " + seenId[id] + ").");
        if (v.rec.email && seenEmail[v.rec.email] && seenEmail[v.rec.email].id !== id) problems.push("Gmail listed for another teacher on line " + seenEmail[v.rec.email].line + ".");
        var owner = v.rec.email && teacherEmailOwner(cm, v.rec.email, id);
        if (owner && !rows.some(function (x) { return CM.normId(x.employeeId) === owner; })) problems.push("Gmail is already on a masterlist for " + owner + ".");
        if (id && !seenId[id]) seenId[id] = line;
        if (v.rec.email && !seenEmail[v.rec.email]) seenEmail[v.rec.email] = { id: id, line: line };
        if (problems.length) { out.errors.push({ line: line, studentId: id || "—", problems: problems }); return; }
        var cur = cm.teachers[id], name = CM.teacherFullName(v.rec);
        if (!cur) { out.added.push({ line: line, studentId: id, fullName: name }); out.writes.push({ rec: v.rec, cur: null }); return; }
        var changed = tChanged(cur, v.rec);
        if (!changed.length) { out.unchanged++; return; }
        if (cur.status === "active" && v.rec.status !== "active") out.warnings.push(id + " will no longer be able to sign in to the Teacher Portal.");
        out.updated.push({ line: line, studentId: id, fullName: name, fields: changed });
        out.writes.push({ rec: v.rec, cur: cur });
      });
      return out;
    };

    var fileName = str(input.fileName, 150) || "teachers.csv";
    if (!input.apply) {
      var p = plan(CM.load());
      audit(ctx.state, ctx.me, "teachers.preview", fileName + " · " + p.added.length + " new, " + p.updated.length + " updated, " + p.errors.length + " errors");
      delete p.writes; p.applied = false;
      return p;
    }
    var result = CM.mutate(function (cm) {
      var p2 = plan(cm);
      if (!p2.writes.length) throw err("NOTHING_TO_IMPORT", p2.errors.length ? "Every row has a problem, so nothing was imported." : "Every row already matches the teacher masterlist. Nothing to import.");
      var t = iso(now());
      p2.writes.forEach(function (w) {
        cm.teachers[w.rec.employeeId] = Object.assign({}, w.rec, { version: w.cur ? w.cur.version + 1 : 1, updatedAt: t, updatedBy: ctx.me + " (import)" });
      });
      delete p2.writes; p2.applied = true;
      return p2;
    });
    audit(ctx.state, ctx.me, "teachers.import", fileName + " · " + result.added.length + " added, " + result.updated.length + " updated, " + result.errors.length + " skipped");
    if (key) ctx.state.idem[key] = clone(result);
    return result;
  });

  A.exportTeachers = guard(function (ctx) {
    var cm = CM.load();
    var rows = Object.keys(cm.teachers).sort().map(function (k) {
      var t = cm.teachers[k];
      return [t.employeeId, t.honorific, t.lastName, t.firstName, t.title, t.department, t.status, t.email];
    });
    audit(ctx.state, ctx.me, "teachers.export", rows.length + " teachers");
    return { fileName: "teacher-masterlist-" + iso(now()).slice(0, 10) + ".csv", csv: CM.toCsv(acfg.teacherCsvColumns.slice(0, 8), rows) };
  });

  /* Staged masterlist imports run only on the live database (server-side
     validation and an audited batch history cannot be simulated honestly). */
  ["importPreview", "importCommit", "importCancel", "listImports", "getImport",
   "listColumnTemplates", "saveColumnTemplate", "deleteColumnTemplate"].forEach(function (name) {
    A[name] = function () {
      return Promise.reject(new ExamApp.ApiError("NOT_AVAILABLE", "Masterlist imports need the live database."));
    };
  });

  ["listAcademicAssignments", "saveAcademicAssignment", "setAcademicAssignmentStatus",
   "retryAcademicProvisioning", "previewAcademicAssignments", "importAcademicAssignments"].forEach(function (name) {
    A[name] = function () {
      return Promise.reject(new ExamApp.ApiError("NOT_AVAILABLE", "Academic assignment provisioning requires the live database."));
    };
  });

  ["listAppeals", "getAppealFilters", "getAppeal", "getAppealRecords", "respondAppeal", "investigateAppeal", "assignAppeal",
   "uploadAppealFile", "getAppealFile", "listAppealCategories", "saveAppealCategory",
   "listRelatedAppeals", "dismissRelatedAppeals", "saveAppealMonitor", "listAppealIncidents", "getAppealIncident",
   "saveAppealIncident", "linkAppealIncident", "replyAppealIncident", "getAppealRelated", "getAppealSections", "getAppealReport",
   "listViolations", "getViolationSummary", "getStudentViolationHistory", "reviewViolation", "logViolationReport", "getAppealViolations"].forEach(function (name) {
    A[name] = function () {
      return Promise.reject(new ExamApp.ApiError("NOT_AVAILABLE", "Appeal Management requires the live database."));
    };
  });

  ["addAdmin", "setAdminActive", "listAllClasses", "listAllExams", "getLiveMonitoring", "getSecurityOverview",
   "listIncidents", "getSystemHealth", "getReports"].forEach(function (name) {
    A[name] = function () {
      return Promise.reject(new ExamApp.ApiError("NOT_AVAILABLE", "This Central Management module requires the live database."));
    };
  });

  A.listExamReviews = function () {
    return Promise.reject(new ExamApp.ApiError("NOT_AVAILABLE", "Examination review requires the live database."));
  };
  A.decideExam = function () {
    return Promise.reject(new ExamApp.ApiError("NOT_AVAILABLE", "Examination review requires the live database."));
  };

  ExamApp.adminApi.registerAdapter("mock", A);

  /* Dev-panel helpers (mock only). */
})(window.ExamApp);
