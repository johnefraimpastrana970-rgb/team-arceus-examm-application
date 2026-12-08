/* ==========================================================================
   ⚠ MOCK DATA — FICTIONAL STUDENT MASTERLIST FOR FRONTEND DEVELOPMENT ONLY.
   None of these records are real people. In production the masterlist
   lives on the server and is never shipped to the browser.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  ExamApp.mockMasterlist = Object.freeze([
    { studentId: "24-10001", firstName: "Juan",    lastName: "Dela Cruz", program: "BS Civil Engineering",       yearLevel: 3, section: "BSCE - 3A",  status: "enrolled", gclassEmail: "juan.delacruz.mock@gmail.com" },
    { studentId: "24-10002", firstName: "Maria",   lastName: "Santos",    program: "BS Computer Engineering",    yearLevel: 2, section: "BSCOE - 2A", status: "enrolled", gclassEmail: "maria.santos.mock@gmail.com" },
    { studentId: "24-10003", firstName: "Paolo",   lastName: "Reyes",     program: "BS Electrical Engineering",  yearLevel: 4, section: "BSEE - 4B",  status: "enrolled", gclassEmail: "paolo.reyes.mock@gmail.com" },
    { studentId: "24-10004", firstName: "Andrea",  lastName: "Garcia",    program: "BS Mechanical Engineering",  yearLevel: 1, section: "BSME - 1A",  status: "enrolled", gclassEmail: "andrea.garcia.mock@gmail.com" },
    { studentId: "24-10005", firstName: "Kevin",   lastName: "Bautista",  program: "BS Electronics Engineering", yearLevel: 3, section: "BSECE - 3A", status: "enrolled", gclassEmail: "kevin.bautista.mock@gmail.com" },
    { studentId: "24-10006", firstName: "Liza",    lastName: "Mendoza",   program: "BS Civil Engineering",       yearLevel: 2, section: "BSCE - 2B",  status: "inactive", gclassEmail: "liza.mendoza.mock@gmail.com" },
  ]);
})(window.ExamApp);
