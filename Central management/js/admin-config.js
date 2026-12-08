/* ==========================================================================
   CENTRAL MANAGEMENT (Super Admin) — configuration.
   The Super Admin adapter mode is separate from the student/teacher mode.
   Everything admin-specific lives in ExamApp.adminConfig.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  ExamApp.adminConfig = Object.freeze({
    mode: "live",

    /* Separate from the student and teacher sessions. */
    sessionKey: "icct-exam.admin-session",

    /* Shared assets, relative to a page in "Central management/". */
    imageBase: "../teacher%20access/student%20access/img/",

    routes: Object.freeze({
      signIn: "main.html",
      dashboard: "dashboard.html",
      masterlist: "masterlist.html",              // masterlist.html?q=<search>&id=<studentId>
      teachers: "teachers.html",                  // teachers.html?q=<search>&id=<employeeId>
      classMasterlists: "class-masterlists.html",
      activity: "activity.html",
    }),

    /* Super Admins sign in with their Gmail and a password they create. */
    passwordMinLength: 12,

    pageSize: 25,
    importMaxRows: 5000,
    importMaxBytes: 2 * 1024 * 1024,

    /* CSV columns for the central masterlist (import + export + template). */
    csvColumns: Object.freeze(["student_id", "last_name", "first_name", "program", "year_level", "section", "status", "gmail"]),
    /* CSV columns for the teacher masterlist. */
    teacherCsvColumns: Object.freeze(["employee_id", "honorific", "last_name", "first_name", "title", "department", "status", "gmail"]),
  });
})(window.ExamApp);
