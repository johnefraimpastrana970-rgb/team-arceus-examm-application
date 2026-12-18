/* ==========================================================================
   Access policy — the role-permission matrix of
   docs/security/access-control.md §4 as data, plus one check function.

   DENY BY DEFAULT: an unknown permission, an unknown role, a missing or
   inactive principal, or a scope that cannot be resolved → false.

   This mirrors what the SERVER must enforce. In the browser it only
   decides what to show; the server (or mock adapter) re-checks every
   request. Teacher-specific actions and institutional flags stay in
   teacher access/js/permissions/policy.js (teacherPolicy), unchanged:
   ask it through can(principal, "teacher:<action>").

   Scopes
     own          resource.ownerId === principal.id
     assigned     resource.assigned === true   (the server resolved the
                  enrolment / assignment / ownership link and said so)
     institution  any resource
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ROLES = Object.freeze(["student", "teacher", "super-admin"]);

  /* Which role may enter which environment (env key → role). */
  var ENVIRONMENT_ROLE = Object.freeze({ student: "student", teacher: "teacher", admin: "super-admin" });

  var S = "student", T = "teacher", A = "super-admin";
  function row(student, teacher, admin) {
    var r = {};
    if (student) r[S] = student;
    if (teacher) r[T] = teacher;
    if (admin) r[A] = admin;
    return Object.freeze(r);
  }

  /* permission → { role: scope }. A role that is absent is denied. */
  var MATRIX = Object.freeze({
    "dashboard.view":          row("own", "own", "institution"),
    "profile.view":            row("own", "own", "own"),
    "profile.edit":            row("own"),                                   // recovery contacts only
    "security.manage":         row("own", "own", "own"),
    "class.view":              row("assigned", "assigned", "institution"),
    "class.join":              row("own"),                                   // code validated by the server
    "class.create":            row(null, "assigned", "institution"),         // teacher: + createClass flag
    "class.archive":           row(null, "assigned", "institution"),         // teacher: + archiveClass flag
    "exam.view":               row("assigned", "own", "institution"),
    "exam.attempt.start":      row("own"),
    "exam.attempt.save":       row("own"),
    "exam.attempt.submit":     row("own"),
    "exam.create":             row(null, "assigned"),
    "exam.edit":               row(null, "own"),
    "exam.submit":             row(null, "own"),
    "exam.publish":            row(null, "own"),                             // formal exams need approval
    "exam.approve":            row(null, null, "institution"),
    "exam.code.generate":      row(null, "own"),                             // + generateExamCodes flag
    "upload.manage":           row(null, "own"),                             // + uploadFiles flag
    "result.view":             row("own", "assigned", "institution"),        // student: released only
    "grade.edit":              row(null, "own"),
    "result.release":          row(null, "own"),                             // + releaseResults flag
    "student.view":            row(null, "assigned", "institution"),
    "announcement.view":       row("assigned", "assigned", "institution"),
    "announcement.manage":     row(null, "own", "institution"),
    "appeal.submit":           row("own", "own"),
    "appeal.review":           row(null, "assigned", "institution"),         // teacher: answer, resolve unless escalated
    "appeal.escalate":         row(null, "assigned"),
    "appeal.decide":           row(null, null, "institution"),
    "masterlist.view":         row(null, null, "institution"),
    "masterlist.edit":         row(null, null, "institution"),
    "masterlist.import":       row(null, null, "institution"),
    "masterlist.export":       row(null, null, "institution"),
    "audit.view":              row(null, "own", "institution"),
    "environment.student":     row("own"),
    "environment.teacher":     row(null, "own"),
    "environment.admin":       row(null, null, "own"),
  });

  /* Normalised principal from a SERVER profile of one environment.
     Returns null when the profile does not have the shape that
     environment's server returns (→ deny). */
  function principalFrom(env, profile) {
    if (!profile || typeof profile !== "object") return null;
    if (env === "student") {
      if (!profile.studentId) return null;
      return { role: S, id: String(profile.studentId), status: profile.enrollmentStatus === "enrolled" ? "active" : "restricted" };
    }
    if (env === "teacher") {
      if (!profile.employeeId) return null;
      return { role: profile.role, id: String(profile.employeeId), status: profile.status, profile: profile };
    }
    if (env === "admin") {
      if (!profile.adminId) return null;
      return { role: profile.role, id: String(profile.adminId), status: "active" };   // the RPC refuses inactive admins
    }
    return null;
  }

  function scopeAllows(scope, principal, resource) {
    if (scope === "institution") return true;
    if (scope === "own") return !!resource && resource.ownerId != null && String(resource.ownerId) === principal.id;
    if (scope === "assigned") return !!resource && resource.assigned === true;
    return false;
  }

  /* can(principal, permission, resource?)
       • no resource  → "may this role ever do this?" (menus, environment entry)
       • resource     → scope must be satisfied
     "teacher:<action>" delegates to teacherPolicy (needs principal.profile). */
  function can(principal, permission, resource) {
    if (!principal || principal.status !== "active" || ROLES.indexOf(principal.role) === -1) return false;
    if (typeof permission !== "string") return false;

    if (permission.indexOf("teacher:") === 0) {
      var tp = ExamApp.teacherPolicy;
      return principal.role === T && !!tp && !!principal.profile && tp.can(principal.profile, permission.slice(8));
    }

    if (!Object.prototype.hasOwnProperty.call(MATRIX, permission)) return false;
    var scope = MATRIX[permission][principal.role];
    if (!scope) return false;
    if (resource === undefined) return true;
    return scopeAllows(scope, principal, resource);
  }

  function canEnter(env, profile) {
    var p = principalFrom(env, profile);
    return !!p && ENVIRONMENT_ROLE[env] === p.role && can(p, "environment." + env);
  }

  ExamApp.accessPolicy = Object.freeze({
    ROLES: ROLES,
    ENVIRONMENT_ROLE: ENVIRONMENT_ROLE,
    MATRIX: MATRIX,
    principalFrom: principalFrom,
    can: can,
    canEnter: canEnter,
  });
})((window.ExamApp = window.ExamApp || {}));
