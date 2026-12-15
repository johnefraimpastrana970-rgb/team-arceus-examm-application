/* Live Teacher exam authoring and grading adapter. */
(function (ExamApp) {
  "use strict";

  if (!ExamApp.teacherApi || !ExamApp.portalAcademicApi) return;

  var exams = ExamApp.portalAcademicApi.teacher;
  ExamApp.teacherApi.registerPartialAdapter("live", {
    listExams: function (token, opts) {
      return exams.listExams(opts && opts.status);
    },
    getExam: function (token, examId) {
      return exams.getExam(examId);
    },
    saveExam: function (token, input) {
      return exams.saveExam(input);
    },
    duplicateExam: function (token, examId, opts) {
      return exams.duplicateExam(examId, opts && opts.idempotencyKey);
    },
    submitExam: function (token, examId, opts) {
      return exams.submitExam(examId, opts && opts.baseVersion);
    },
    publishExam: function (token, examId, opts) {
      return exams.publishExam(examId, opts && opts.baseVersion);
    },
    archiveExam: function (token, examId, opts) {
      return exams.archiveExam(examId, opts && opts.baseVersion);
    },
    listSubmissions: function (token, examId) {
      return exams.listSubmissions(examId);
    },
    getSubmission: function (token, submissionId) {
      return exams.getSubmission(submissionId);
    },
    saveGrade: function (token, submissionId, input) {
      return exams.saveGrade(submissionId, input);
    },
    releaseResults: function (token, examId) {
      return exams.releaseResults(examId);
    },

    /* Exam files (private Supabase Storage). */
    listUploads: function (token, opts) {
      return exams.listExamFiles(opts && opts.examId).then(remember);
    },
    uploadFile: function (token, examId, file) {
      return exams.uploadExamFile(examId, { name: file.name, type: file.type, blob: file.blob }, file.idempotencyKey);
    },
    replaceUpload: function (token, uploadId, file) {
      return knownFile(uploadId).then(function (current) {
        return exams.replaceExamFile({ id: current.id, examId: current.examId, version: file.baseVersion },
          { name: file.name, type: file.type, blob: file.blob });
      });
    },
    removeUpload: function (token, uploadId) {
      return exams.removeExamFile(uploadId);
    },
    getUploadContent: function (token, uploadId) {
      return knownFile(uploadId).then(function (f) { return exams.getExamFileContent(f); });
    },
  });

  // Files from the latest list, so replace/open know each file's storage path.
  var filesById = Object.create(null);
  function remember(list) {
    list.forEach(function (f) { filesById[f.id] = f; });
    return list;
  }
  function knownFile(id) {
    if (filesById[id]) return Promise.resolve(filesById[id]);
    return exams.listExamFiles(null).then(remember).then(function () {
      if (!filesById[id]) throw new ExamApp.ApiError("NOT_FOUND", "File not found. Reload the page.");
      return filesById[id];
    });
  }
})(window.ExamApp);
