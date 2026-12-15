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
    "appeal.view": "Opened a teacher appeal",
    "appeal.review": "Reviewed a teacher appeal",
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

  function currentToken(token) {
    var session = auth.getSession();
    if (!session || session.token !== token || !session.refreshToken ||
        !session.expiresAt || Date.parse(session.expiresAt) - Date.now() > 60000) {
      return Promise.resolve(token);
    }
    return request("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: { refresh_token: session.refreshToken },
    }, "refresh").then(function (payload) {
      var renewed = sessionData(payload);
      auth.updateTokens(renewed);
      return renewed.token;
    }).catch(function (err) {
      if (err.code === "INVALID_CREDENTIALS" || err.code === "ADMIN_SESSION_INVALID") {
        throw error("ADMIN_SESSION_INVALID", "Your session has ended. Please sign in again.");
      }
      throw err;
    });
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
    listTeacherAppeals: function (token, options) {
      options = options || {};
      return rpc("admin_list_teacher_appeals", {
        p_status: options.status || null,
        p_q: options.q || null,
        p_page: options.page || 1,
        p_page_size: options.pageSize || ExamApp.adminConfig.pageSize,
      }, token);
    },
    getTeacherAppeal: function (token, reference) {
      return rpc("admin_get_teacher_appeal", { p_reference: String(reference || "") }, token);
    },
    reviewTeacherAppeal: function (token, input) {
      input = input || {};
      if (typeof input.reference !== "string" || !input.status || !input.updatedAt) {
        return Promise.reject(error("VALIDATION", "Choose an appeal and a new status."));
      }
      return rpc("admin_review_teacher_appeal", {
        p_reference: input.reference,
        p_status: input.status,
        p_response: input.response || null,
        p_updated_at: input.updatedAt,
      }, token);
    },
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
})(window.ExamApp);
