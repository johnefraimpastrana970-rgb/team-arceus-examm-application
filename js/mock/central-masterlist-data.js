/* ==========================================================================
   ⚠ MOCK DATA — FICTIONAL CENTRAL MASTERLISTS (students + teachers).
   None of these records are real people. It seeds the shared mock store
   (js/shared/central-masterlist-store.js) the first time any portal opens
   it; after that the Super Admin portal ("Central management/") manages it.
   In production the masterlist lives on the server only.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var CE = "BS Civil Engineering", COE = "BS Computer Engineering", EE = "BS Electrical Engineering",
    ME = "BS Mechanical Engineering", ECE = "BS Electronics Engineering";

  /* [studentId, lastName, firstName, program, yearLevel, section, status] */
  var ROWS = [
    ["24-10001", "Dela Cruz", "Juan", CE, 3, "BSCE - 3A", "enrolled"],
    ["24-10002", "Santos", "Maria", COE, 2, "BSCOE - 2A", "enrolled"],
    ["24-10003", "Reyes", "Paolo", EE, 4, "BSEE - 4B", "enrolled"],
    ["24-10004", "Garcia", "Andrea", ME, 1, "BSME - 1A", "enrolled"],
    ["24-10005", "Bautista", "Kevin", ECE, 3, "BSECE - 3A", "enrolled"],
    ["24-10006", "Mendoza", "Liza", CE, 2, "BSCE - 2B", "inactive"],

    ["24-20001", "Alvarez", "Bianca", COE, 2, "BSCOE - 2A", "enrolled"], ["24-20002", "Castillo", "Mark", COE, 2, "BSCOE - 2A", "enrolled"],
    ["24-20003", "De Leon", "Joanna", COE, 2, "BSCOE - 2A", "enrolled"], ["24-20004", "Fernandez", "Rafael", COE, 2, "BSCOE - 2A", "enrolled"],
    ["24-20005", "Gonzaga", "Patricia", COE, 2, "BSCOE - 2A", "enrolled"], ["24-20006", "Hernandez", "Luis", COE, 2, "BSCOE - 2A", "enrolled"],
    ["24-20007", "Ignacio", "Camille", COE, 2, "BSCOE - 2A", "enrolled"], ["24-20008", "Lopez", "Daniel", COE, 2, "BSCOE - 2A", "enrolled"],
    ["24-20009", "Navarro", "Erika", COE, 2, "BSCOE - 2A", "enrolled"], ["24-20010", "Ocampo", "Joshua", COE, 2, "BSCOE - 2A", "enrolled"],
    ["24-20011", "Pascual", "Alyssa", COE, 2, "BSCOE - 2A", "enrolled"], ["24-20012", "Ramos", "Gabriel", COE, 2, "BSCOE - 2A", "enrolled"],
    ["24-20013", "Salazar", "Nicole", COE, 2, "BSCOE - 2A", "enrolled"], ["24-20014", "Torres", "Miguel", COE, 2, "BSCOE - 2A", "enrolled"],
    ["24-20015", "Villanueva", "Sofia", COE, 2, "BSCOE - 2A", "enrolled"],

    ["24-20101", "Aquino", "Carlo", CE, 2, "BSCE - 2B", "enrolled"], ["24-20102", "Bernardo", "Trisha", CE, 2, "BSCE - 2B", "enrolled"],
    ["24-20103", "Cruz", "Adrian", CE, 2, "BSCE - 2B", "enrolled"], ["24-20104", "Dizon", "Kaye", CE, 2, "BSCE - 2B", "enrolled"],
    ["24-20105", "Estrada", "Paulo", CE, 2, "BSCE - 2B", "enrolled"], ["24-20106", "Flores", "Jasmine", CE, 2, "BSCE - 2B", "enrolled"],
    ["24-20107", "Galang", "Nico", CE, 2, "BSCE - 2B", "enrolled"], ["24-20108", "Herrera", "Mae", CE, 2, "BSCE - 2B", "enrolled"],

    ["24-20201", "Javier", "Ella", CE, 3, "BSCE - 3A", "enrolled"], ["24-20202", "Lacson", "Rico", CE, 3, "BSCE - 3A", "enrolled"],
    ["24-20203", "Manalo", "Grace", CE, 3, "BSCE - 3A", "enrolled"], ["24-20204", "Natividad", "Jon", CE, 3, "BSCE - 3A", "enrolled"],
    ["24-20205", "Orteza", "Bea", CE, 3, "BSCE - 3A", "enrolled"], ["24-20206", "Padilla", "Ivan", CE, 3, "BSCE - 3A", "enrolled"],
    ["24-30001", "Robles", "Ana", CE, 3, "BSCE - 3A", "enrolled"],     // in no class yet (roster-upload demo)

    ["24-20301", "Quinto", "Lara", CE, 1, "BSCE - 1C", "enrolled"], ["24-20302", "Rivera", "Sam", CE, 1, "BSCE - 1C", "enrolled"],

    ["24-20401", "Santiago", "Hana", EE, 4, "BSEE - 4B", "enrolled"], ["24-20402", "Tolentino", "Marco", EE, 4, "BSEE - 4B", "enrolled"],
    ["24-20403", "Umali", "Rina", EE, 4, "BSEE - 4B", "enrolled"], ["24-20404", "Valdez", "Enzo", EE, 4, "BSEE - 4B", "enrolled"],
    ["24-20405", "Yap", "Clarice", EE, 4, "BSEE - 4B", "enrolled"],

    ["24-20501", "Abad", "Leo", ME, 1, "BSME - 1A", "enrolled"], ["24-20502", "Bautista", "Iris", ME, 1, "BSME - 1A", "enrolled"],
    ["24-20503", "Corpuz", "Dan", ME, 1, "BSME - 1A", "enrolled"], ["24-20504", "Domingo", "Kim", ME, 1, "BSME - 1A", "enrolled"],
  ];

  /* Same fictional Gmail pattern the other mocks use (first.last.mock@gmail.com). */
  function gmail(first, last) { return (first + "." + last).toLowerCase().replace(/[^a-z.]/g, "") + ".mock@gmail.com"; }

  ExamApp.mockCentralMasterlistSeed = Object.freeze(ROWS.map(function (r) {
    return Object.freeze({ studentId: r[0], lastName: r[1], firstName: r[2], program: r[3], yearLevel: r[4],
      section: r[5], status: r[6], gclassEmail: gmail(r[2], r[1]) });
  }));

  ExamApp.mockCentralPrograms = Object.freeze([CE, COE, EE, ME, ECE]);

  /* ---- TEACHER MASTERLIST (fictional) -------------------------------------
     The first three match the Teacher Portal mock's seeded accounts; the
     others are on the list only, so they show the "sign in without an
     account" path (they start with no subject assignments).
     [employeeId, honorific, lastName, firstName, title, department, status, gmail] */
  var DMP = "Department of Mathematics and Physical Sciences (mock)", DEE = "Department of Electrical Engineering (mock)",
    DCE = "Department of Civil Engineering (mock)", DME = "Department of Mechanical Engineering (mock)", DCOE = "Department of Computer Engineering (mock)";
  var TROWS = [
    ["T-2026-0001", "Engr.", "Villareal", "Ramon", "Instructor II", DMP, "active", "ramon.villareal.mock@gmail.com"],
    ["T-2026-0002", "Engr.", "Domingo", "Clarissa", "Assistant Professor I", DEE, "active", "clarissa.domingo.mock@gmail.com"],
    ["T-2026-0003", "Engr.", "Tan", "Noel", "Instructor I", DCE, "inactive", "noel.tan.mock@gmail.com"],
    ["T-2026-0004", "Engr.", "Mercado", "Liza", "Instructor I", DCOE, "active", "liza.mercado.mock@gmail.com"],
    ["T-2026-0005", "Dr.", "Salonga", "Arturo", "Professor III", DME, "on-leave", "arturo.salonga.mock@gmail.com"],
  ];
  ExamApp.mockCentralTeacherSeed = Object.freeze(TROWS.map(function (r) {
    return Object.freeze({ employeeId: r[0], honorific: r[1], lastName: r[2], firstName: r[3], title: r[4], department: r[5], status: r[6], email: r[7] });
  }));
  ExamApp.mockCentralDepartments = Object.freeze([DMP, DCE, DCOE, DEE, DME]);
})(window.ExamApp);
