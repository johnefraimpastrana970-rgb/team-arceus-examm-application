/* ==========================================================================
   Validation — pure functions, no DOM access.
   Each validator returns an error message string, or "" when valid.
   Client-side checks are for feedback only; the server must re-validate.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var rules = ExamApp.config.validation;
  var otpRules = ExamApp.config.otp;

  function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  var LOCAL_PART = "[a-z0-9](?:[a-z0-9._+-]*[a-z0-9])?";
  var anyEmail = new RegExp("^" + LOCAL_PART + "@[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.[a-z]{2,}$", "i");
  var gclassEmail = new RegExp(
    "^" + LOCAL_PART + "@(?:" + rules.gclassEmailDomains.map(escapeRegExp).join("|") + ")$",
    "i"
  );

  function normalizeEmail(value) {
    return String(value || "").trim().toLowerCase();
  }

  function normalizeStudentId(value) {
    return String(value || "").trim().toUpperCase();
  }

  function studentId(value) {
    var v = String(value || "").trim();
    if (!v) return "Student ID is required.";
    if (/\s/.test(v)) return "Student ID must not contain spaces.";
    if (!/^[A-Za-z0-9-]{3,24}$/.test(v)) return "Student ID may only contain letters, numbers and hyphens.";
    if (rules.studentIdPattern && !rules.studentIdPattern.test(v)) return rules.studentIdFormatMessage;
    return "";
  }

  function gclass(value, label) {
    var v = normalizeEmail(value);
    label = label || "Google Classroom Gmail";
    if (!v) return label + " is required.";
    if (!gclassEmail.test(v)) {
      return "Enter a valid " + rules.gclassEmailDomains.map(function (d) { return "@" + d; }).join(" or ") + " address.";
    }
    return "";
  }

  /* Optional e-mail: blank is fine; otherwise must be valid and differ from `other`. */
  function optionalEmail(value, other) {
    var v = normalizeEmail(value);
    if (!v) return "";
    if (!anyEmail.test(v)) return "Enter a valid e-mail address.";
    if (other && v === normalizeEmail(other)) return "Recovery e-mail must be different from your Google Classroom Gmail.";
    return "";
  }

  function requiredEmail(value) {
    var v = normalizeEmail(value);
    if (!v) return "E-mail is required.";
    return anyEmail.test(v) ? "" : "Enter a valid e-mail address.";
  }

  /* Optional phone. Accepts PH mobile formats: 09XXXXXXXXX or +639XXXXXXXXX. */
  function normalizePhone(value) {
    var v = String(value || "").replace(/[\s()-]/g, "");
    if (/^09\d{9}$/.test(v)) return "+63" + v.slice(1);
    return v;
  }

  function optionalPhone(value) {
    var v = String(value || "").trim();
    if (!v) return "";
    return /^\+639\d{9}$/.test(normalizePhone(v)) ? "" : "Enter a PH mobile number, e.g. 0917 123 4567.";
  }

  function otp(value, length) {
    var v = String(value || "");
    var expectedLength = Number.isInteger(length) && length > 0 ? length : otpRules.length;
    if (v.length !== expectedLength) return "Enter all " + expectedLength + " digits.";
    return /^\d+$/.test(v) ? "" : "The code contains digits only.";
  }

  function required(value, label) {
    return String(value || "").trim() ? "" : label + " is required.";
  }

  function explanation(value) {
    var v = String(value || "").trim();
    if (!v) return "Supporting explanation is required.";
    if (v.length < rules.appealExplanationMin) return "Please write at least " + rules.appealExplanationMin + " characters.";
    if (v.length > rules.appealExplanationMax) return "Please keep it under " + rules.appealExplanationMax + " characters.";
    return "";
  }

  ExamApp.validate = Object.freeze({
    normalizeEmail: normalizeEmail,
    normalizeStudentId: normalizeStudentId,
    normalizePhone: normalizePhone,
    studentId: studentId,
    gclassEmail: gclass,
    optionalEmail: optionalEmail,
    requiredEmail: requiredEmail,
    optionalPhone: optionalPhone,
    otp: otp,
    required: required,
    explanation: explanation,
  });
})(window.ExamApp);
