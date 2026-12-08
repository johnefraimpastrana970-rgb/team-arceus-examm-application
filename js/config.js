/* ==========================================================================
   App configuration — single place for routes, auth policy and validation.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  ExamApp.config = Object.freeze({
    /* "mock"  → js/services/mock-api.js (browser-only simulation, NOT secure)
       "live"  → a real adapter must be registered in js/services/api.js     */
    mode: "mock",

    /* Layout: pages, css/ and img/ live in "student access/"; js/ is one
       level up (pages load it as ../js/). Images referenced from JavaScript
       (e.g. the header crest) are built from this, relative to the page. */
    imageBase: "img/",

    routes: Object.freeze({
      login: "main.html",
      register: "register.html",
      recovery: "recovery.html",
      appeal: "appeal.html",
      // Student panel (sidebar order: js/components/app-shell.js)
      dashboard: "dashboard.html",
      classes: "classes.html",
      classroom: "class.html",           // one class: class.html?id=<classId>#stream|classwork|people|about
      exams: "exams.html",               // Examination Center
      examTake: "exam-take.html",        // exam-take.html?exam=<examId>
      answerExam: "answer-exam.html",    // Enter code to answer exam (answer-exam.html?post=<postId>)
      calendar: "calendar.html",
      results: "results.html",
      notifications: "notifications.html",
      archived: "archived.html",
      profile: "profile.html",
      settings: "settings.html",
      help: "help.html",
      // ICCT Biometric Authentication Vault (separate module: js/vault/)
      vault: "vault.html",
      vaultFingerprint: "vault-fingerprint.html",
      vaultFace: "vault-face.html",
      vaultVerify: "vault-verify.html",
      vaultDevices: "vault-devices.html",
      vaultHistory: "vault-history.html",
      vaultRecovery: "vault-recovery.html",
    }),

    /* Current academic term (shown on the dashboard and profile). The live
       backend supplies this; mock mode reads it from here. */
    academicTerm: Object.freeze({ academicYear: "2026–2027", semester: "1st Semester" }),

    /* Examinations. The SERVER enforces every rule; the UI mirrors them. */
    exams: Object.freeze({
      /* Exams flagged "verification required" need a Gmail code confirmed
         within this window before an attempt starts (existing step-up flow). */
      verificationWindowSeconds: 600,
      autosaveDelayMs: 800,              // debounce after the last change
      warnAtSeconds: Object.freeze([300, 60]),   // timer warnings
      /* Late requests after the end time are accepted for this long so an
         automatic timeout submission isn't lost to network latency. */
      submitGraceSeconds: 15,
      /* Exam-attempt requests (start, save, status, submit) give up after this long. A timeout means
         "outcome unknown": the client retries with the SAME idempotency key
         (or checks the attempt status) instead of assuming it failed. */
      requestTimeoutMs: 10000,
      retryBaseMs: 1000,                 // first retry delay (doubles, with jitter)
      retryMaxMs: 15000,                 // retry delay cap
    }),

    /* Client telemetry — loaded on the exam-taking page only (no tokens,
       codes, names or student IDs are ever recorded). endpoint: null = keep in memory only (shown in the dev
       panel); set to an approved URL to send batches with sendBeacon. */
    telemetry: Object.freeze({ endpoint: null, bufferSize: 200 }),

    /* Biometric Vault policy. The live backend is the authority for every
       value here; the frontend only mirrors them for feedback. */
    vault: Object.freeze({
      enabled: false,
      /* Enrollment is OPTIONAL until an approved institutional policy and a
         privacy impact assessment exist (RA 10173 — Data Privacy Act). */
      enrollmentRequired: false,
      /* Version of the consent notice shown before enrollment. The server
         records which version each student accepted. */
      consentPolicyVersion: "DRAFT-2026-11 (pending institutional approval)",
      /* Fresh re-authentication (Gmail code) needed for enrolling, removing
         or replacing credentials. */
      reauthWindowSeconds: 300,
      challengeTtlSeconds: 120,        // WebAuthn challenge lifetime
      maxActiveCredentials: 5,
      maxRejectedAttempts: 5,          // rejected proofs before a temporary block
      rejectedWindowMinutes: 15,
      /* Allow a first passkey to be created during sign-in (pre-vault
         behaviour). false = passkeys can only be enrolled in the Vault. */
      allowEnrollmentDuringSignIn: false,
      /* Identity-verification provider for face matching + liveness.
         null = not configured: face enrollment/verification is unavailable. */
      faceProvider: null,
    }),

    /* sessionStorage key for the signed-in student (never holds secrets). */
    sessionKey: "icct-exam.session",

    auth: Object.freeze({
      /* Ordered verification steps after the Student ID is accepted.
         Factors: "email-otp" | "passkey" | "face" | "biometric"
         ("biometric" lets the student choose passkey OR face).
         Examples:
           ["email-otp", "biometric"]          OTP, then one biometric
           ["passkey", "face"]                 both biometrics
           ["email-otp", "passkey", "face"]    three factors              */
      loginSequence: Object.freeze(["email-otp"]),

      /* MOCK ONLY: lets developers skip a biometric step that cannot be
         verified without a server. Sessions created this way are flagged
         "unverified". Ignored when mode !== "mock". Set false to disable. */
      allowMockBiometricBypass: false,
    }),

    otp: Object.freeze({
      length: 6,
      ttlSeconds: 300,          // code lifetime
      resendCooldownSeconds: 60,
      maxResends: 3,            // per challenge
      maxAttempts: 5,           // wrong codes before the challenge locks
    }),

    validation: Object.freeze({
      /* Accepted domains for the Google Classroom Gmail. Add the institutional
         Google Workspace domain here if students use one.                   */
      gclassEmailDomains: Object.freeze(["gmail.com"]),

      /* Official Student ID format is not yet confirmed. Set a RegExp and
         message when known, e.g. /^\d{2}-\d{5}$/.                            */
      studentIdPattern: null,
      studentIdFormatMessage: "Enter a valid Student ID.",

      appealExplanationMin: 30,
      appealExplanationMax: 1000,
    }),

    appealReasons: Object.freeze([
      { value: "lost-access", label: "Lost access to the Gmail account" },
      { value: "compromised", label: "Gmail account was compromised" },
      { value: "gclass-changed", label: "Google Classroom now uses a different Gmail" },
      { value: "registration-error", label: "Wrong Gmail used during registration" },
      { value: "other", label: "Other" },
    ]),
  });
})((window.ExamApp = window.ExamApp || {}));
