(function (ExamApp) {
  "use strict";

  var BUCKET = "portal-profile-photos";
  var OBJECT_NAME = "avatar.jpg";
  var MAX_SOURCE_BYTES = 5 * 1024 * 1024;
  var MAX_OUTPUT_BYTES = 1024 * 1024;
  var MAX_PIXELS = 20000000;

  function failure(response) {
    return response.text().then(function (text) {
      var body;
      try { body = text ? JSON.parse(text) : {}; } catch (e) { body = {}; }
      var message = body && (body.message || body.error || body.error_description);
      throw new ExamApp.ApiError(
        response.status === 401 ? "SESSION_INVALID" : response.status === 403 ? "ACCESS_DENIED" :
          response.status === 404 ? "PHOTO_NOT_FOUND" : "PHOTO_FAILED",
        typeof message === "string" ? message : "The profile photo could not be loaded or saved.",
        { status: response.status },
      );
    });
  }

  function portalAuth(portal) {
    if (portal === "student") return ExamApp.auth;
    if (portal === "teacher") return ExamApp.teacherAuth;
    throw new ExamApp.ApiError("INVALID_PORTAL", "This portal cannot manage profile photos.");
  }

  function authorized(portal) {
    var auth = portalAuth(portal);
    var session = auth.getSession();
    var cfg = ExamApp.supabaseConfig;
    if (!session || !session.identityUserId || !session.identitySession || !cfg) {
      return Promise.reject(new ExamApp.ApiError(
        "CLOUD_SESSION_REQUIRED",
        "Profile photos require a database-backed sign-in. Demo accounts cannot upload photos to Supabase.",
      ));
    }

    var tokenSession = session.identitySession;
    if (tokenSession.expires_at * 1000 > Date.now() + 60000) {
      return Promise.resolve({ auth: auth, session: session, config: cfg });
    }
    if (!tokenSession.refresh_token) {
      return Promise.reject(new ExamApp.ApiError("SESSION_INVALID", "Your Supabase session expired. Sign in again."));
    }
    return ExamApp.portalIdentityAuth.refreshSession(tokenSession.refresh_token).then(function (refreshed) {
      session = auth.updateIdentitySession(refreshed);
      return { auth: auth, session: session, config: cfg };
    });
  }

  function objectUrl(context, authenticated) {
    var path = context.session.identityUserId + "/" + OBJECT_NAME;
    return context.config.url.replace(/\/+$/, "") + "/storage/v1/object/" +
      (authenticated ? "authenticated/" : "") + BUCKET + "/" + path;
  }

  function headers(context, contentType) {
    var result = {
      apikey: context.config.anonKey,
      Authorization: "Bearer " + context.session.identitySession.access_token,
    };
    if (contentType) result["Content-Type"] = contentType;
    return result;
  }

  function prepareImage(file) {
    if (!file || (file.type !== "image/jpeg" && file.type !== "image/png")) {
      return Promise.reject(new ExamApp.ApiError("INVALID_FILE", "Choose a JPEG or PNG image."));
    }
    if (file.size > MAX_SOURCE_BYTES) {
      return Promise.reject(new ExamApp.ApiError("FILE_TOO_LARGE", "Choose an image smaller than 5 MB."));
    }
    if (typeof createImageBitmap !== "function") {
      return Promise.reject(new ExamApp.ApiError("IMAGE_PROCESSING_UNAVAILABLE", "Your browser cannot prepare profile photos. Use an up-to-date browser."));
    }
    return createImageBitmap(file).then(function (bitmap) {
      if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > MAX_PIXELS) {
        bitmap.close();
        throw new ExamApp.ApiError("INVALID_IMAGE", "This image is too large to process. Choose a smaller image.");
      }
      var scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      var context = canvas.getContext("2d");
      if (!context) {
        bitmap.close();
        throw new ExamApp.ApiError("IMAGE_PROCESSING_FAILED", "Your browser could not process this image.");
      }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (blob) {
          if (!blob) {
            reject(new ExamApp.ApiError("IMAGE_PROCESSING_FAILED", "Your browser could not process this image."));
          } else if (blob.size > MAX_OUTPUT_BYTES) {
            reject(new ExamApp.ApiError("FILE_TOO_LARGE", "The processed image is still too large. Choose a simpler image."));
          } else {
            resolve(blob);
          }
        }, "image/jpeg", 0.82);
      });
    }).catch(function (error) {
      if (error instanceof ExamApp.ApiError) throw error;
      throw new ExamApp.ApiError("INVALID_IMAGE", "This image could not be opened. Choose a valid JPEG or PNG file.");
    });
  }

  function load(portal) {
    return authorized(portal).then(function (context) {
      return fetch(objectUrl(context, true) + "?t=" + Date.now(), { headers: headers(context) }).then(function (response) {
        if (response.status === 404) return null;
        if (!response.ok) return failure(response);
        return response.blob();
      });
    }).catch(function (error) {
      if (error && error.code === "PHOTO_NOT_FOUND") return null;
      throw error;
    });
  }

  function upload(portal, file) {
    return prepareImage(file).then(function (blob) {
      return authorized(portal).then(function (context) {
        var uploadHeaders = headers(context, "image/jpeg");
        uploadHeaders["x-upsert"] = "true";
        return fetch(objectUrl(context), {
          method: "POST",
          headers: uploadHeaders,
          body: blob,
        }).then(function (response) {
          return response.ok ? true : failure(response);
        });
      });
    });
  }

  function remove(portal) {
    return authorized(portal).then(function (context) {
      return fetch(context.config.url.replace(/\/+$/, "") + "/storage/v1/object/" + BUCKET, {
        method: "DELETE",
        headers: headers(context, "application/json"),
        body: JSON.stringify({ prefixes: [context.session.identityUserId + "/" + OBJECT_NAME] }),
      }).then(function (response) {
        return response.ok ? true : failure(response);
      });
    });
  }

  ExamApp.portalProfilePhoto = Object.freeze({ load: load, upload: upload, remove: remove });
})(window.ExamApp);
