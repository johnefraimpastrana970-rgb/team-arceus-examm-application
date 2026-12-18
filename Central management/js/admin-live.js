(function (ExamApp) {
  "use strict";

  var config = ExamApp.supabaseConfig;
  var auth = ExamApp.adminAuth;
  var csv = ExamApp.adminCsv;
  var labels = {
    "auth.sign-in": "Signed in",
    "auth.sign-out": "Signed out",
    "auth.password-set": "Created password",
    "auth.password-change": "Changed password",
    "auth.password-reset-request": "Requested password reset",
    "masterlist.add": "Added student",
    "masterlist.edit": "Edited student",
    "masterlist.import": "Imported masterlist",
    "masterlist.preview": "Checked a masterlist file",
    "masterlist.export": "Exported masterlist",
    "student.view": "Viewed student record",
    "teachers.add": "Added teacher",
    "teachers.edit": "Edited teacher",
    "teachers.import": "Imported teacher masterlist",
    "teachers.preview": "Checked a teacher masterlist file",
    "teachers.export": "Exported teacher masterlist",
    "teacher.view": "Viewed teacher record",
    "appeal.view": "Opened an appeal",
    "appeal.review": "Reviewed a teacher appeal",
    "appeal.submit": "Sent an appeal",
    "appeal.reply": "Replied to an appeal",
    "appeal.respond": "Replied to own appeal",
    "appeal.participation": "Answered a group appeal",
    "appeal.reopen-request": "Asked to reopen an appeal",
    "appeal.file.upload": "Attached a file to an appeal",
    "appeal.student-start": "Started reviewing a student appeal",
    "appeal.student-reply": "Replied to a student appeal",
    "appeal.student-ask": "Asked a student for information",
    "appeal.student-resolve": "Resolved a student appeal",
    "appeal.student-escalate": "Escalated a student appeal",
    "appeal.student-admin": "Wrote to the Super Admin about an appeal",
    "appeal.student-note": "Added a teacher note to an appeal",
    "appeal.message": "Replied to an appeal",
    "appeal.acknowledgment": "Acknowledged an appeal",
    "appeal.info-request": "Asked for information on an appeal",
    "appeal.under-investigation": "Started an appeal investigation",
    "appeal.investigate": "Saved an appeal investigation",
    "appeal.decision": "Sent a decision on an appeal",
    "appeal.approved": "Approved an appeal",
    "appeal.rejected": "Rejected an appeal",
    "appeal.resolved": "Resolved an appeal",
    "appeal.reopened": "Reopened an appeal",
    "appeal.keep-closed": "Kept an appeal closed",
    "appeal.take-over": "Took over an appeal from a teacher",
    "appeal.note": "Added a Super Admin note to an appeal",
    "appeal.assign": "Assigned an appeal",
    "appeal.category-add": "Added an appeal category",
    "appeal.category-edit": "Edited an appeal category",
    "appeal.related-dismiss": "Marked appeals as not related",
    "appeal.monitor-settings": "Changed when related appeals are suggested",
    "appeal.incident-create": "Created an appeal incident",
    "appeal.incident-edit": "Edited an appeal incident",
    "appeal.incident-link": "Added appeals to an incident",
    "appeal.incident-unlink": "Removed appeals from an incident",
    "appeal.incident-message": "Sent a message to the appeals of an incident",
    "class-masterlist.view": "Viewed class masterlist",
    "import.cancel": "Cancelled a masterlist import",
    "import.template-save": "Saved a column mapping",
    "import.template-delete": "Deleted a column mapping",
    "admin.added": "Added a Super Admin",
    "admin.enabled": "Turned on a Super Admin",
    "admin.disabled": "Turned off a Super Admin",
  };

  function error(code, message, details) {
    return new ExamApp.ApiError(code, message, details);
  }

  function validatePassword(password) {
    password = String(password || "");
    if (password.length < ExamApp.adminConfig.passwordMinLength) {
      return error("WEAK_PASSWORD", "Use at least " + ExamApp.adminConfig.passwordMinLength + " characters.");
    }
    if (password.length > 128) return error("WEAK_PASSWORD", "Use at most 128 characters.");
    return null;
  }

  function apiError(status, body, context) {
    var message = body && (body.message || body.msg || body.error_description || body.error) || "The database request failed.";
    var match = /^\[([A-Z_]+)\]\s*/.exec(message);
    var code = match ? match[1] : "";
    if (match) message = message.slice(match[0].length);
    if (!code && context === "sign-in" && status === 400) code = "INVALID_CREDENTIALS";
    if (!code && context === "refresh" && (status === 400 || status === 401)) code = "ADMIN_SESSION_INVALID";
    if (!code && status === 401) code = context === "sign-in" ? "INVALID_CREDENTIALS" : "ADMIN_SESSION_INVALID";
    if (!code && status === 403) code = "NOT_ALLOWED";
    if (!code && status === 404) {
      code = "MIGRATION_REQUIRED";
      if (body && body.code === "PGRST202") message = "This feature needs a database update that has not been installed yet. Ask the project owner to apply the latest Supabase migration.";
    }
    if (!code && status === 409) code = "CONFLICT";
    if (!code && status === 429) code = "RATE_LIMITED";
    if (!code && status >= 500) code = "SERVER_BUSY";
    if (!code) code = "REQUEST_FAILED";
    return error(code, message, body && (body.details || body.hint) ? { details: body.details, hint: body.hint } : undefined);
  }

  function request(path, options, context) {
    if (!config || !config.url || !config.anonKey) {
      return Promise.reject(error("CONFIG_MISSING", "Supabase URL or public anon key is not configured."));
    }
    options = options || {};
    var headers = { apikey: config.anonKey, Accept: "application/json" };
    if (options.token) headers.Authorization = "Bearer " + options.token;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    return fetch(config.url.replace(/\/$/, "") + path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }).then(function (response) {
      return response.text().then(function (text) {
        var body = null;
        if (text) {
          try { body = JSON.parse(text); }
          catch (e) { throw error("INVALID_RESPONSE", "Supabase returned an unreadable response."); }
        }
        if (!response.ok) throw apiError(response.status, body, context);
        return body;
      });
    }).catch(function (err) {
      if (err instanceof ExamApp.ApiError) throw err;
      throw error("NETWORK", "Unable to reach Supabase. Check your connection and try again.");
    });
  }

  function sessionData(payload) {
    var issued = Date.now();
    var expires = payload.expires_at ? Number(payload.expires_at) * 1000 : issued + Number(payload.expires_in || 3600) * 1000;
    var email = payload.user && payload.user.email ? payload.user.email.toLowerCase() : "";
    return {
      token: payload.access_token,
      refreshToken: payload.refresh_token,
      adminId: email,
      maskedEmail: email ? email.slice(0, 2) + "•••••@" + email.split("@")[1] : "",
      issuedAt: new Date(issued).toISOString(),
      expiresAt: new Date(expires).toISOString(),
    };
  }

  // Pages keep the token they were opened with; after a renewal it maps to the new one.
  var renewedAs = Object.create(null), renewing = null;

  function currentToken(token) {
    while (renewedAs[token]) token = renewedAs[token];
    var session = auth.getSession();
    if (!session || session.token !== token || !session.refreshToken ||
        !session.expiresAt || Date.parse(session.expiresAt) - Date.now() > 60000) {
      return Promise.resolve(token);
    }
    if (renewing) return renewing;
    return renewing = request("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: { refresh_token: session.refreshToken },
    }, "refresh").then(function (payload) {
      var renewed = sessionData(payload);
      auth.updateTokens(renewed);
      if (renewed.token !== token) renewedAs[token] = renewed.token;
      renewing = null;
      return renewed.token;
    }).catch(function (err) {
      renewing = null;
      if (err.code === "INVALID_CREDENTIALS" || err.code === "ADMIN_SESSION_INVALID") {
        throw error("ADMIN_SESSION_INVALID", "Your session has ended. Please sign in again.");
      }
      throw err;
    });
  }

  /* ---- Appeal evidence: private Storage bucket "appeal-files" -------------
     <appeal-id>/<random-uuid>.<ext>. Storage RLS decides; a file is listed
     only after admin_attach_appeal_file checked the stored object. */
  var APPEAL_BUCKET = "appeal-files", APPEAL_FILE_MAX = 10 * 1024 * 1024;
  var APPEAL_TYPES = {
    pdf: { mime: "application/pdf", magic: [0x25, 0x50, 0x44, 0x46] },
    png: { mime: "image/png", magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
    jpg: { mime: "image/jpeg", magic: [0xff, 0xd8, 0xff] },
    docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", magic: [0x50, 0x4b, 0x03, 0x04] },
  };
  function appealFileExt(name) {
    var m = /\.([A-Za-z0-9]+)$/.exec(String(name || "")), ext = m ? m[1].toLowerCase() : "";
    if (ext === "jpeg") ext = "jpg";
    return Object.prototype.hasOwnProperty.call(APPEAL_TYPES, ext) ? ext : "";
  }
  function appealFileProblem(file) {
    if (!file || !file.blob || typeof file.blob.slice !== "function") return error("VALIDATION", "Choose a file.");
    var name = String(file.name || "");
    if (!name || name.length > 200 || /[\/\\\u0000-\u001f]/.test(name)) return error("VALIDATION", "The file name must be 1 to 200 characters, without slashes.");
    if (!appealFileExt(name)) return error("FILE_TYPE", "“" + name + "” is not an allowed type. Allowed: PDF, PNG, JPEG or Word (.docx).");
    if (!file.blob.size) return error("VALIDATION", "“" + name + "” is empty.");
    if (file.blob.size > APPEAL_FILE_MAX) return error("FILE_TOO_LARGE", "“" + name + "” is larger than 10 MB.");
    return null;
  }
  function storage(method, path, init, token) {
    return currentToken(token).then(function (accessToken) {
      var controller = new AbortController(), timer = setTimeout(function () { controller.abort(); }, 120000);
      var headers = Object.assign({ apikey: config.anonKey, Authorization: "Bearer " + accessToken }, init && init.headers);
      return fetch(config.url.replace(/\/$/, "") + "/storage/v1/object/" + path, { method: method, headers: headers, body: init && init.body, signal: controller.signal })
        .then(function (response) {
          return response.blob().then(function (blob) {
            clearTimeout(timer);
            if (response.ok) return blob;
            return blob.text().then(function (text) {
              var body = {};
              try { body = JSON.parse(text) || {}; } catch (e) { /* not JSON */ }
              var status = Number(body.statusCode) || response.status;
              if (status === 401) throw error("ADMIN_SESSION_INVALID", "Your session has ended. Please sign in again.");
              if (status === 413) throw error("FILE_TOO_LARGE", "Files must be 10 MB or smaller.");
              if (status === 429) throw error("RATE_LIMITED", "Too many requests. Wait a moment and try again.");
              if (method === "GET") throw error("FILE_MISSING", "This file is not available.");
              if (status === 403) throw error("NOT_ALLOWED", "Files can only be added to open appeals.");
              throw error("UPLOAD_FAILED", "The file could not be stored. Try again.");
            });
          });
        }).catch(function (err) {
          clearTimeout(timer);
          if (err instanceof ExamApp.ApiError) throw err;
          throw err && err.name === "AbortError" ? error("TIMEOUT", "The file transfer timed out. Try again.")
            : error("NETWORK", "Unable to reach Supabase. Check your connection and try again.");
        });
    });
  }
  function uploadAppealFile(token, appealId, messageId, file) {
    var problem = appealFileProblem(file);
    if (problem) return Promise.reject(problem);
    var ext = appealFileExt(file.name), type = APPEAL_TYPES[ext], path = appealId + "/" + crypto.randomUUID() + "." + ext;
    return file.blob.slice(0, 8).arrayBuffer().then(function (buffer) {
      var bytes = new Uint8Array(buffer);
      if (!type.magic.every(function (v, i) { return bytes[i] === v; })) throw error("FILE_TYPE", "The file's content does not match its type. Nothing was uploaded.");
      return storage("POST", APPEAL_BUCKET + "/" + path, { headers: { "Content-Type": type.mime, "x-upsert": "false", "cache-control": "no-store" }, body: file.blob }, token);
    }).then(function () {
      return rpc("admin_attach_appeal_file", { p_appeal_id: appealId, p_message_id: messageId, p_path: path, p_name: file.name }, token).catch(function (err) {
        if (["NETWORK", "SERVER_BUSY", "RATE_LIMITED"].indexOf(err.code) !== -1) throw err;
        // Refused for good: remove the unregistered object (best effort).
        var rethrow = function () { throw err; };
        return storage("DELETE", APPEAL_BUCKET, { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: [path] }) }, token).then(rethrow, rethrow);
      });
    });
  }
  function getAppealFile(token, file) {
    var path = file && file.path;
    if (typeof path !== "string" || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|png|jpg|docx)$/.test(path)) return Promise.reject(error("VALIDATION", "This file cannot be opened."));
    return storage("GET", "authenticated/" + APPEAL_BUCKET + "/" + path, null, token).then(function (blob) { return { name: String(file.name || "attachment"), blob: blob }; });
  }

  function rpc(name, args, token) {
    var getToken = token ? currentToken(token) : Promise.resolve(null);
    return getToken.then(function (accessToken) {
      return request("/rest/v1/rpc/" + encodeURIComponent(name), {
        method: "POST",
        token: accessToken,
        body: args || {},
      });
    });
  }

  function signIn(email, password, recordSignIn) {
    return request("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: { email: String(email || "").trim().toLowerCase(), password: password },
    }, "sign-in").then(function (payload) {
      var session = sessionData(payload);
      return rpc(recordSignIn ? "admin_record_sign_in" : "admin_profile", {}, session.token).then(function (profile) {
        session.adminId = profile.adminId;
        session.maskedEmail = profile.maskedEmail;
        return { session: session };
      });
    });
  }

  function exportFile(name, rows, columns) {
    var today = new Date().toISOString().slice(0, 10);
    return {
      fileName: name + "-" + today + ".csv",
      csv: csv.toCsv(columns, rows),
    };
  }

  function mapActivity(result) {
    result.items = result.items.map(function (item) {
      item.label = labels[item.action] || item.action;
      return item;
    });
    return result;
  }

  var adapter = {
    checkAccount: function (email) {
      return rpc("admin_check_account", { p_email: String(email || "").trim().toLowerCase() });
    },
    setInitialPassword: function (email, password) {
      var passwordError = validatePassword(password);
      if (passwordError) return Promise.reject(passwordError);
      var redirect = encodeURIComponent(new URL(ExamApp.adminConfig.routes.signIn, window.location.href).href);
      return request("/auth/v1/signup?redirect_to=" + redirect, {
        method: "POST",
        body: { email: String(email || "").trim().toLowerCase(), password: password },
      }).then(function (payload) {
        if (!payload.access_token && payload.user && Array.isArray(payload.user.identities) && !payload.user.identities.length) {
          return request("/auth/v1/recover?redirect_to=" + redirect, {
            method: "POST",
            body: { email: String(email || "").trim().toLowerCase() },
          }).then(function () { return { confirmationRequired: true }; });
        }
        if (!payload.access_token) return { confirmationRequired: true };
        var session = sessionData(payload);
        return rpc("admin_record_sign_in", {}, session.token).then(function (profile) {
          session.adminId = profile.adminId;
          session.maskedEmail = profile.maskedEmail;
          return rpc("admin_record_event", { p_action: "auth.password-set" }, session.token).then(function () {
            return { session: session };
          });
        });
      });
    },
    signIn: function (email, password) {
      return signIn(email, password, true);
    },
    changePassword: function (token, currentPassword, newPassword) {
      if (!currentPassword) return Promise.reject(error("VALIDATION", "Enter your current password."));
      var passwordError = validatePassword(newPassword);
      if (passwordError) return Promise.reject(passwordError);
      var session = auth.getSession();
      if (!session || session.token !== token) return Promise.reject(error("ADMIN_SESSION_INVALID", "Your session has ended. Please sign in again."));
      return request("/auth/v1/token?grant_type=password", {
        method: "POST",
        body: { email: session.adminId, password: currentPassword },
      }, "sign-in").then(function (payload) {
        var renewed = sessionData(payload);
        auth.updateTokens(renewed);
        return request("/auth/v1/user", {
          method: "PUT",
          token: renewed.token,
          body: { password: newPassword },
        }).then(function () {
          return rpc("admin_record_event", { p_action: "auth.password-change" }, renewed.token);
        }).then(function () { return { changed: true }; });
      });
    },
    completePasswordRecovery: function (accessToken, newPassword) {
      var passwordError = validatePassword(newPassword);
      if (passwordError) return Promise.reject(passwordError);
      return request("/auth/v1/user", {
        method: "PUT",
        token: accessToken,
        body: { password: newPassword },
      }).then(function () {
        return rpc("admin_record_event", { p_action: "auth.password-change" }, accessToken);
      }).then(function () { return { changed: true }; });
    },
    listAdmins: function (token) {
      return rpc("admin_list_admins", {}, token);
    },
    resetAdminPassword: function (token, adminId) {
      return rpc("admin_password_reset_target", { p_admin_id: adminId }, token).then(function (email) {
        var redirect = encodeURIComponent(new URL(ExamApp.adminConfig.routes.signIn, window.location.href).href);
        return request("/auth/v1/recover?redirect_to=" + redirect, {
          method: "POST",
          body: { email: email },
        }).then(function () { return { reset: true, email: email }; });
      });
    },
    getProfile: function (token) {
      return rpc("admin_profile", {}, token);
    },
    endSession: function (token) {
      return currentToken(token).then(function (accessToken) {
        return rpc("admin_record_event", { p_action: "auth.sign-out" }, accessToken).then(function () {
          return request("/auth/v1/logout", { method: "POST", token: accessToken });
        }).then(function () { return { ended: true }; });
      });
    },
    getOverview: function (token) {
      return rpc("admin_overview", {}, token).then(function (result) {
        result.activity = result.activity.map(function (item) {
          item.label = labels[item.action] || item.action;
          return item;
        });
        return result;
      });
    },
    listMasterlist: function (token, options) {
      options = options || {};
      return rpc("admin_list_students", {
        p_q: options.q || null,
        p_status: options.status || null,
        p_program: options.program || null,
        p_account: options.account || null,
        p_page: options.page || 1,
        p_page_size: options.pageSize || ExamApp.adminConfig.pageSize,
      }, token);
    },
    getStudent: function (token, studentId) {
      return rpc("admin_get_student", { p_student_id: studentId }, token);
    },
    saveStudent: function (token, input) {
      return rpc("admin_save_student", { p: input }, token);
    },
    importMasterlist: function (token, input) {
      return rpc("admin_import_students", {
        p_rows: input.rows,
        p_apply: !!input.apply,
        p_file_name: input.fileName,
        p_idempotency_key: input.idempotencyKey || null,
      }, token);
    },
    exportMasterlist: function (token) {
      return rpc("admin_export_students", {}, token).then(function (rows) {
        return exportFile("central-masterlist", rows, ExamApp.adminConfig.csvColumns);
      });
    },
    listTeachers: function (token, options) {
      options = options || {};
      return rpc("admin_list_teachers", {
        p_q: options.q || null,
        p_status: options.status || null,
        p_department: options.department || null,
        p_page: options.page || 1,
        p_page_size: options.pageSize || ExamApp.adminConfig.pageSize,
      }, token);
    },
    getTeacher: function (token, employeeId) {
      return rpc("admin_get_teacher", { p_employee_id: employeeId }, token);
    },
    saveTeacher: function (token, input) {
      var expectedEmployeeId = String(input.employeeId || "").replace(/\s/g, "").toUpperCase();
      return rpc("admin_save_teacher", { p: input }, token).then(function (result) {
        if (!result || !result.teacher || result.teacher.employeeId !== expectedEmployeeId) {
          throw error("SAVE_NOT_CONFIRMED", "Supabase did not confirm that the teacher record was saved.");
        }
        return result;
      });
    },
    importTeachers: function (token, input) {
      return rpc("admin_import_teachers", {
        p_rows: input.rows,
        p_apply: !!input.apply,
        p_file_name: input.fileName,
        p_idempotency_key: input.idempotencyKey || null,
      }, token);
    },
    exportTeachers: function (token) {
      return rpc("admin_export_teachers", {}, token).then(function (rows) {
        return exportFile("teacher-masterlist", rows, ExamApp.adminConfig.teacherCsvColumns);
      });
    },
    listAcademicAssignments: function (token, options) {
      options = options || {};
      return rpc("admin_list_academic_assignments", {
        p_status: options.status || null,
        p_q: options.q || null,
        p_page: options.page || 1,
        p_page_size: options.pageSize || ExamApp.adminConfig.pageSize,
      }, token);
    },
    listExamReviews: function (token) {
      return rpc("admin_list_exam_reviews", {}, token).then(function (reviews) {
        if (!Array.isArray(reviews)) throw error("INVALID_RESPONSE", "Supabase returned an invalid examination review queue.");
        return reviews;
      });
    },
    decideExam: function (token, input) {
      if (!input || typeof input.examId !== "string" ||
          (input.decision !== "approve" && input.decision !== "return")) {
        return Promise.reject(error("VALIDATION", "Choose an examination and a review decision."));
      }
      return rpc("admin_decide_exam", {
        p_exam_id: input.examId,
        p_decision: input.decision,
        p_note: input.note || null,
      }, token);
    },
    saveAcademicAssignment: function (token, input) {
      return rpc("admin_save_academic_assignment", { p: input }, token);
    },
    setAcademicAssignmentStatus: function (token, input) {
      return rpc("admin_set_academic_assignment_status", { p_assignment_id: input.assignmentId, p_status: input.status }, token);
    },
    retryAcademicProvisioning: function (token, assignmentId) {
      return rpc("admin_retry_academic_provisioning", { p_assignment_id: assignmentId }, token);
    },
    previewAcademicAssignments: function (token, input) {
      return rpc("admin_import_academic_assignments", { p_rows: input.rows, p_apply: false, p_idempotency_key: null }, token);
    },
    importAcademicAssignments: function (token, input) {
      return rpc("admin_import_academic_assignments", {
        p_rows: input.rows,
        p_apply: true,
        p_idempotency_key: input.idempotencyKey,
      }, token);
    },
    listClassMasterlists: function (token) {
      return rpc("admin_list_class_masterlists", {}, token);
    },
    getClassMasterlist: function (token, classId) {
      return rpc("admin_get_class_masterlist", { p_class_id: classId }, token);
    },
    listActivity: function (token, options) {
      options = options || {};
      return rpc("admin_list_activity", {
        p_page: options.page || 1,
        p_page_size: options.pageSize || ExamApp.adminConfig.pageSize,
      }, token).then(mapActivity);
    },
    listAppeals: function (token, options) {
      return rpc("admin_list_appeals", { p: Object.assign({ pageSize: ExamApp.adminConfig.pageSize }, options) }, token);
    },
    getAppealFilters: function (token) { return rpc("admin_appeal_filters", {}, token); },
    getAppeal: function (token, reference) { return rpc("admin_open_appeal", { p_reference: String(reference || "") }, token); },
    getAppealRecords: function (token, reference) { return rpc("admin_appeal_records", { p_reference: String(reference || "") }, token); },
    respondAppeal: function (token, input) { return rpc("admin_respond_appeal", { p: input }, token); },
    investigateAppeal: function (token, input) { return rpc("admin_investigate_appeal", { p: input }, token); },
    assignAppeal: function (token, input) { return rpc("admin_assign_appeal", { p: input }, token); },
    uploadAppealFile: uploadAppealFile,
    getAppealFile: getAppealFile,
    listAppealCategories: function (token) { return rpc("admin_appeal_categories", {}, token); },
    saveAppealCategory: function (token, input) { return rpc("admin_save_appeal_category", { p: input }, token); },
    listRelatedAppeals: function (token, input) { return rpc("admin_related_appeals", { p: input || {} }, token); },
    dismissRelatedAppeals: function (token, input) { return rpc("admin_dismiss_related_appeals", { p: input || {} }, token); },
    saveAppealMonitor: function (token, input) { return rpc("admin_save_appeal_monitor", { p: input || {} }, token); },
    listAppealIncidents: function (token, input) { return rpc("admin_list_appeal_incidents", { p: input || {} }, token); },
    getAppealIncident: function (token, reference) { return rpc("admin_open_appeal_incident", { p_reference: String(reference || "") }, token); },
    saveAppealIncident: function (token, input) { return rpc("admin_save_appeal_incident", { p: input || {} }, token); },
    linkAppealIncident: function (token, input) { return rpc("admin_link_appeal_incident", { p: input || {} }, token); },
    replyAppealIncident: function (token, input) { return rpc("admin_reply_appeal_incident", { p: input || {} }, token); },
    getAppealRelated: function (token, reference) { return rpc("admin_appeal_related", { p_reference: String(reference || "") }, token); },
    getAppealSections: function (token, input) { return rpc("admin_appeal_sections", { p: input || {} }, token); },
    getAppealReport: function (token, input) { return rpc("admin_appeal_report", { p: input || {} }, token); },
    addAdmin: function (token, email) {
      return rpc("admin_add_admin", { p_email: String(email || "").trim().toLowerCase() }, token);
    },
    setAdminActive: function (token, email, active) {
      return rpc("admin_set_admin_active", { p_email: String(email || ""), p_active: !!active }, token);
    },
    listAllClasses: function (token, options) {
      options = options || {};
      return rpc("admin_list_classes", { p_q: options.q || null, p_status: options.status || null,
        p_page: options.page || 1, p_page_size: options.pageSize || ExamApp.adminConfig.pageSize }, token);
    },
    listAllExams: function (token, options) {
      options = options || {};
      return rpc("admin_list_exams", { p_q: options.q || null, p_status: options.status || null,
        p_page: options.page || 1, p_page_size: options.pageSize || ExamApp.adminConfig.pageSize }, token);
    },
    listViolations: function (token, input) { return rpc("admin_list_violations", { p: input || {} }, token); },
    getViolationSummary: function (token, input) { return rpc("admin_violation_summary", { p: input || {} }, token); },
    getStudentViolationHistory: function (token, examId, studentId) {
      return rpc("admin_student_violation_history", { p_exam_id: examId, p_student_id: String(studentId || "") }, token);
    },
    reviewViolation: function (token, input) { return rpc("admin_review_violation", { p: input || {} }, token); },
    logViolationReport: function (token, input) { return rpc("admin_log_violation_report", { p: input || {} }, token); },
    getAppealViolations: function (token, reference) { return rpc("admin_appeal_violations", { p_reference: String(reference || "") }, token); },
    getLiveMonitoring: function (token) { return rpc("admin_live_monitoring", {}, token); },
    getSecurityOverview: function (token) { return rpc("admin_security_overview", {}, token); },
    listIncidents: function (token, days) { return rpc("admin_list_incidents", { p_days: days || 30 }, token); },
    getSystemHealth: function (token) { return rpc("admin_system_health", {}, token); },
    getReports: function (token) { return rpc("admin_reports", {}, token); },
    importPreview: function (token, input) {
      return rpc("admin_import_preview", {
        p_kind: input.kind,
        p_rows: input.rows,
        p_file_name: input.fileName || "",
        p_file_sha256: input.fileSha256 || "",
        p_mapping: input.mapping || {},
      }, token);
    },
    importCommit: function (token, batchId) {
      return rpc("admin_import_commit", { p_batch_id: batchId }, token);
    },
    importCancel: function (token, batchId) {
      return rpc("admin_import_cancel", { p_batch_id: batchId }, token);
    },
    listImports: function (token, options) {
      options = options || {};
      return rpc("admin_list_imports", {
        p_kind: options.kind || null,
        p_status: options.status || null,
        p_from: options.from || null,
        p_to: options.to || null,
        p_page: options.page || 1,
        p_page_size: options.pageSize || ExamApp.adminConfig.pageSize,
      }, token);
    },
    getImport: function (token, batchId, options) {
      options = options || {};
      return rpc("admin_get_import", {
        p_batch_id: batchId,
        p_filter: options.filter || null,
        p_page: options.page || 1,
        p_page_size: options.pageSize || 50,
      }, token);
    },
    listColumnTemplates: function (token, kind) {
      return rpc("admin_list_column_templates", { p_kind: kind }, token);
    },
    saveColumnTemplate: function (token, input) {
      return rpc("admin_save_column_template", { p_kind: input.kind, p_name: input.name, p_mapping: input.mapping }, token);
    },
    deleteColumnTemplate: function (token, id) {
      return rpc("admin_delete_column_template", { p_id: id }, token);
    },
  };

  ExamApp.adminApi.registerAdapter("live", adapter);

  ExamApp.checkAdminAppealFile = appealFileProblem;
  /* For js/services/realtime-channel.js: the signed-in Super Admin's socket details. */
  ExamApp.adminLive = Object.freeze({
    connection: function () {
      var session = auth.getSession();
      if (!session || !session.token) return Promise.reject(error("ADMIN_SESSION_INVALID", "Your session has ended. Please sign in again."));
      return currentToken(session.token).then(function (token) { return { url: config.url, anonKey: config.anonKey, token: token }; });
    },
  });
  /* The header bell. js/ops/admin-ops-api.js, loaded after this file, registers it. */
  ExamApp.adminLiveOps = {
    mode: "live",
    listNotifications: function (token) {
      return rpc("admin_list_notices", {}, token).then(function (r) {
        return { unread: r.unread, overdue: r.overdue, items: r.items.map(function (n) {
          return { id: n.id, severity: n.priority === "high" ? "high" : "info", source: "Appeals", at: n.at, title: n.title, text: n.body, read: n.read,
            href: n.appealRef ? ExamApp.adminConfig.routes.requests + "?ref=" + encodeURIComponent(n.appealRef) : n.view ? ExamApp.adminConfig.routes.requests + "?view=" + encodeURIComponent(n.view) : "" };
        }) };
      });
    },
    markNotificationRead: function (token, id) { return rpc("admin_mark_notices_read", { p_ids: [id] }, token).then(function () { return { id: id, read: true }; }); },
    markAllNotificationsRead: function (token) { return rpc("admin_mark_notices_read", { p_ids: null }, token); },
  };
})(window.ExamApp);
