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
      imports: "imports.html",                    // imports.html?kind=student|teacher&batch=<batchId>
      academic: "academic.html",
      classMasterlists: "class-masterlists.html",
      activity: "activity.html",
      requests: "appeals.html",                   // appeals.html?view=<list>&ref=<reference>
      // Operations modules (js/pages/operations.js, 20261227)
      admins: "admin-roles.html",
      classes: "class-management.html",
      exams: "exam-control.html",
      monitoring: "live-monitoring.html",
      security: "security-center.html",
      incidents: "incident-center.html",
      health: "system-health.html",
      backups: "backup-recovery.html",
      settings: "system-configuration.html",
      reports: "reports-analytics.html",
    }),

    /* Super Admins sign in with their Gmail and a password they create. */
    passwordMinLength: 12,

    pageSize: 25,
    /* Masterlist imports (the database enforces the same row limits). */
    importMaxRows: 5000,
    importMaxTeacherRows: 2000,
    importMaxBytes: 5 * 1024 * 1024,              // CSV or XLSX file size
    importMaxUnzippedBytes: 40 * 1024 * 1024,     // XLSX: total size after unzipping (zip-bomb guard)
    importAccept: ".csv,.xlsx",

    /* Export columns (same order as admin_export_students / admin_export_teachers). */
    csvColumns: Object.freeze(["student_id", "last_name", "first_name", "program", "year_level", "section", "status", "email",
                               "middle_name", "department", "academic_year", "semester"]),
    teacherCsvColumns: Object.freeze(["employee_id", "honorific", "last_name", "first_name", "title", "department", "status", "email",
                                      "middle_name"]),
  });
})(window.ExamApp);
