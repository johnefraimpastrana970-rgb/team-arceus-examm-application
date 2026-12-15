/* Live Teacher academic class adapter. Unsupported features remain unavailable, never mocked. */
(function (ExamApp) {
  "use strict";

  if (!ExamApp.teacherApi || !ExamApp.portalAcademicApi) return;

  ExamApp.teacherApi.registerPartialAdapter("live", {
    listClasses: function (token, opts) {
      return ExamApp.portalAcademicApi.teacher.listClasses().then(function (rows) {
        var archived = !!(opts && opts.archived);
        return rows.filter(function (row) {
          return row && (archived ? row.classStatus === "closed" : row.classStatus !== "closed");
        }).map(function (row) {
          return {
            id: row.classId || row.assignmentId,
            classId: row.classId,
            assignmentId: row.assignmentId,
            assignmentStatus: row.assignmentStatus,
            classStatus: row.classStatus,
            subjectId: row.subjectCode,          // live subjects are identified by subject code
            subjectCode: row.subjectCode,
            subjectTitle: row.subjectName,
            section: row.section,
            program: row.program,
            yearLevel: row.yearLevel,
            academicYear: row.academicYear,
            semester: row.semester,
            codeActive: !!row.codeActive,
          };
        });
      });
    },
    // Schedules page (shape matches the Teacher API contract).
    listSchedules: function () {
      return ExamApp.portalAcademicApi.teacher.listSchedules();
    },
    saveSchedule: function (token, input) {
      return ExamApp.portalAcademicApi.teacher.saveSchedule(input);
    },
    cancelSchedule: function (token, scheduleId, opts) {
      return ExamApp.portalAcademicApi.teacher.cancelSchedule(scheduleId, opts && opts.baseVersion);
    },
  });
})(window.ExamApp);
