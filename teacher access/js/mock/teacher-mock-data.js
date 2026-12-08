/* ==========================================================================
   ⚠ MOCK DATA — FICTIONAL SEED FOR THE TEACHER PORTAL MOCK ADAPTER ONLY.

   Stands in for records the institutional backend would own: teacher
   accounts, OFFICIAL subject assignments, classes, enrollments, schedules,
   examinations, announcements, notifications and the activity (audit) log.
   None of these people are real. Nothing here is a database or schema.

   Integration with the Student Portal mock:
     • Class "cls-engmath-101" and its examinations use the SAME IDs as the
       student demo class (js/classroom/classroom-demo-data.js), so the live
       backend can serve both portals from one record. In mock mode the two
       portals keep separate browser stores; nothing is synchronised.
     • Students 24-10001 … 24-10006 are the fictional masterlist students
       (js/mock/masterlist.js). Only directory fields are copied here.

   Times are offsets in hours from the START OF TODAY (local time).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  if (ExamApp.config.mode !== "mock") return;

  /* ---- teachers --------------------------------------------------------- */
  var teachers = [
    { employeeId: "T-2026-0001", fullName: "Engr. Ramon Villareal", title: "Instructor II",
      department: "Department of Mathematics and Physical Sciences (mock)", email: "ramon.villareal.mock@gmail.com", status: "active",
      permissions: { createClass: false, archiveClass: true, publishWithoutApproval: false, releaseResults: true,
        generateExamCodes: true, uploadFiles: true, viewStudentContact: false } },
    { employeeId: "T-2026-0002", fullName: "Engr. Clarissa Domingo", title: "Assistant Professor I",
      department: "Department of Electrical Engineering (mock)", email: "clarissa.domingo.mock@gmail.com", status: "active",
      permissions: { createClass: true, archiveClass: true, publishWithoutApproval: true, releaseResults: true,
        generateExamCodes: true, uploadFiles: true, viewStudentContact: false } },
    { employeeId: "T-2026-0003", fullName: "Engr. Noel Tan", title: "Instructor I",
      department: "Department of Civil Engineering (mock)", email: "noel.tan.mock@gmail.com", status: "inactive",
      permissions: {} },
  ];

  /* ---- subjects (institutional catalogue) -------------------------------- */
  var subjects = [
    { id: "sub-engmath-101", code: "ENGMATH-101", title: "Engineering Mathematics", units: 3,
      description: "Limits, derivatives and integrals with engineering applications." },
    { id: "sub-emech-201", code: "EMECH-201", title: "Engineering Mechanics (Statics)", units: 3,
      description: "Force systems, equilibrium of particles and rigid bodies, trusses and friction." },
    { id: "sub-ee-301", code: "EE-301", title: "Electrical Circuits 2", units: 4,
      description: "AC circuit analysis, phasors, power and three-phase systems." },
    { id: "sub-draw-102", code: "ENGDRAW-102", title: "Computer-Aided Drafting", units: 2,
      description: "Technical drawing standards and CAD fundamentals." },   // assigned to nobody (isolation tests)
  ];

  /* OFFICIAL assignments — created by an authorized institutional process
     (registrar / dean). Teachers can read them, never create them. */
  var assignments = [
    { teacherId: "T-2026-0001", subjectId: "sub-engmath-101", assignedBy: "Office of the Registrar (simulated)", assignedH: -40 * 24 },
    { teacherId: "T-2026-0001", subjectId: "sub-emech-201",   assignedBy: "Office of the Registrar (simulated)", assignedH: -40 * 24 },
    { teacherId: "T-2026-0002", subjectId: "sub-ee-301",      assignedBy: "Office of the Registrar (simulated)", assignedH: -40 * 24 },
    { teacherId: "T-2026-0002", subjectId: "sub-engmath-101", assignedBy: "Office of the Registrar (simulated)", assignedH: -38 * 24 },
  ];

  /* ---- classes (sections) ------------------------------------------------- */
  var classes = [
    { id: "cls-engmath-101", subjectId: "sub-engmath-101", teacherId: "T-2026-0001", section: "BSCOE - 2A",
      status: "active", availability: "open", demoShared: true,
      description: "Demonstration classroom shared with the Student Portal demo class." },
    { id: "cls-engmath-ce2b", subjectId: "sub-engmath-101", teacherId: "T-2026-0001", section: "BSCE - 2B",
      status: "active", availability: "open", description: "Calculus for civil engineering students." },
    { id: "cls-emech-ce3a", subjectId: "sub-emech-201", teacherId: "T-2026-0001", section: "BSCE - 3A",
      status: "active", availability: "open", description: "Statics lecture section." },
    { id: "cls-engmath-ce1c", subjectId: "sub-engmath-101", teacherId: "T-2026-0001", section: "BSCE - 1C",
      status: "archived", availability: "closed", description: "Previous term section (archived)." },
    { id: "cls-ee301-ee4b", subjectId: "sub-ee-301", teacherId: "T-2026-0002", section: "BSEE - 4B",
      status: "active", availability: "open", description: "Circuits 2 lecture and laboratory." },
    { id: "cls-engmath-me1a", subjectId: "sub-engmath-101", teacherId: "T-2026-0002", section: "BSME - 1A",
      status: "active", availability: "open", description: "Calculus for mechanical engineering students." },
  ];

  /* ---- student directory (fictional) --------------------------------------
     [studentNo, "Last, First", program, yearLevel, enrollmentStatus]
     Directory fields ONLY. No passwords, tokens, recovery e-mails,
     biometric data or identity documents exist anywhere in this mock.  */
  var CE = "BS Civil Engineering", COE = "BS Computer Engineering", EE = "BS Electrical Engineering", ME = "BS Mechanical Engineering";
  var roster = {
    "cls-engmath-101": [
      ["24-10002", "Santos, Maria", COE, 2, "enrolled"],
      ["24-20001", "Alvarez, Bianca", COE, 2, "enrolled"], ["24-20002", "Castillo, Mark", COE, 2, "enrolled"],
      ["24-20003", "De Leon, Joanna", COE, 2, "enrolled"], ["24-20004", "Fernandez, Rafael", COE, 2, "enrolled"],
      ["24-20005", "Gonzaga, Patricia", COE, 2, "enrolled"], ["24-20006", "Hernandez, Luis", COE, 2, "enrolled"],
      ["24-20007", "Ignacio, Camille", COE, 2, "enrolled"], ["24-20008", "Lopez, Daniel", COE, 2, "enrolled"],
      ["24-20009", "Navarro, Erika", COE, 2, "enrolled"], ["24-20010", "Ocampo, Joshua", COE, 2, "enrolled"],
      ["24-20011", "Pascual, Alyssa", COE, 2, "enrolled"], ["24-20012", "Ramos, Gabriel", COE, 2, "enrolled"],
      ["24-20013", "Salazar, Nicole", COE, 2, "enrolled"], ["24-20014", "Torres, Miguel", COE, 2, "dropped"],
      ["24-20015", "Villanueva, Sofia", COE, 2, "enrolled"],
    ],
    "cls-engmath-ce2b": [
      ["24-10006", "Mendoza, Liza", CE, 2, "inactive"],
      ["24-20101", "Aquino, Carlo", CE, 2, "enrolled"], ["24-20102", "Bernardo, Trisha", CE, 2, "enrolled"],
      ["24-20103", "Cruz, Adrian", CE, 2, "enrolled"], ["24-20104", "Dizon, Kaye", CE, 2, "enrolled"],
      ["24-20105", "Estrada, Paulo", CE, 2, "enrolled"], ["24-20106", "Flores, Jasmine", CE, 2, "enrolled"],
      ["24-20107", "Galang, Nico", CE, 2, "enrolled"], ["24-20108", "Herrera, Mae", CE, 2, "enrolled"],
    ],
    "cls-emech-ce3a": [
      ["24-10001", "Dela Cruz, Juan", CE, 3, "enrolled"],
      ["24-20201", "Javier, Ella", CE, 3, "enrolled"], ["24-20202", "Lacson, Rico", CE, 3, "enrolled"],
      ["24-20203", "Manalo, Grace", CE, 3, "enrolled"], ["24-20204", "Natividad, Jon", CE, 3, "enrolled"],
      ["24-20205", "Orteza, Bea", CE, 3, "enrolled"], ["24-20206", "Padilla, Ivan", CE, 3, "enrolled"],
    ],
    "cls-engmath-ce1c": [
      ["24-20301", "Quinto, Lara", CE, 1, "completed"], ["24-20302", "Rivera, Sam", CE, 1, "completed"],
    ],
    "cls-ee301-ee4b": [
      ["24-10003", "Reyes, Paolo", EE, 4, "enrolled"],
      ["24-20401", "Santiago, Hana", EE, 4, "enrolled"], ["24-20402", "Tolentino, Marco", EE, 4, "enrolled"],
      ["24-20403", "Umali, Rina", EE, 4, "enrolled"], ["24-20404", "Valdez, Enzo", EE, 4, "enrolled"],
      ["24-20405", "Yap, Clarice", EE, 4, "enrolled"],
    ],
    "cls-engmath-me1a": [
      ["24-10004", "Garcia, Andrea", ME, 1, "enrolled"],
      ["24-20501", "Abad, Leo", ME, 1, "enrolled"], ["24-20502", "Bautista, Iris", ME, 1, "enrolled"],
      ["24-20503", "Corpuz, Dan", ME, 1, "enrolled"], ["24-20504", "Domingo, Kim", ME, 1, "enrolled"],
    ],
  };

  /* ---- class meeting schedules (days: 0 = Sunday … 6 = Saturday) -------- */
  var schedules = [
    { id: "sch-001", classId: "cls-engmath-101",  days: [1, 3], start: "09:00", end: "10:30", mode: "online", location: "Virtual Room ENG-V1" },
    { id: "sch-002", classId: "cls-engmath-ce2b", days: [2, 4], start: "13:00", end: "14:30", mode: "room",   location: "ENG 204" },
    { id: "sch-003", classId: "cls-emech-ce3a",   days: [1, 3], start: "13:00", end: "14:30", mode: "room",   location: "ENG 301" },
    { id: "sch-004", classId: "cls-ee301-ee4b",   days: [2, 5], start: "08:00", end: "09:30", mode: "room",   location: "EE Laboratory 2" },
    { id: "sch-005", classId: "cls-engmath-me1a", days: [1, 3], start: "10:30", end: "12:00", mode: "room",   location: "ENG 105" },
  ];

  /* ---- examinations (teacher-side records) --------------------------------
     status: draft → pending (submitted for approval) → approved → published → archived
             pending → returned (approval rejected; back to the teacher)       */
  var exams = [
    { id: "exm-t-emech-prelim", classId: "cls-emech-ce3a", title: "Prelim Examination — Force Systems", type: "Prelim Examination",
      examType: "mixed", status: "pending", requiresApproval: true, availableH: 6 * 24 + 8, deadlineH: 6 * 24 + 17,
      durationMinutes: 90, attemptsAllowed: 1, questionCount: 25, totalPoints: 100, submittedH: -20, updatedH: -20 },
    { id: "exm-t-emech-quiz1", classId: "cls-emech-ce3a", title: "Quiz 1 — Resultants", type: "Quiz",
      examType: "mcq", status: "draft", requiresApproval: false, availableH: 9 * 24 + 13, deadlineH: 9 * 24 + 15,
      durationMinutes: 30, attemptsAllowed: 1, questionCount: 8, totalPoints: 40, updatedH: -3 },
    { id: "exm-t-ce2b-midterm", classId: "cls-engmath-ce2b", title: "Midterm Examination — Integration", type: "Midterm Examination",
      examType: "mixed", status: "approved", requiresApproval: true, availableH: 4 * 24 + 13, deadlineH: 4 * 24 + 16,
      durationMinutes: 120, attemptsAllowed: 1, questionCount: 30, totalPoints: 100, submittedH: -72, decidedH: -30, updatedH: -30 },
    { id: "exm-t-ce2b-quiz2", classId: "cls-engmath-ce2b", title: "Quiz 2 — Applications of Derivatives", type: "Quiz",
      examType: "mixed", status: "returned", requiresApproval: true, availableH: 2 * 24 + 13, deadlineH: 2 * 24 + 15,
      durationMinutes: 45, attemptsAllowed: 1, questionCount: 10, totalPoints: 50, submittedH: -30, decidedH: -5, updatedH: -5,
      reviewNote: "Items 4 and 7 have no answer key. Add keys and resubmit." },
    { id: "exm-t-ce1c-final", classId: "cls-engmath-ce1c", title: "Final Examination (previous term)", type: "Final Examination",
      examType: "mixed", status: "archived", requiresApproval: true, availableH: -120 * 24, deadlineH: -119 * 24,
      durationMinutes: 150, attemptsAllowed: 1, questionCount: 40, totalPoints: 100, updatedH: -100 * 24 },
    { id: "exm-t-ee-midterm", classId: "cls-ee301-ee4b", title: "Midterm Examination — AC Power", type: "Midterm Examination",
      examType: "mixed", status: "published", requiresApproval: true, availableH: 2 * 24 + 8, deadlineH: 2 * 24 + 12,
      durationMinutes: 120, attemptsAllowed: 1, questionCount: 20, totalPoints: 100, submittedH: -96, decidedH: -50, updatedH: -48 },
    { id: "exm-t-me1a-quiz", classId: "cls-engmath-me1a", title: "Quiz 1 — Limits", type: "Quiz",
      examType: "identification", status: "pending", requiresApproval: true, availableH: 3 * 24 + 10, deadlineH: 3 * 24 + 11,
      durationMinutes: 30, attemptsAllowed: 1, questionCount: 10, totalPoints: 20, submittedH: -8, updatedH: -8 },
  ];

  /* ---- announcements ------------------------------------------------------ */
  var announcements = [
    { id: "ann-001", classId: "cls-engmath-101", title: "Midterm Examination is now open", status: "published", pinned: true,
      publishH: -6, body: "The Midterm Examination on Integration is open until the deadline shown in Classwork." },
    { id: "ann-002", classId: "cls-engmath-101", title: "Consultation hours this week", status: "published", pinned: false,
      publishH: -20, body: "Online consultation is open Tuesday and Thursday, 1:00–3:00 PM." },
    { id: "ann-003", classId: "cls-emech-ce3a", title: "Prelim coverage and reviewer", status: "scheduled", pinned: false,
      publishH: 24 + 8, body: "The Prelim covers force systems and resultants. A reviewer is attached." },
    { id: "ann-004", classId: "cls-engmath-ce2b", title: "Quiz 2 moved", status: "draft", pinned: false,
      publishH: null, body: "Quiz 2 will open after the corrected version is approved." },
    { id: "ann-005", classId: "cls-ee301-ee4b", title: "Laboratory safety briefing", status: "published", pinned: true,
      publishH: -30, body: "Attendance at the safety briefing is required before the next laboratory session." },
  ];

  /* ---- notifications (per teacher) ---------------------------------------- */
  var notifications = [
    { teacherId: "T-2026-0001", type: "approval", priority: "high", title: "Examination returned: Quiz 2 — Applications of Derivatives",
      body: "The department returned this examination: items 4 and 7 have no answer key.", examId: "exm-t-ce2b-quiz2", atH: -5, read: false },
    { teacherId: "T-2026-0001", type: "submission", priority: "normal", title: "3 new submissions: Midterm Examination — Integration",
      body: "BSCOE - 2A · submissions are waiting in Grades.", classId: "cls-engmath-101", atH: -2, read: false },
    { teacherId: "T-2026-0001", type: "approval", priority: "normal", title: "Examination approved: Midterm Examination — Integration (BSCE - 2B)",
      body: "Approved by the department. You can publish it when ready.", examId: "exm-t-ce2b-midterm", atH: -30, read: true },
    { teacherId: "T-2026-0001", type: "admin", priority: "high", title: "Institutional notice: midterm examination period",
      body: "Midterm examinations run from tomorrow for five days across all engineering programs (simulated notice).", atH: -26, read: false },
    { teacherId: "T-2026-0001", type: "announcement", priority: "normal", title: "Announcement read by 11 of 15 students",
      body: "\"Midterm Examination is now open\" · BSCOE - 2A", classId: "cls-engmath-101", atH: -1, read: true },
    { teacherId: "T-2026-0002", type: "approval", priority: "normal", title: "Examination approved: Midterm Examination — AC Power",
      body: "Approved by the department.", examId: "exm-t-ee-midterm", atH: -50, read: true },
    { teacherId: "T-2026-0002", type: "schedule", priority: "normal", title: "Schedule confirmed: EE-301 · BSEE - 4B",
      body: "Tue & Fri · 8:00–9:30 AM · EE Laboratory 2", classId: "cls-ee301-ee4b", atH: -72, read: true },
  ];

  /* ---- activity (audit) log ------------------------------------------------- */
  var activity = [
    { actor: "T-2026-0001", action: "exam.submit",        target: "Prelim Examination — Force Systems",  result: "success", atH: -20 },
    { actor: "T-2026-0001", action: "exam.edit",          target: "Quiz 1 — Resultants (8 questions)",   result: "success", atH: -3 },
    { actor: "T-2026-0001", action: "announcement.publish", target: "Midterm Examination is now open",     result: "success", atH: -6 },
    { actor: "T-2026-0001", action: "schedule.update",    target: "ENGMATH-101 · BSCE - 2B",             result: "success", atH: -48 },
    { actor: "T-2026-0001", action: "exam.publish",       target: "Quiz 2 — Applications of Derivatives", result: "denied: approval required", atH: -29 },
    { actor: "T-2026-0002", action: "exam.publish",       target: "Midterm Examination — AC Power",       result: "success", atH: -48 },
  ];

  /* ---- teacher appeals (reviewed by the future Super Admin portal) -------- */
  var appeals = [
    { reference: "TAP-7KD2QX", teacherId: "T-2026-0001", category: "enrollment", subjectId: "sub-engmath-101", classId: "cls-engmath-ce2b",
      description: "Student 24-10006 appears in BSCE - 2B but is marked inactive by the registrar. Please confirm the enrollment status.",
      attachmentName: null, status: "info-requested", submittedH: -50, updatedH: -10,
      adminResponse: "Please attach the class list you received from the department so we can compare records.",
      history: [
        { atH: -50, status: "submitted", by: "You", note: "Appeal submitted." },
        { atH: -30, status: "under-review", by: "Administrator (simulated)", note: "Assigned for review." },
        { atH: -10, status: "info-requested", by: "Administrator (simulated)", note: "Please attach the class list you received from the department so we can compare records." },
      ] },
    { reference: "TAP-3MW8RT", teacherId: "T-2026-0001", category: "permission", subjectId: null, classId: null,
      description: "Requesting permission to create an additional laboratory section for EMECH-201.",
      attachmentName: null, status: "rejected", submittedH: -9 * 24, updatedH: -6 * 24,
      adminResponse: "Additional sections are created by the department chair this term. No change to your permissions.",
      history: [
        { atH: -9 * 24, status: "submitted", by: "You", note: "Appeal submitted." },
        { atH: -6 * 24, status: "rejected", by: "Administrator (simulated)", note: "Additional sections are created by the department chair this term." },
      ] },
    { reference: "TAP-9PL4VN", teacherId: "T-2026-0002", category: "technical", subjectId: null, classId: null,
      description: "Upload Center times out for large PDF files.", attachmentName: null, status: "under-review",
      submittedH: -20, updatedH: -18, adminResponse: null,
      history: [
        { atH: -20, status: "submitted", by: "You", note: "Appeal submitted." },
        { atH: -18, status: "under-review", by: "Administrator (simulated)", note: "Assigned for review." },
      ] },
  ];

  ExamApp.mockTeacherData = Object.freeze({
    appeals: appeals,
    teachers: teachers,
    subjects: subjects,
    assignments: assignments,
    classes: classes,
    roster: roster,
    schedules: schedules,
    exams: exams,
    announcements: announcements,
    notifications: notifications,
    activity: activity,
  });
})(window.ExamApp);
