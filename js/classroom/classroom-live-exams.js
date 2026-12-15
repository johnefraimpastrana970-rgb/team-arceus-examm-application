/* Live Student exam and grading-result adapter. */
(function (ExamApp) {
  "use strict";

  if (!ExamApp.classroom || !ExamApp.portalAcademicApi) return;

  var exams = ExamApp.portalAcademicApi.student;
  ExamApp.classroom.registerPartialAdapter("live", {
    getClasswork: function (token, classId) {
      return exams.listExams("all").then(function (rows) {
        return rows.filter(function (row) { return row.classId === classId; });
      });
    },
    getExam: function (token, examId) {
      return exams.getExam(examId);
    },
    listExams: function (token, opts) {
      return exams.listExams(opts && opts.scope);
    },
    startAttempt: function (token, examId, opts) {
      return exams.startAttempt(examId, opts && opts.idempotencyKey);
    },
    getAttempt: function (token, attemptId) {
      return exams.getAttempt(attemptId);
    },
    getAttemptStatus: function (token, attemptId) {
      return exams.getAttemptStatus(attemptId);
    },
    saveAnswers: function (token, attemptId, payload) {
      return exams.saveAnswers(attemptId, payload);
    },
    submitAttempt: function (token, attemptId, payload) {
      return exams.submitAttempt(attemptId, payload);
    },
    reportIntegrity: function (token, attemptId, payload) {
      return exams.reportIntegrity(attemptId, payload);
    },
    listResults: function () {
      return exams.listResults();
    },
  });
})(window.ExamApp);
