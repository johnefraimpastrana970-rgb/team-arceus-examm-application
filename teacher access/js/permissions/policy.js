/* ==========================================================================
   TEACHER ACCESS — permission policy (RBAC + subject-based access).

   ONE definition of what each teacher action requires, shared by:
     • the mock server (teacher-mock.js) — where it is ENFORCED in mock mode
     • the pages — where it only HIDES or DISABLES controls

   The live backend must enforce the same rules on every request. Hiding a
   button is never access control.

   Every protected operation is checked in this order (server side):
     1. authenticated identity        (session token → teacher; never an ID from the browser)
     2. active teacher account        (status === "active")
     3. official subject assignment   (institutional assignment record)
     4. class ownership/authorization (class.teacherId === teacher)
     5. action permission             (flags granted by the institution)
     6. resource-level access         (the specific exam / file / grade)
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ROLE = "teacher";

  /* Institutional permission flags. Assigned by an authorized process
     (registrar / dean / Super Admin), never by the teacher. */
  var FLAGS = Object.freeze({
    createClass:            "Create classes or sections",
    archiveClass:           "Archive classes",
    publishWithoutApproval: "Publish examinations without approval",
    releaseResults:         "Release examination results",
    generateExamCodes:      "Generate examination codes",
    uploadFiles:            "Upload examination files",
    viewStudentContact:     "View student contact numbers",
  });

  /* action → { scope, flag? }
     scope: "account" (own data), "subject", "class" or "exam" — the resource
     the server must resolve and authorize before acting.                    */
  var ACTIONS = Object.freeze({
    "dashboard.view":        { scope: "account" },
    "subject.view":          { scope: "subject" },
    "class.view":            { scope: "class" },
    "class.create":          { scope: "subject", flag: "createClass" },
    "class.update":          { scope: "class" },
    "class.archive":         { scope: "class", flag: "archiveClass" },
    "schedule.manage":       { scope: "class" },
    "exam.view":             { scope: "exam" },
    "exam.edit":             { scope: "exam" },
    "exam.submit":           { scope: "exam" },
    "exam.publish":          { scope: "exam" },
    "exam.publishDirect":    { scope: "exam", flag: "publishWithoutApproval" },
    "exam.code":             { scope: "exam", flag: "generateExamCodes" },
    "upload.manage":         { scope: "exam", flag: "uploadFiles" },
    "announcement.manage":   { scope: "class" },
    "student.view":          { scope: "class" },
    "grade.edit":            { scope: "exam" },
    "grade.release":         { scope: "exam", flag: "releaseResults" },
    "report.view":           { scope: "subject" },
    "appeal.manage":         { scope: "account" },
    "appeal.review":         { scope: "class" },         // assigned student appeals; never one the Super Admin handles
    "notification.view":     { scope: "account" },
    "activity.view":         { scope: "account" },
  });

  /* Student fields a teacher may ever receive (data minimisation). The
     server builds student records from this list only. Passwords, hashes,
     tokens, recovery e-mails, biometric data, identity documents and
     security settings are never part of a teacher-facing record. */
  var STUDENT_FIELDS = Object.freeze(["studentNo", "fullName", "gmail", "section", "program", "yearLevel", "enrollmentStatus"]);
  var STUDENT_FIELDS_WITH_CONTACT = Object.freeze(STUDENT_FIELDS.concat(["phone"]));

  /* UI-side check (display only). The server re-checks every request. */
  function can(profile, action) {
    var a = ACTIONS[action];
    if (!a || !profile || profile.role !== ROLE || profile.status !== "active") return false;
    return !a.flag || !!(profile.permissions && profile.permissions[a.flag]);
  }

  ExamApp.teacherPolicy = Object.freeze({
    ROLE: ROLE,
    FLAGS: FLAGS,
    ACTIONS: ACTIONS,
    STUDENT_FIELDS: STUDENT_FIELDS,
    STUDENT_FIELDS_WITH_CONTACT: STUDENT_FIELDS_WITH_CONTACT,
    can: can,
  });
})(window.ExamApp);
