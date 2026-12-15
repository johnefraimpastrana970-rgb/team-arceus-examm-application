/* ==========================================================================
   TEACHER ACCESS — configuration (routes, session key, policy mirrors).

   Loaded AFTER the shared ../js/config.js. The shared config (mode, OTP
   policy, term) is reused as-is; nothing in it is changed. Everything that
   is teacher-specific lives here under ExamApp.teacherConfig.

   Layout: pages, css/ and js/ for the Teacher Portal live in
   "teacher access/". Shared styles come from "student access/css/" (inside
   this folder) and shared scripts from "../js/", so both portals look and
   behave the same.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  ExamApp.teacherConfig = Object.freeze({
    /* sessionStorage key for the signed-in TEACHER. Separate from the
       student key so the two portals never share a session. */
    sessionKey: "icct-exam.teacher-session",

    /* Shared assets (relative to a page in "teacher access/"). */
    imageBase: "student%20access/img/",

    routes: Object.freeze({
      signIn: "main.html",
      profile: "profile.html",
      dashboard: "dashboard.html",
      subjects: "subjects.html",             // subjects.html?id=<subjectId> for one subject
      classes: "classes.html",               // classes.html?id=<classId> for one class
      schedules: "schedules.html",
      exams: "exams.html",
      examEditor: "exam-editor.html",        // exam-editor.html?id=<examId>  (new exam: ?class=<classId>)
      examPreview: "exam-preview.html",      // exam-preview.html?id=<examId>
      examCodes: "exam-codes.html",          // exam-codes.html?exam=<examId>
      uploads: "uploads.html",
      announcements: "announcements.html",
      students: "students.html",
      grades: "grades.html",                 // grades.html?exam=<examId>
      reports: "reports.html",
      appeals: "appeals.html",
      notifications: "notifications.html",
      activity: "activity.html",
      examPosts: "exam-post.html",           // exam-post.html?id=<postId>  (new post: ?new=1&class=<classId>)
      monitoring: "exam-monitor.html",       // live: own examinations open now + attempts in progress
    }),

    /* Pages that exist. Shell links to anything else are disabled. */
    builtPages: Object.freeze(["dashboard", "profile", "notifications", "subjects", "classes", "schedules", "students",
      "announcements", "exams", "monitoring", "examPosts", "uploads", "grades", "reports", "appeals", "activity"]),

    /* Dashboard windows. The SERVER computes every figure; these only
       tell it which window to use. */
    dashboard: Object.freeze({
      upcomingExamDays: 14,
      scheduleDays: 7,
      listLimit: 5,
    }),

    /* Examination rules mirrored for feedback (the server enforces them). */
    exams: Object.freeze({
      /* No examination type needs department approval (removed 2026-12-15):
         every type is ready on submission and the teacher publishes it. */
      approvalTypes: Object.freeze([]),
      types: Object.freeze(["Quiz", "Practice Test", "Prelim Examination", "Midterm Examination", "Final Examination", "Special Examination"]),
      formats: Object.freeze({ mcq: "Multiple Choice", tf: "True or False", identification: "Identification",
        enumeration: "Enumeration", essay: "Essay", math: "Math Solution", mixed: "Mixed Examination" }),
      questionTypes: Object.freeze({ mcq: "Multiple Choice", tf: "True or False", identification: "Identification",
        enumeration: "Enumeration", essay: "Essay", math: "Math solution" }),
      /* Math subjects (requested 2026-12-16): questions are multiple choice or
         a typed answer only. "Math solution" stays readable in older exams but
         is no longer offered for new questions. */
      mathQuestionTypes: Object.freeze(["mcq", "identification"]),
      mathTypeLabels: Object.freeze({ mcq: "Multiple Choice", identification: "Typed answer", mixed: "Multiple choice + typed answer" }),
      mathSymbols: Object.freeze(["²", "³", "√", "π", "θ", "°", "±", "×", "÷", "≤", "≥", "≠", "∞", "Δ", "Σ", "∫", "^", "/"]),

      /* One assessment engine, two kinds. The kind follows the type (server-
         derived): quizzes are opened from the class; formal examinations may
         require an examination code. A code never
         replaces sign-in or the enrollment check. */
      quizTypes: Object.freeze(["Quiz", "Practice Test"]),
      practiceTypes: Object.freeze(["Practice Test"]),     // not counted toward the grade
      levels: Object.freeze(["1st year", "2nd year", "3rd year", "4th year", "5th year"]),
      gradingMethods: Object.freeze({
        final: "Final answer only",
        manual: "Teacher reviews the solution",
        partial: "Partial credit by steps",
      }),
      math: Object.freeze({
        modes: Object.freeze({ required: "Required", optional: "Optional", off: "Off" }),
        maxAnswers: 6,                       // expected answer + accepted variants
        maxRubric: 10,                       // partial-credit criteria per question
        maxTolerancePct: 50,
      }),
      infoLimits: Object.freeze({ about: 1000, description: 2000, objectives: 2000, topics: 20, subtopics: 40, topicLength: 80, aboutMin: 10 }),
      maxDurationMinutes: 300,
      maxAttempts: 5,
      draftAutosaveMs: 1500,                 // local recovery copy after the last change
    }),

    /* Examination joining codes (generated by the server with a CSPRNG). */
    examCodes: Object.freeze({
      length: 8,
      maxJoinFailures: 5,                    // per student per window before a temporary block
      joinWindowMinutes: 15,
    }),

    /* Upload policy. The server re-validates type (by content, not only the
       name), size and scans for malware where infrastructure supports it. */
    uploads: Object.freeze({
      accept: Object.freeze({
        "application/pdf": { ext: ["pdf"], label: "PDF" },
        "image/png": { ext: ["png"], label: "PNG image" },
        "image/jpeg": { ext: ["jpg", "jpeg"], label: "JPEG image" },
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: ["docx"], label: "Word document" },
      }),
      maxBytes: 20 * 1024 * 1024,            // live limit
      mockMaxBytes: 2 * 1024 * 1024,         // MOCK ONLY: browser storage is small
    }),

    /* Teacher appeals → future Super Admin portal. */
    appeals: Object.freeze({
      categories: Object.freeze({
        "subject-assignment": "Incorrect subject assignment",
        "enrollment": "Incorrect student enrollment",
        "exam-approval": "Examination approval issue",
        "schedule-conflict": "Schedule conflict",
        "permission": "Request for additional permissions",
        "technical": "Technical problem",
        "record-correction": "Academic record correction",
        "exam-irregularity": "Examination irregularity",
      }),
      statuses: Object.freeze({
        "submitted": "Submitted", "under-review": "Under Review", "info-requested": "Requires Additional Information",
        "approved": "Approved", "rejected": "Rejected", "resolved": "Resolved",
      }),
      descriptionMin: 20,
      descriptionMax: 2000,
    }),

    pageSize: 20,

    /* Employee IDs are assigned by Super Admin; keep existing T-YYYY-NNNN IDs valid. */
    employeeIdPattern: /^[A-Z0-9][A-Z0-9-]{3,19}$/,
    employeeIdFormatMessage: "Employee ID must be 4-20 letters, numbers or hyphens.",
  });
})(window.ExamApp);
