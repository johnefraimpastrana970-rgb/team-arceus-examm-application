/* Supabase RPCs for live academic services. */
(function (ExamApp) {
  "use strict";

  var RPCS = Object.freeze({
    studentListClasses: "student_list_academic_classes",
    studentFindClass: "student_find_academic_class_by_code",
    studentJoinClass: "student_join_academic_class",
    teacherListClasses: "teacher_list_academic_classes",
    teacherRevealCode: "teacher_reveal_academic_class_code",
    teacherRotateCode: "teacher_rotate_academic_class_code",
    teacherRevokeCode: "teacher_revoke_academic_class_code",
    teacherListClassStudents: "teacher_list_class_students",
    teacherImportClassStudents: "teacher_import_class_students",
    teacherGetClass: "teacher_get_academic_class",
    teacherUpdateClass: "teacher_update_academic_class",
    teacherRemoveClass: "teacher_remove_academic_class",
    teacherListSchedules: "teacher_list_class_schedules",
    teacherSaveSchedule: "teacher_save_class_schedule",
    teacherCancelSchedule: "teacher_cancel_class_schedule",
    teacherImportLoad: "teacher_import_load",
    teacherListLoadUploads: "teacher_list_load_uploads",
    teacherImportClassAccess: "teacher_import_class_access",
    teacherRevokeClassAccess: "teacher_revoke_class_access",
    teacherListAccessUploads: "teacher_list_access_uploads",
    teacherListExamFiles: "teacher_list_exam_files",
    teacherRegisterExamFile: "teacher_register_exam_file",
    teacherReplaceExamFile: "teacher_replace_exam_file",
    teacherRemoveExamFile: "teacher_remove_exam_file",
    teacherListExams: "teacher_list_exams",
    teacherGetExam: "teacher_get_exam",
    teacherSaveExam: "teacher_save_exam",
    teacherDuplicateExam: "teacher_duplicate_exam",
    teacherSubmitExam: "teacher_submit_exam",
    teacherPublishExam: "teacher_publish_exam",
    teacherArchiveExam: "teacher_archive_exam",
    teacherListExamSubmissions: "teacher_list_exam_submissions",
    teacherGetExamSubmission: "teacher_get_exam_submission",
    teacherSaveExamGrade: "teacher_save_exam_grade",
    teacherReleaseExamResults: "teacher_release_exam_results",
    studentListExams: "student_list_exams",
    studentGetExam: "student_get_exam",
    studentStartExamAttempt: "student_start_exam_attempt",
    studentGetExamAttempt: "student_get_exam_attempt",
    studentGetExamAttemptStatus: "student_get_exam_attempt_status",
    studentSaveExamAnswers: "student_save_exam_answers",
    studentSubmitExamAttempt: "student_submit_exam_attempt",
    studentListExamResults: "student_list_exam_results",
    studentUnlockExam: "student_unlock_exam",
    // Teacher Portal pages (dashboard, subjects, students, reports, announcements, appeals, notifications, activity, codes)
    teacherPortalListSubjects: "teacher_portal_list_subjects",
    teacherPortalGetSubject: "teacher_portal_get_subject",
    teacherPortalDashboard: "teacher_portal_dashboard",
    teacherPortalUnreadCount: "teacher_portal_unread_count",
    teacherPortalListNotifications: "teacher_portal_list_notifications",
    teacherPortalMarkNotificationsRead: "teacher_portal_mark_notifications_read",
    teacherPortalListActivity: "teacher_portal_list_activity",
    teacherPortalListAnnouncements: "teacher_portal_list_announcements",
    teacherPortalSaveAnnouncement: "teacher_portal_save_announcement",
    teacherPortalPinAnnouncement: "teacher_portal_pin_announcement",
    teacherPortalArchiveAnnouncement: "teacher_portal_archive_announcement",
    teacherPortalDeleteAnnouncement: "teacher_portal_delete_announcement",
    teacherPortalListStudents: "teacher_portal_list_students",
    teacherPortalGetStudent: "teacher_portal_get_student",
    teacherPortalReport: "teacher_portal_report",
    teacherListExamCodes: "teacher_list_exam_codes",
    teacherGenerateExamCode: "teacher_generate_exam_code",
    teacherRevealExamCode: "teacher_reveal_exam_code",
    teacherSetExamCodeActive: "teacher_set_exam_code_active",
    teacherRevokeExamCode: "teacher_revoke_exam_code",
    // 20261224: attachments, units, student announcements
    teacherPortalRegisterAnnouncementFile: "teacher_portal_register_announcement_file",
    teacherPortalRemoveAnnouncementFile: "teacher_portal_remove_announcement_file",
    teacherPortalSetSubjectUnits: "teacher_portal_set_subject_units",
    studentListAnnouncements: "student_list_announcements",
    studentMarkAnnouncementsRead: "student_mark_announcements_read",
    // 20261225: class panels (design, people) and secure-exam warnings
    teacherGetClassPanel: "teacher_get_class_panel",
    teacherSaveClassProfile: "teacher_save_class_profile",
    teacherListExamIntegrity: "teacher_list_exam_integrity",
    studentGetClassPeople: "student_get_class_people",
    studentReportExamIntegrity: "student_report_exam_integrity",
    // 20261228: teacher live monitoring
    teacherLiveMonitoring: "teacher_live_monitoring",
    // 20270104: examination violation monitoring
    teacherListViolationExams: "teacher_list_violation_exams",
    teacherListExamViolations: "teacher_list_exam_violations",
    teacherExamViolationSummary: "teacher_exam_violation_summary",
    teacherStudentViolationHistory: "teacher_student_violation_history",
    teacherReviewExamViolation: "teacher_review_exam_violation",
    teacherLogViolationReport: "teacher_log_violation_report",
    teacherPortalAppealViolations: "teacher_portal_appeal_violations",
    studentReportExamAccessDenied: "student_report_exam_access_denied",
    studentListMyViolations: "student_list_my_violations",
    studentLinkAppealViolations: "student_link_appeal_violations",
    studentAppealViolations: "student_appeal_violations",
    // 20261231: Appeal Center (student side) and student notifications
    studentAppealOptions: "student_appeal_options",
    studentAppealClassmates: "student_appeal_classmates",
    studentSubmitAppeal: "student_submit_appeal",
    studentListAppeals: "student_list_appeals",
    studentGetAppeal: "student_get_appeal",
    studentRespondAppealInvitation: "student_respond_appeal_invitation",
    studentReplyAppeal: "student_reply_appeal",
    studentRequestAppealReopen: "student_request_appeal_reopen",
    studentRegisterAppealFile: "student_register_appeal_file",
    studentListNotifications: "student_list_notifications",
    studentMarkNotificationsRead: "student_mark_notifications_read",
    // 20270101: Appeal Center (teacher side)
    teacherPortalStudentAppeals: "teacher_portal_student_appeals",
    teacherPortalStudentAppeal: "teacher_portal_student_appeal",
    teacherPortalStudentAppealAction: "teacher_portal_student_appeal_action",
    teacherPortalMyAppealOptions: "teacher_portal_my_appeal_options",
    teacherPortalSendMyAppeal: "teacher_portal_send_my_appeal",
    teacherPortalMyAppeals: "teacher_portal_my_appeals",
    teacherPortalMyAppeal: "teacher_portal_my_appeal",
    teacherPortalReplyMyAppeal: "teacher_portal_reply_my_appeal",
    teacherPortalReopenMyAppeal: "teacher_portal_reopen_my_appeal",
    teacherPortalAppealFile: "teacher_portal_appeal_file",
  });
  /* Class design values the database accepts (academic_class_profiles). */
  var CLASS_THEMES = Object.freeze(["orange", "gold", "blue", "green", "teal", "purple", "red", "slate"]);
  var CLASS_GLYPHS = Object.freeze(["Σ", "π", "∫", "Δ", "Ω", "λ", "θ", "∞", "√", "μ", "φ", "∂", "∇", "α", "β"]);
  var REQUEST_TIMEOUT_MS = 12000;

  function failure(code, message, details) {
    return new ExamApp.ApiError(code, message, details);
  }

  function authFor(portal) {
    if (portal === "student") return ExamApp.auth;
    if (portal === "teacher") return ExamApp.teacherAuth;
    throw failure("INVALID_PORTAL", "This portal cannot access academic data.");
  }

  function responseError(response, body, rpc) {
    var message = body && (body.message || body.msg || body.error_description || body.error);
    if (typeof message !== "string") message = "Supabase could not complete the academic request.";
    var coded = /^\[([A-Z0-9_]+)\]\s*(.*)$/.exec(message);
    if (coded) {
      var details = { status: response.status, rpc: rpc };
      if (body && body.details) {
        try {
          var parsedDetails = typeof body.details === "string" ? JSON.parse(body.details) : body.details;
          if (Array.isArray(parsedDetails) && coded[1] === "INVALID_EXAM") details.issues = parsedDetails;
          else if (parsedDetails && typeof parsedDetails === "object") details = Object.assign(details, parsedDetails);
          else details.serverDetails = parsedDetails;
        } catch (e) {
          details.serverDetails = body.details;
        }
      }
      return failure(coded[1], coded[2] || message, details);
    }
    if ((body && body.code === "PGRST202") || response.status === 404) {
      if (/^(student.*(appeal|notification)|teacher_portal_.*appeal)/i.test(rpc)) {
        return failure("FEATURE_UNAVAILABLE", "This feature is not switched on yet. Try again later.", { status: response.status, rpc: rpc });
      }
      return failure("BACKEND_NOT_READY",
        /^((student|teacher).*(Exam|exam)|admin.*Exam)/.test(rpc)
          ? "The examination database functions are not installed yet. Apply the examination lifecycle migration in Supabase."
          : "The academic class database functions are not installed yet. Apply the academic class provisioning migration in Supabase.",
        { status: response.status, rpc: rpc });
    }
    if (response.status === 401) {
      return failure("SESSION_INVALID", "Your Supabase session is no longer valid. Sign in again.", { status: response.status });
    }
    if (response.status === 429) {
      return failure("RATE_LIMITED", message, { status: response.status, rpc: rpc });
    }
    if (response.status >= 500) {
      return failure("SERVICE_UNAVAILABLE", "Supabase could not complete the academic request. Try again shortly.",
        { status: response.status, rpc: rpc });
    }
    return failure("ACADEMIC_REQUEST_FAILED", message, { status: response.status, rpc: rpc });
  }

  function authorized(portal) {
    var auth = authFor(portal);
    var session = auth && auth.getSession();
    var config = ExamApp.supabaseConfig;
    if (!session || (!session.identitySession && !session.identityUserId && !session.identityProfile)) {
      return Promise.reject(failure("CLOUD_SESSION_REQUIRED",
        "This feature requires a database-backed " + portal + " sign-in. Demo accounts cannot access live academic data."));
    }
    if (!session.identitySession || typeof session.identitySession.access_token !== "string") {
      return Promise.reject(failure("SESSION_INVALID", "Your Supabase session is incomplete. Sign in again."));
    }
    if (!config || !config.url || !config.anonKey) {
      return Promise.reject(failure("CONFIGURATION", "Supabase academic access is not configured."));
    }

    var tokenSession = session.identitySession;
    if (Number(tokenSession.expires_at) * 1000 > Date.now() + 60000) {
      return Promise.resolve({ session: session, tokenSession: tokenSession, config: config });
    }
    if (!tokenSession.refresh_token || !ExamApp.portalIdentityAuth) {
      return Promise.reject(failure("SESSION_INVALID", "Your Supabase session expired. Sign in again."));
    }
    return ExamApp.portalIdentityAuth.refreshSession(tokenSession.refresh_token).then(function (refreshed) {
      session = auth.updateIdentitySession(refreshed);
      return { session: session, tokenSession: session.identitySession, config: config };
    });
  }

  function fetchJson(url, options, rpcName) {
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var requestOptions = Object.assign({}, options);
    if (controller) requestOptions.signal = controller.signal;
    var timer;
    var request = Promise.resolve().then(function () {
      return fetch(url, requestOptions);
    }).then(function (response) {
      return response.text().then(function (text) {
        var body = null;
        if (text) {
          try {
            body = JSON.parse(text);
          } catch (e) {
            throw failure("BAD_RESPONSE", "Supabase returned an invalid academic response.", { rpc: rpcName });
          }
        }
        if (!response.ok) throw responseError(response, body, rpcName);
        return body;
      });
    });
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        if (controller) controller.abort();
        reject(failure("TIMEOUT", "The request timed out. Its outcome may be unknown; reload and check the class before retrying.",
          { outcome: "unknown", rpc: rpcName }));
      }, REQUEST_TIMEOUT_MS);
    });
    return Promise.race([request, timeout]).then(function (value) {
      clearTimeout(timer);
      return value;
    }, function (error) {
      clearTimeout(timer);
      throw error;
    });
  }

  function rpc(portal, name, params) {
    var rpcName = RPCS[name];
    if (!rpcName) return Promise.reject(failure("INVALID_OPERATION", "This academic operation is not available."));
    return authorized(portal).then(function (context) {
      var url = context.config.url.replace(/\/+$/, "") + "/rest/v1/rpc/" + rpcName;
      return fetchJson(url, {
        method: "POST",
        headers: {
          apikey: context.config.anonKey,
          Authorization: "Bearer " + context.tokenSession.access_token,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(params || {}),
      }, rpcName);
    }).catch(function (error) {
      if (error instanceof ExamApp.ApiError) {
        var auth = authFor(portal);
        if (auth && auth.isAuthError && auth.isAuthError(error)) auth.signOut(error);
        throw error;
      }
      throw failure("NETWORK", "Could not reach Supabase. Check your connection and try again.");
    });
  }

  /* ---- Exam files: private Storage bucket "exam-files" -------------------
     Objects live at <exam-id>/<random-uuid>.<ext>; Storage RLS only lets the
     teacher who owns the examination read, add or delete them. A file is
     listed only after teacher_register_exam_file re-checks the stored object. */
  var EXAM_FILE_BUCKET = "exam-files";
  var STORAGE_TIMEOUT_MS = 120000;
  var EXAM_FILE_TYPES = Object.freeze({
    "application/pdf": { ext: "pdf", magic: [[0x25, 0x50, 0x44, 0x46]] },                          // %PDF
    "image/png": { ext: "png", magic: [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]] },
    "image/jpeg": { ext: "jpg", magic: [[0xff, 0xd8, 0xff]] },
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: "docx", magic: [[0x50, 0x4b, 0x03, 0x04]] }, // zip
  });
  var examFilePathByKey = Object.create(null);   // same object path when the teacher retries one upload

  function randomUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    var b = new Uint8Array(16);
    window.crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    var hex = Array.prototype.map.call(b, function (x) { return (x + 0x100).toString(16).slice(1); }).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  }

  function encodePath(path) {
    return path.split("/").map(encodeURIComponent).join("/");
  }

  // The file's first bytes must match its declared type (not only its name).
  function checkSignature(blob, type, types) {
    var rule = (types || EXAM_FILE_TYPES)[type];
    if (!rule) return Promise.reject(failure("FILE_TYPE", "This file type is not allowed."));
    return blob.slice(0, 8).arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf);
      var ok = rule.magic.some(function (sig) { return sig.every(function (v, i) { return bytes[i] === v; }); });
      if (!ok) throw failure("FILE_TYPE", "The file's content does not match its type. Nothing was uploaded.");
    });
  }

  function storage(method, path, init, portal) {
    return authorized(portal || "teacher").then(function (context) {
      var url = context.config.url.replace(/\/+$/, "") + "/storage/v1/object/" + path;
      var controller = typeof AbortController === "function" ? new AbortController() : null;
      var timer = setTimeout(function () { if (controller) controller.abort(); }, STORAGE_TIMEOUT_MS);
      var headers = Object.assign({ apikey: context.config.anonKey, Authorization: "Bearer " + context.tokenSession.access_token },
        (init && init.headers) || {});
      return fetch(url, { method: method, headers: headers, body: init && init.body, signal: controller ? controller.signal : undefined })
        .then(function (response) {
          clearTimeout(timer);
          return response;
        }, function (error) {
          clearTimeout(timer);
          throw failure(error && error.name === "AbortError" ? "TIMEOUT" : "NETWORK",
            error && error.name === "AbortError" ? "The file transfer timed out. Try again." : "Could not reach Supabase Storage. Check your connection and try again.");
        });
    });
  }

  function storageError(response) {
    return response.text().then(function (text) {
      var body = null;
      try { body = text ? JSON.parse(text) : null; } catch (e) { body = null; }
      var msg = body && (body.message || body.error) || "";
      var code = String(body && (body.statusCode || body.error) || response.status);
      if (response.status === 401 || /jwt/i.test(msg)) return failure("SESSION_INVALID", "Your Supabase session is no longer valid. Sign in again.");
      if (response.status === 409 || code === "409" || /already exists|duplicate/i.test(msg)) return failure("ALREADY_EXISTS", msg || "The file already exists.");
      if (response.status === 403 || code === "403" || /row-level security|unauthorized/i.test(msg)) {
        return failure("NOT_ALLOWED", "You can only attach files to your own examinations that are not archived.");
      }
      if (response.status === 404 || code === "404" || /not found/i.test(msg)) return failure("FILE_MISSING", "The stored file could not be found.");
      if (response.status === 413 || code === "413" || /too large|maximum allowed size/i.test(msg)) return failure("FILE_TOO_LARGE", "Files must be 20 MB or smaller.");
      if (code === "415" || /mime type/i.test(msg)) return failure("FILE_TYPE", "This file type is not allowed. Allowed: PDF, PNG, JPEG, Word (.docx).");
      if (response.status === 429) return failure("RATE_LIMITED", "Too many requests. Wait a moment and try again.");
      return failure("UPLOAD_FAILED", "Supabase Storage could not complete the request" + (msg ? ": " + msg : "") + ".");
    });
  }

  function putExamObject(path, blob, type) {
    return storage("POST", EXAM_FILE_BUCKET + "/" + encodePath(path), {
      headers: { "Content-Type": type, "x-upsert": "false", "cache-control": "no-store" }, body: blob,
    }).then(function (response) {
      if (response.ok) return;
      return storageError(response).then(function (err) {
        if (err.code === "ALREADY_EXISTS") return;                       // a retry of the same upload: already stored
        throw err;
      });
    });
  }

  function deleteExamObject(path) {
    // Best effort: the record is already gone, the object stays private.
    return storage("DELETE", EXAM_FILE_BUCKET, {
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: [path] }),
    }).then(function () { return true; }, function () { return false; });
  }

  function prepareExamObject(examId, file, key) {
    var rule = EXAM_FILE_TYPES[file && file.type];
    if (!file || !file.blob || typeof file.blob.slice !== "function") {
      return Promise.reject(failure("VALIDATION", "Choose a file."));
    }
    if (!rule) return Promise.reject(failure("FILE_TYPE", "This file type is not allowed. Allowed: PDF, PNG, JPEG, Word (.docx)."));
    if (!file.blob.size) return Promise.reject(failure("VALIDATION", "The file is empty."));
    if (file.blob.size > 20 * 1024 * 1024) return Promise.reject(failure("FILE_TOO_LARGE", "Files must be 20 MB or smaller."));
    var cacheKey = key ? examId + "|" + key : null;
    var path = (cacheKey && examFilePathByKey[cacheKey]) || (examId + "/" + randomUuid() + "." + rule.ext);
    if (cacheKey) examFilePathByKey[cacheKey] = path;
    return checkSignature(file.blob, file.type).then(function () {
      return putExamObject(path, file.blob, file.type);
    }).then(function () { return path; });
  }

  function finalFailure(err) {
    return err && ["TIMEOUT", "NETWORK", "SERVICE_UNAVAILABLE", "RATE_LIMITED"].indexOf(err.code) === -1;
  }

  /* ---- Announcement files: private Storage bucket "announcement-files" ----
     Objects live at <announcement-id>/<random-uuid>.<ext>. The teacher who
     owns the announcement uploads; a student may download a file only after
     teacher_portal_register_announcement_file listed it and while the
     announcement is published in a class they are enrolled in. */
  var ANN_FILE_BUCKET = "announcement-files";
  var ANN_FILE_MAX = 10 * 1024 * 1024;
  var ANN_FILE_TYPES = Object.freeze(Object.assign({}, EXAM_FILE_TYPES, {
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": { ext: "pptx", magic: [[0x50, 0x4b, 0x03, 0x04]] },
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: "xlsx", magic: [[0x50, 0x4b, 0x03, 0x04]] },
  }));
  var ANN_TYPE_BY_EXT = Object.freeze({
    pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  var ANN_TYPES_TEXT = "PDF, PNG, JPEG, Word (.docx), PowerPoint (.pptx) or Excel (.xlsx)";

  // The type comes from the file name (browsers leave Office types blank on some systems).
  function annFileType(name) {
    var m = /\.([A-Za-z0-9]+)$/.exec(String(name || ""));
    return m ? ANN_TYPE_BY_EXT[m[1].toLowerCase()] || "" : "";
  }

  function annFileProblem(file) {
    if (!file || !file.blob || typeof file.blob.slice !== "function") return failure("VALIDATION", "Choose a file.");
    var name = String(file.name || "");
    if (!name || name.length > 200 || /[\/\\\u0000-\u001f]/.test(name)) return failure("VALIDATION", "The file name must be 1 to 200 characters, without slashes.");
    if (!annFileType(name)) return failure("FILE_TYPE", "“" + name + "” is not an allowed type. Allowed: " + ANN_TYPES_TEXT + ".");
    if (!file.blob.size) return failure("VALIDATION", "“" + name + "” is empty.");
    if (file.blob.size > ANN_FILE_MAX) return failure("FILE_TOO_LARGE", "“" + name + "” is larger than 10 MB.");
    return null;
  }

  function annStorageError(response) {
    return storageError(response).then(function (err) {
      if (err.code === "NOT_ALLOWED") return failure("NOT_ALLOWED", "You can only attach files to your own announcements that are not archived.");
      if (err.code === "FILE_TOO_LARGE") return failure("FILE_TOO_LARGE", "Files must be 10 MB or smaller.");
      if (err.code === "FILE_TYPE") return failure("FILE_TYPE", "This file type is not allowed. Allowed: " + ANN_TYPES_TEXT + ".");
      return err;
    });
  }

  function deleteAnnObjects(paths) {
    var list = (paths || []).filter(function (p) { return typeof p === "string" && p; });
    if (!list.length) return Promise.resolve(true);
    // Best effort: the records are already gone, the objects stay private.
    return storage("DELETE", ANN_FILE_BUCKET, {
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: list }),
    }).then(function () { return true; }, function () { return false; });
  }

  // Downloads one registered file as the given portal (Storage RLS decides).
  function downloadAnnFile(file, portal) {
    var path = file && file.path;
    if (typeof path !== "string" || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|png|jpg|docx|pptx|xlsx)$/.test(path)) {
      return Promise.reject(failure("VALIDATION", "This file cannot be opened."));
    }
    return storage("GET", "authenticated/" + ANN_FILE_BUCKET + "/" + encodePath(path), null, portal).then(function (response) {
      if (!response.ok) {
        return storageError(response).then(function (err) {
          if (err.code === "NOT_ALLOWED" || err.code === "FILE_MISSING") throw failure("FILE_MISSING", "This file is no longer available.");
          throw err;
        });
      }
      return response.blob();
    }).then(function (blob) {
      return { name: String(file.name || "attachment"), type: file.type || annFileType(file.name), blob: blob };
    });
  }

  /* ---- Appeal evidence: private Storage bucket "appeal-files" -------------
     Objects live at <appeal-id>/<random-uuid>.<ext>. Storage RLS lets the
     submitter upload while the appeal is open and lets only the parties of
     the appeal download. Registered evidence cannot be deleted. */
  var APPEAL_FILE_BUCKET = "appeal-files";

  function appealFileProblem(file) {
    var problem = annFileProblem(file);
    if (problem && problem.code !== "FILE_TYPE") return problem;
    if (problem || !EXAM_FILE_TYPES[annFileType(file.name)]) {
      return failure("FILE_TYPE", "“" + String(file.name || "") + "” is not an allowed type. Allowed: PDF, PNG, JPEG or Word (.docx).");
    }
    return null;
  }

  // Stores one file, then registers it (messageId null = sent with the appeal itself).
  function uploadAppealFile(portal, appealId, messageId, file, idempotencyKey) {
    var register = portal === "teacher" ? "teacherPortalAppealFile" : "studentRegisterAppealFile";
    var problem = appealFileProblem(file);
    if (problem) return Promise.reject(problem);
    var type = annFileType(file.name);
    var path = appealId + "/" + randomUuid() + "." + EXAM_FILE_TYPES[type].ext;
    return checkSignature(file.blob, type).then(function () {
      return storage("POST", APPEAL_FILE_BUCKET + "/" + encodePath(path), {
        headers: { "Content-Type": type, "x-upsert": "false", "cache-control": "no-store" }, body: file.blob,
      }, portal);
    }).then(function (response) {
      if (!response.ok) {
        return storageError(response).then(function (err) {
          if (err.code === "NOT_ALLOWED") throw failure("NOT_ALLOWED", "Files can only be added to open appeals you take part in.");
          if (err.code === "FILE_TOO_LARGE") throw failure("FILE_TOO_LARGE", "Files must be 10 MB or smaller.");
          throw err;
        });
      }
      return rpc(portal, register, {
        p_appeal_id: appealId, p_message_id: messageId || null, p_path: path, p_name: file.name, p_idempotency_key: idempotencyKey,
      }).then(function (value) {
        return objectFrom(value, RPCS[register]);
      }, function (err) {
        if (!finalFailure(err)) throw err;
        // Refused for good: remove the unregistered object (best effort).
        var rethrow = function () { throw err; };
        return storage("DELETE", APPEAL_FILE_BUCKET, {
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: [path] }),
        }, portal).then(rethrow, rethrow);
      });
    });
  }

  function downloadAppealFile(file, portal) {
    var path = file && file.path;
    if (typeof path !== "string" || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|png|jpg|docx)$/.test(path)) {
      return Promise.reject(failure("VALIDATION", "This file cannot be opened."));
    }
    return storage("GET", "authenticated/" + APPEAL_FILE_BUCKET + "/" + encodePath(path), null, portal).then(function (response) {
      if (!response.ok) {
        return storageError(response).then(function (err) {
          if (err.code === "NOT_ALLOWED" || err.code === "FILE_MISSING") throw failure("FILE_MISSING", "This file is not available to you.");
          throw err;
        });
      }
      return response.blob();
    }).then(function (blob) { return { name: String(file.name || "attachment"), blob: blob }; });
  }

  function rowsFrom(value, rpcName) {
    if (!Array.isArray(value)) {
      throw failure("BAD_RESPONSE", "Supabase returned an invalid class list.", { rpc: rpcName });
    }
    return value;
  }

  function objectFrom(value, rpcName) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw failure("BAD_RESPONSE", "Supabase returned an invalid examination response.", { rpc: rpcName });
    }
    return value;
  }

  function termLabel(row) {
    var semester = row.semester === "first" ? "First semester" :
      row.semester === "second" ? "Second semester" :
        row.semester === "summer" ? "Summer" : row.semester;
    return [row.program, "Year " + row.yearLevel, row.academicYear, semester].filter(Boolean).join(" · ");
  }

  function studentClass(row) {
    if (!row || typeof row.classId !== "string" || typeof row.subjectName !== "string" ||
        typeof row.subjectCode !== "string" || typeof row.section !== "string" ||
        typeof row.program !== "string" || !Number.isInteger(row.yearLevel) ||
        typeof row.academicYear !== "string" || typeof row.semester !== "string") {
      throw failure("BAD_RESPONSE", "Supabase returned an invalid enrolled class.");
    }
    return {
      id: row.classId,
      title: row.subjectName,
      subjectCode: row.subjectCode,
      section: row.section,
      description: termLabel(row),
      instructorName: typeof row.teacherName === "string" && row.teacherName ? row.teacherName : "Instructor",
      theme: CLASS_THEMES.indexOf(row.theme) !== -1 ? row.theme : "orange",
      glyph: CLASS_GLYPHS.indexOf(row.glyph) !== -1 ? row.glyph : "Σ",
      tagline: typeof row.tagline === "string" ? row.tagline.slice(0, 120) : "",
      about: typeof row.about === "string" ? row.about.slice(0, 2000) : "",
      demo: false,
      archived: false,
      joinedAt: row.joinedAt || null,
      academicOnly: true,
    };
  }

  function classPreview(row) {
    var result = studentClass(row);
    result.memberCount = "Not available";
    return result;
  }

  function teacherAssignment(row) {
    if (!row || typeof row.assignmentId !== "string" || typeof row.subjectCode !== "string" ||
        typeof row.subjectName !== "string" || typeof row.program !== "string" ||
        !Number.isInteger(row.yearLevel) || typeof row.section !== "string" ||
        typeof row.academicYear !== "string" || typeof row.semester !== "string" ||
        ["pending", "approved", "active", "revoked"].indexOf(row.assignmentStatus) === -1 ||
        (row.classId != null && typeof row.classId !== "string") ||
        (row.classStatus != null && ["active", "closed"].indexOf(row.classStatus) === -1) ||
        typeof row.codeActive !== "boolean") {
      throw failure("BAD_RESPONSE", "Supabase returned an invalid academic assignment.");
    }
    return row;
  }

  var student = Object.freeze({
    listClasses: function (opts) {
      if (opts && opts.archived) {
        return Promise.reject(failure("FEATURE_UNAVAILABLE",
          "Archived class enrollment is not part of the live academic service yet.", { method: "listClasses" }));
      }
      return rpc("student", "studentListClasses", {}).then(function (value) {
        return rowsFrom(value, RPCS.studentListClasses).map(studentClass);
      });
    },
    findClassByCode: function (code) {
      return rpc("student", "studentFindClass", { p_code: String(code || "") }).then(classPreview);
    },
    joinClass: function (code) {
      return rpc("student", "studentJoinClass", { p_code: String(code || "") }).then(studentClass);
    },
    // Instructor + classmates (names only) of a class the student is in.
    getClassPeople: function (classId) {
      return rpc("student", "studentGetClassPeople", { p_class_id: classId }).then(function (value) {
        var out = objectFrom(value, RPCS.studentGetClassPeople);
        if (!Array.isArray(out.instructors) || !Array.isArray(out.students) || typeof out.total !== "number") {
          throw failure("BAD_RESPONSE", "Supabase returned an invalid class member list.");
        }
        return out;
      });
    },
  });

  var teacher = Object.freeze({
    listClasses: function () {
      return rpc("teacher", "teacherListClasses", {}).then(function (value) {
        return rowsFrom(value, RPCS.teacherListClasses).map(teacherAssignment);
      });
    },
    revealClassCode: function (classId) {
      return rpc("teacher", "teacherRevealCode", { p_class_id: classId }).then(function (value) {
        if (typeof value !== "string" || !value) {
          throw failure("BAD_RESPONSE", "Supabase did not return a valid class code.");
        }
        return value;
      });
    },
    rotateClassCode: function (classId, expiresAt) {
      return rpc("teacher", "teacherRotateCode", {
        p_class_id: classId,
        p_expires_at: expiresAt || null,
      }).then(function (value) {
        if (typeof value !== "string" || !value) {
          throw failure("BAD_RESPONSE", "Supabase did not return a valid class code.");
        }
        return value;
      });
    },
    revokeClassCode: function (classId) {
      return rpc("teacher", "teacherRevokeCode", { p_class_id: classId }).then(function (value) {
        if (!value || typeof value.revoked !== "boolean") {
          throw failure("BAD_RESPONSE", "Supabase did not confirm the class code status.");
        }
        return value;
      });
    },
    listClassStudents: function (classId) {
      return rpc("teacher", "teacherListClassStudents", { p_class_id: classId }).then(function (value) {
        if (!value || typeof value !== "object" || !Array.isArray(value.students)) {
          throw failure("BAD_RESPONSE", "Supabase returned an invalid class student list.");
        }
        return value;
      });
    },
    importClassStudents: function (classId, rows, apply, idempotencyKey) {
      return rpc("teacher", "teacherImportClassStudents", {
        p_class_id: classId,
        p_rows: rows,
        p_apply: !!apply,
        p_idempotency_key: apply ? idempotencyKey : null,
      }).then(function (value) {
        if (!value || typeof value !== "object" || !Array.isArray(value.rows) || !value.counts) {
          throw failure("BAD_RESPONSE", "Supabase returned an invalid import result.");
        }
        return value;
      });
    },
    getClass: function (classId) {
      return rpc("teacher", "teacherGetClass", { p_class_id: classId }).then(function (value) {
        return objectFrom(value, RPCS.teacherGetClass);
      });
    },
    // Class panel: the class, its design and counts (teacher_get_class_panel).
    getClassPanel: function (classId) {
      return rpc("teacher", "teacherGetClassPanel", { p_class_id: classId }).then(function (value) {
        var out = objectFrom(value, RPCS.teacherGetClassPanel);
        if (!out.profile || typeof out.profile !== "object" || !out.counts) {
          throw failure("BAD_RESPONSE", "Supabase returned an invalid class panel.");
        }
        return out;
      });
    },
    // design: { theme, glyph, tagline, description, baseVersion }
    saveClassProfile: function (classId, design) {
      return rpc("teacher", "teacherSaveClassProfile", { p_class_id: classId, p: design || {} }).then(function (value) {
        return objectFrom(value, RPCS.teacherSaveClassProfile);
      });
    },
    listExamIntegrity: function (examId) {
      return rpc("teacher", "teacherListExamIntegrity", { p_exam_id: examId }).then(function (value) {
        return rowsFrom(value, RPCS.teacherListExamIntegrity);
      });
    },
    // Own examinations open now, attempts in progress, recent warnings.
    liveMonitoring: function () {
      return rpc("teacher", "teacherLiveMonitoring", {}).then(function (value) {
        var out = objectFrom(value, RPCS.teacherLiveMonitoring);
        if (!Array.isArray(out.exams) || !Array.isArray(out.attempts)) throw failure("BAD_RESPONSE", "Supabase returned invalid monitoring data.");
        return out;
      });
    },
    /* Examination Violation Monitoring (violations.html). */
    listViolationExams: function () {
      return rpc("teacher", "teacherListViolationExams", {}).then(function (value) { return rowsFrom(value, RPCS.teacherListViolationExams); });
    },
    // p: { examId, q, studentId, kind, from, to, review, sort, dir, page, pageSize, all }
    listExamViolations: function (p) {
      return rpc("teacher", "teacherListExamViolations", { p: p || {} }).then(function (value) {
        var out = objectFrom(value, RPCS.teacherListExamViolations);
        if (!Array.isArray(out.rows)) throw failure("BAD_RESPONSE", "Supabase returned an invalid violation report.");
        return out;
      });
    },
    examViolationSummary: function (examId) {
      return rpc("teacher", "teacherExamViolationSummary", { p_exam_id: examId }).then(function (value) { return objectFrom(value, RPCS.teacherExamViolationSummary); });
    },
    studentViolationHistory: function (examId, studentId) {
      return rpc("teacher", "teacherStudentViolationHistory", { p_exam_id: examId, p_student_id: studentId })
        .then(function (value) { return objectFrom(value, RPCS.teacherStudentViolationHistory); });
    },
    // p: { eventId, decision, note }
    reviewViolation: function (p) {
      return rpc("teacher", "teacherReviewExamViolation", { p: p || {} }).then(function (value) { return objectFrom(value, RPCS.teacherReviewExamViolation); });
    },
    // p: { examId, action: "view" | "export", format, scope, rows }
    logViolationReport: function (p) {
      return rpc("teacher", "teacherLogViolationReport", { p: p || {} }).then(function (value) { return objectFrom(value, RPCS.teacherLogViolationReport); });
    },
    appealViolations: function (reference) {
      return rpc("teacher", "teacherPortalAppealViolations", { p_reference: String(reference || "") }).then(function (value) { return rowsFrom(value, RPCS.teacherPortalAppealViolations); });
    },
    CLASS_THEMES: CLASS_THEMES,
    CLASS_GLYPHS: CLASS_GLYPHS,
    updateClass: function (input) {
      return rpc("teacher", "teacherUpdateClass", { p: input }).then(function (value) {
        return objectFrom(value, RPCS.teacherUpdateClass);
      });
    },
    removeClass: function (classId, updatedAt) {
      return rpc("teacher", "teacherRemoveClass", { p_class_id: classId, p_updated_at: updatedAt }).then(function (value) {
        return objectFrom(value, RPCS.teacherRemoveClass);
      });
    },
    listSchedules: function () {
      return rpc("teacher", "teacherListSchedules", {}).then(function (value) {
        return rowsFrom(value, RPCS.teacherListSchedules);
      });
    },
    saveSchedule: function (input) {
      return rpc("teacher", "teacherSaveSchedule", { p: input }).then(function (value) {
        return objectFrom(value, RPCS.teacherSaveSchedule);
      });
    },
    cancelSchedule: function (scheduleId, baseVersion) {
      return rpc("teacher", "teacherCancelSchedule", { p_schedule_id: scheduleId, p_base_version: baseVersion }).then(function (value) {
        return objectFrom(value, RPCS.teacherCancelSchedule);
      });
    },
    importLoad: function (rows, apply, idempotencyKey, fileName) {
      return rpc("teacher", "teacherImportLoad", {
        p_rows: rows, p_apply: !!apply, p_idempotency_key: apply ? idempotencyKey : null, p_file_name: String(fileName || "").slice(0, 200),
      }).then(function (value) {
        if (!value || typeof value !== "object" || !Array.isArray(value.rows) || !value.counts) {
          throw failure("BAD_RESPONSE", "Supabase returned an invalid load out result.");
        }
        return value;
      });
    },
    listLoadUploads: function () {
      return rpc("teacher", "teacherListLoadUploads", {}).then(function (value) {
        return rowsFrom(value, RPCS.teacherListLoadUploads);
      });
    },
    // Student masterlist upload -> access to the teacher's classes.
    importClassAccess: function (rows, classId, apply, idempotencyKey, fileName) {
      if (apply && !idempotencyKey) return Promise.reject(failure("VALIDATION", "A request key is required."));
      return rpc("teacher", "teacherImportClassAccess", {
        p_rows: rows, p_class_id: classId || null, p_apply: !!apply,
        p_idempotency_key: apply ? idempotencyKey : null, p_file_name: String(fileName || "").slice(0, 200),
      }).then(function (value) {
        if (!value || typeof value !== "object" || !Array.isArray(value.rows) || !value.counts) {
          throw failure("BAD_RESPONSE", "Supabase returned an invalid masterlist result.");
        }
        return value;
      });
    },
    revokeClassAccess: function (classId, studentId) {
      return rpc("teacher", "teacherRevokeClassAccess", { p_class_id: classId, p_student_id: studentId })
        .then(function (value) { return objectFrom(value, RPCS.teacherRevokeClassAccess); });
    },
    listAccessUploads: function () {
      return rpc("teacher", "teacherListAccessUploads", {}).then(function (value) {
        return rowsFrom(value, RPCS.teacherListAccessUploads);
      });
    },
    listExamFiles: function (examId) {
      return rpc("teacher", "teacherListExamFiles", { p_exam_id: examId || null }).then(function (value) {
        return rowsFrom(value, RPCS.teacherListExamFiles);
      });
    },
    // file: { name, type, blob }. Uploads the bytes, then registers them.
    uploadExamFile: function (examId, file, idempotencyKey) {
      if (!idempotencyKey) return Promise.reject(failure("VALIDATION", "A request key is required."));
      return prepareExamObject(examId, file, idempotencyKey).then(function (path) {
        return rpc("teacher", "teacherRegisterExamFile", {
          p_exam_id: examId, p_path: path, p_name: file.name, p_idempotency_key: idempotencyKey,
        }).then(function (value) {
          delete examFilePathByKey[examId + "|" + idempotencyKey];
          return objectFrom(value, RPCS.teacherRegisterExamFile);
        }, function (err) {
          // Rejected for good: remove the stored bytes so no orphan file stays behind.
          if (finalFailure(err)) {
            delete examFilePathByKey[examId + "|" + idempotencyKey];
            return deleteExamObject(path).then(function () { throw err; });
          }
          throw err;
        });
      });
    },
    replaceExamFile: function (current, file) {
      return prepareExamObject(current.examId, file, null).then(function (path) {
        return rpc("teacher", "teacherReplaceExamFile", {
          p_file_id: current.id, p_path: path, p_name: file.name, p_base_version: current.version,
        }).then(function (value) {
          var out = objectFrom(value, RPCS.teacherReplaceExamFile);
          return deleteExamObject(out.oldPath).then(function () { return out.file; });
        }, function (err) {
          if (finalFailure(err)) return deleteExamObject(path).then(function () { throw err; });
          throw err;
        });
      });
    },
    removeExamFile: function (fileId) {
      return rpc("teacher", "teacherRemoveExamFile", { p_file_id: fileId }).then(function (value) {
        var out = objectFrom(value, RPCS.teacherRemoveExamFile);
        return deleteExamObject(out.path).then(function () { return { removed: true }; });
      });
    },
    // Returns { name, type, blob }; the page opens it through a short-lived blob: URL.
    getExamFileContent: function (file) {
      return storage("GET", "authenticated/" + EXAM_FILE_BUCKET + "/" + encodePath(file.path)).then(function (response) {
        if (!response.ok) return storageError(response).then(function (err) { throw err; });
        return response.blob();
      }).then(function (blob) {
        return { name: file.name, type: file.type, blob: blob.type === file.type ? blob : new Blob([blob], { type: file.type }) };
      });
    },
    listExams: function (status) {
        return rpc("teacher", "teacherListExams", { p_status: status || null }).then(function (value) {
          return rowsFrom(value, RPCS.teacherListExams);
        });
    },
    getExam: function (examId) {
        return rpc("teacher", "teacherGetExam", { p_exam_id: examId }).then(function (value) {
          return objectFrom(value, RPCS.teacherGetExam);
        });
    },
    saveExam: function (input) {
        return rpc("teacher", "teacherSaveExam", { p: input }).then(function (value) {
          return objectFrom(value, RPCS.teacherSaveExam);
        });
    },
    duplicateExam: function (examId, idempotencyKey) {
        return rpc("teacher", "teacherDuplicateExam", { p_exam_id: examId, p_idempotency_key: idempotencyKey })
          .then(function (value) { return objectFrom(value, RPCS.teacherDuplicateExam); });
    },
    submitExam: function (examId, baseVersion) {
        return rpc("teacher", "teacherSubmitExam", { p_exam_id: examId, p_base_version: baseVersion })
          .then(function (value) { return objectFrom(value, RPCS.teacherSubmitExam); });
    },
    publishExam: function (examId, baseVersion) {
        return rpc("teacher", "teacherPublishExam", { p_exam_id: examId, p_base_version: baseVersion })
          .then(function (value) { return objectFrom(value, RPCS.teacherPublishExam); });
    },
    archiveExam: function (examId, baseVersion) {
        return rpc("teacher", "teacherArchiveExam", { p_exam_id: examId, p_base_version: baseVersion })
          .then(function (value) { return objectFrom(value, RPCS.teacherArchiveExam); });
    },
    listSubmissions: function (examId) {
        return rpc("teacher", "teacherListExamSubmissions", { p_exam_id: examId })
          .then(function (value) { return objectFrom(value, RPCS.teacherListExamSubmissions); });
    },
    getSubmission: function (submissionId) {
        return rpc("teacher", "teacherGetExamSubmission", { p_submission_id: submissionId })
          .then(function (value) { return objectFrom(value, RPCS.teacherGetExamSubmission); });
    },
    saveGrade: function (submissionId, input) {
        return rpc("teacher", "teacherSaveExamGrade", { p_submission_id: submissionId, p_input: input })
          .then(function (value) { return objectFrom(value, RPCS.teacherSaveExamGrade); });
    },
    releaseResults: function (examId) {
        return rpc("teacher", "teacherReleaseExamResults", { p_exam_id: examId });
    },
    // One file for one announcement: check, upload, register (removes the
    // object again if the server refuses it). Returns the registered file.
    uploadAnnouncementFile: function (announcementId, file, idempotencyKey) {
      var problem = annFileProblem(file);
      if (problem) return Promise.reject(problem);
      var type = annFileType(file.name);
      var path = announcementId + "/" + randomUuid() + "." + ANN_FILE_TYPES[type].ext;
      return checkSignature(file.blob, type, ANN_FILE_TYPES).then(function () {
        return storage("POST", ANN_FILE_BUCKET + "/" + encodePath(path), {
          headers: { "Content-Type": type, "x-upsert": "false", "cache-control": "no-store" }, body: file.blob,
        });
      }).then(function (response) {
        if (!response.ok) return annStorageError(response).then(function (err) { throw err; });
        return rpc("teacher", "teacherPortalRegisterAnnouncementFile", {
          p_announcement_id: announcementId, p_path: path, p_name: file.name, p_idempotency_key: idempotencyKey,
        }).then(function (value) {
          return objectFrom(value, RPCS.teacherPortalRegisterAnnouncementFile);
        }, function (err) {
          if (finalFailure(err)) return deleteAnnObjects([path]).then(function () { throw err; });
          throw err;
        });
      });
    },
    removeAnnouncementFile: function (fileId) {
      return rpc("teacher", "teacherPortalRemoveAnnouncementFile", { p_file_id: fileId }).then(function (value) {
        var out = objectFrom(value, RPCS.teacherPortalRemoveAnnouncementFile);
        return deleteAnnObjects([out.path]).then(function () { return { removed: true }; });
      });
    },
    deleteAnnouncementObjects: deleteAnnObjects,
    checkAnnouncementFile: function (file) { return annFileProblem(file); },
    getAnnouncementFile: function (file) {
      return downloadAnnFile(file, "teacher");
    },
    // Teacher Portal pages: only the teacherPortal* / exam-code RPCs listed above.
    portal: function (name, params) {
      if (!/^teacher(Portal\w+|ListExamCodes|GenerateExamCode|RevealExamCode|SetExamCodeActive|RevokeExamCode)$/.test(name)) {
        return Promise.reject(failure("INVALID_OPERATION", "This academic operation is not available."));
      }
      return rpc("teacher", name, params || {}).then(function (value) {
        if (value == null || typeof value !== "object") {
          throw failure("BAD_RESPONSE", "Supabase returned an invalid Teacher Portal response.", { rpc: RPCS[name] });
        }
        return value;
      });
    },
  });

  var studentExams = Object.freeze({
    listExams: function (scope) {
        return rpc("student", "studentListExams", { p_scope: scope || "all" }).then(function (value) {
          return rowsFrom(value, RPCS.studentListExams);
        });
    },
    getExam: function (examId) {
        return rpc("student", "studentGetExam", { p_exam_id: examId }).then(function (value) {
          return objectFrom(value, RPCS.studentGetExam);
        });
    },
    startAttempt: function (examId, idempotencyKey) {
        return rpc("student", "studentStartExamAttempt", { p_exam_id: examId, p_idempotency_key: idempotencyKey })
          .then(function (value) { return objectFrom(value, RPCS.studentStartExamAttempt); });
    },
    getAttempt: function (attemptId) {
        return rpc("student", "studentGetExamAttempt", { p_attempt_id: attemptId })
          .then(function (value) { return objectFrom(value, RPCS.studentGetExamAttempt); });
    },
    getAttemptStatus: function (attemptId) {
        return rpc("student", "studentGetExamAttemptStatus", { p_attempt_id: attemptId })
          .then(function (value) { return objectFrom(value, RPCS.studentGetExamAttemptStatus); });
    },
    saveAnswers: function (attemptId, payload) {
        return rpc("student", "studentSaveExamAnswers", { p_attempt_id: attemptId, p_payload: payload })
          .then(function (value) { return objectFrom(value, RPCS.studentSaveExamAnswers); });
    },
    submitAttempt: function (attemptId, payload) {
        return rpc("student", "studentSubmitExamAttempt", { p_attempt_id: attemptId, p_payload: payload })
          .then(function (value) { return objectFrom(value, RPCS.studentSubmitExamAttempt); });
    },
    listResults: function () {
        return rpc("student", "studentListExamResults", {}).then(function (value) {
          return objectFrom(value, RPCS.studentListExamResults);
        });
    },
    // Secure-mode warning (exam-lockdown.js): { kind, count, idempotencyKey }.
    reportIntegrity: function (attemptId, payload) {
        return rpc("student", "studentReportExamIntegrity", { p_attempt_id: attemptId, p: payload || {} })
          .then(function (value) { return objectFrom(value, RPCS.studentReportExamIntegrity); });
    },
    // A refused start (reason: "not-enrolled" | "code-invalid"). The server
    // checks the refusal again and records only a real one.
    reportExamAccessDenied: function (examId, reason) {
        return rpc("student", "studentReportExamAccessDenied", { p_exam_id: examId, p: { reason: reason } })
          .then(function (value) { return objectFrom(value, RPCS.studentReportExamAccessDenied); });
    },
    // Code-protected examination: unlock once, then start as usual.
    unlockExam: function (examId, code) {
        return rpc("student", "studentUnlockExam", { p_exam_id: examId, p_code: String(code || "").slice(0, 40) }).then(function (value) {
          var out = objectFrom(value, RPCS.studentUnlockExam);
          if (out.unlocked !== true) throw failure(out.error || "EXAM_CODE_INVALID", out.message || "That code is not valid for this examination.");
          return out;
        });
    },
    // Announcements of the student's own classes (classId null = all classes, newest first).
    listAnnouncements: function (classId, limit) {
        return rpc("student", "studentListAnnouncements", { p_class_id: classId || null, p_limit: limit || 50 }).then(function (value) {
          return rowsFrom(value, RPCS.studentListAnnouncements);
        });
    },
    markAnnouncementsRead: function (ids) {
        var list = (Array.isArray(ids) ? ids : []).filter(function (id) { return typeof id === "string"; }).slice(0, 200);
        if (!list.length) return Promise.resolve({ marked: 0 });
        return rpc("student", "studentMarkAnnouncementsRead", { p_ids: list }).then(function (value) {
          return objectFrom(value, RPCS.studentMarkAnnouncementsRead);
        });
    },
    getAnnouncementFile: function (file) {
        return downloadAnnFile(file, "student");
    },
  });

  function studentObject(name, params) {
    return rpc("student", name, params || {}).then(function (value) { return objectFrom(value, RPCS[name]); });
  }

  /* Help & Appeal Center (student side) and student notifications. */
  var studentAppeals = Object.freeze({
    appealOptions: function () {
      return studentObject("studentAppealOptions").then(function (v) {
        if (!Array.isArray(v.categories) || !Array.isArray(v.classes) || !v.student) throw failure("BAD_RESPONSE", "Supabase returned an invalid appeal form.");
        return v;
      });
    },
    appealClassmates: function (classId) {
      return rpc("student", "studentAppealClassmates", { p_class_id: classId }).then(function (v) { return rowsFrom(v, RPCS.studentAppealClassmates); });
    },
    // input: { kind, category, classId, examId, unverifiedClass, summary, description, incidentDate,
    //          contactMethod, classmates, separate, idempotencyKey }   rejects SIMILAR_OPEN (details.reference)
    submitAppeal: function (input) { return studentObject("studentSubmitAppeal", { p: input || {} }); },
    listAppeals: function () {
      return studentObject("studentListAppeals").then(function (v) {
        if (!Array.isArray(v.items) || !Array.isArray(v.invitations)) throw failure("BAD_RESPONSE", "Supabase returned an invalid appeal list.");
        return v;
      });
    },
    getAppeal: function (reference) { return studentObject("studentGetAppeal", { p_reference: String(reference || "") }); },
    respondAppealInvitation: function (reference, affected) {
      return studentObject("studentRespondAppealInvitation", { p_reference: String(reference || ""), p_affected: !!affected });
    },
    replyAppeal: function (reference, message, isPrivate, idempotencyKey) {
      return studentObject("studentReplyAppeal", { p_reference: String(reference || ""), p_message: String(message || ""),
        p_private: !!isPrivate, p_idempotency_key: idempotencyKey });
    },
    requestAppealReopen: function (reference, reason) {
      return studentObject("studentRequestAppealReopen", { p_reference: String(reference || ""), p_reason: String(reason || "") });
    },
    // The student's own recorded examination events, to attach to an appeal.
    listMyViolations: function (examId) {
      return rpc("student", "studentListMyViolations", { p: examId ? { examId: examId } : {} }).then(function (v) { return rowsFrom(v, RPCS.studentListMyViolations); });
    },
    linkAppealViolations: function (reference, ids) {
      return studentObject("studentLinkAppealViolations", { p_reference: String(reference || ""), p_ids: (Array.isArray(ids) ? ids : []).slice(0, 50) });
    },
    appealViolations: function (reference) {
      return rpc("student", "studentAppealViolations", { p_reference: String(reference || "") }).then(function (v) { return rowsFrom(v, RPCS.studentAppealViolations); });
    },
    checkAppealFile: appealFileProblem,
    uploadAppealFile: function (appealId, messageId, file, idempotencyKey) { return uploadAppealFile("student", appealId, messageId, file, idempotencyKey); },
    getAppealFile: function (file) { return downloadAppealFile(file, "student"); },
    listNotifications: function () {
      return rpc("student", "studentListNotifications", {}).then(function (v) { return rowsFrom(v, RPCS.studentListNotifications); });
    },
    // ids: an array, or "all".
    markNotificationsRead: function (ids) {
      return studentObject("studentMarkNotificationsRead", { p_ids: ids === "all" ? null : (Array.isArray(ids) ? ids : []).slice(0, 200) });
    },
  });

  ExamApp.portalAcademicApi = Object.freeze({
    /* For the Realtime connection (js/services/realtime-channel.js): the
       project address, public key and the signed-in user's current token,
       refreshed when it is about to expire. */
    connection: function (portal) {
      return authorized(portal).then(function (c) {
        return { url: c.config.url, anonKey: c.config.anonKey, token: c.tokenSession.access_token };
      });
    },
    student: Object.freeze(Object.assign({}, student, studentExams, studentAppeals)),
    teacher: Object.freeze(Object.assign({}, teacher, {
      checkAppealFile: appealFileProblem,
      uploadAppealFile: function (appealId, messageId, file, idempotencyKey) { return uploadAppealFile("teacher", appealId, messageId, file, idempotencyKey); },
      getAppealFile: function (file) { return downloadAppealFile(file, "teacher"); },
    })),
  });
})(window.ExamApp);
