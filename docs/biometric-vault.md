# ICCT Biometric Authentication Vault — Architecture & Integration Notes

> **Status:** frontend module + mock adapter only. **No database, table, schema,
> migration or endpoint has been created.** Everything below is a *proposal* for
> the backend, to be implemented only after separate approval.

## 1. What it is

A separate security module (`js/vault/`) for fingerprint (WebAuthn / FIDO2
passkeys) and facial authentication. It has its own API facade
(`ExamApp.vault`), its own adapter registry, its own mock store and its own pages.
It plugs into the existing Student Authentication System at three points only:

| Integration point | Direction | Purpose |
|---|---|---|
| Session token | auth → vault | The vault resolves *who* the student is from the session. It never trusts a Student ID sent by the browser. |
| Step-up re-authentication (`api.startStepUp`) | auth → vault | A fresh Gmail code is needed before enrolling, removing or replacing credentials. |
| Gmail ownership proof (`api.startOwnershipCheck`) | auth → vault | Signed-out recovery requests must prove control of the registered Gmail. |
| Sign-in passkey step (`getPasskeyOptions` / `verifyPasskey`) | vault → auth | The login flow asks the vault which credentials are active and reports attempts to its history. |
| Gmail change approval | auth → vault | An approved e-mail change appeal revokes the student's credentials. |

```
Browser pages ──► ExamApp.vault (js/vault/vault-api.js) ──► adapter for config.mode
                                                          └─ "mock": js/vault/vault-mock.js
             ──► ExamApp.api   (js/services/api.js)      ──► existing auth adapter
```

## 2. Submodules

| Submodule | Frontend | Responsibility (server is the authority) |
|---|---|---|
| A. Facial Authentication | `vault-face.html`, `js/biometrics/face.js` | Camera check and local preview only. Matching + liveness belong to an identity-verification provider reached through the vault server. |
| B. Fingerprint Authentication | `vault-fingerprint.html`, `js/biometrics/passkey.js` | WebAuthn ceremonies using the device's native prompt. The browser never sees fingerprint data. |
| C. Credential Registration | `getRegistrationOptions` → `verifyRegistration` | Challenge issue, attestation verification, public-key storage. |
| D. Credential Verification | `vault-verify.html`, `getAuthenticationOptions` → `verifyAuthentication` | Challenge issue, signature verification against the stored public key, counter check. |
| E. Device Management | `vault-devices.html`, `listCredentials`, `revokeCredential` | Own credentials only; removal requires fresh re-auth. |
| F. Authentication History | `vault-history.html`, `getAuthenticationHistory` | Append-only event log per student. |
| G. Recovery & Revocation | `vault-recovery.html`, `requestRecovery`, `getRecoveryRequest` | Gmail-verified request → administrator decision → revocation. |
| H. Security Monitoring | `vault.html` status panel, `getStatus` | Rejected-attempt rate limiting, suspicious-event flags, alerts. |

## 3. Proposed API contracts

All signed-in endpoints authenticate with the session (HttpOnly cookie
preferred). The student is derived from the session, **never** from the request
body. Errors return `{ code, message, details }` matching `ExamApp.ApiError`.

| Method | Path | Notes |
|---|---|---|
| `POST` | `/api/biometric/register/options` | Body: `{ authenticatorType?, consent: { accepted, policyVersion } }`. Requires fresh re-auth (≤ 5 min) and current consent. Returns `PublicKeyCredentialCreationOptions` + `challengeId`. |
| `POST` | `/api/biometric/register/verify` | Body: `{ challengeId, credential, deviceName }`. Verifies attestation + clientData, stores the public key. |
| `POST` | `/api/biometric/authenticate/options` | Returns `PublicKeyCredentialRequestOptions` with `allowCredentials` = the student's **active** credentials. |
| `POST` | `/api/biometric/authenticate/verify` | Body: `{ challengeId, credential }`. Verifies signature, counter and flags. |
| `GET` | `/api/biometric/credentials` | Own credentials (metadata only — never the public key). |
| `DELETE` | `/api/biometric/credentials/:id` | Requires fresh re-auth. Unknown **and** other students' IDs both return `404 CREDENTIAL_NOT_FOUND`. |
| `GET` | `/api/biometric/authentication-history` | Own events, newest first, paginated. |
| `POST` | `/api/biometric/recovery/request` | Public. Body: `{ studentId, ownershipToken, scenario, explanation }`. Ownership token is single use. |
| `GET` | `/api/biometric/recovery/:reference` *(added)* | Public, needs Student ID + reference. |
| `GET` | `/api/biometric/status` *(added)* | Security status panel. |
| `GET` | `/api/biometric/face/status` *(added)* | Provider configured? Enrolled? |
| `POST` | `/api/biometric/face/session` *(added)* | Opens a provider liveness session (enroll / verify). Returns a provider session handle for the vendor SDK. |

Proposed admin endpoints (role `vault-admin`, read-mostly):

| Method | Path | Returns |
|---|---|---|
| `GET` | `/api/admin/biometric/summary` | Per-student enrollment status and active/revoked counts |
| `GET` | `/api/admin/biometric/events` | Event metadata (type, outcome, time, suspicious flag) |
| `GET` | `/api/admin/biometric/recovery` | Recovery requests |
| `POST` | `/api/admin/biometric/recovery/:reference/decision` | `under-review` / `approved` / `rejected` (+ note). Approval revokes credentials; it never signs anyone in. |

Error codes used by the frontend: `SESSION_INVALID`, `REAUTH_REQUIRED`,
`CONSENT_REQUIRED`, `CREDENTIAL_LIMIT`, `CHALLENGE_NOT_FOUND`,
`CHALLENGE_EXPIRED`, `CHALLENGE_REPLAYED`, `CLIENT_DATA_INVALID`,
`CREDENTIAL_INVALID`, `CREDENTIAL_EXISTS`, `CREDENTIAL_UNKNOWN`,
`CREDENTIAL_REVOKED`, `CREDENTIAL_NOT_FOUND`, `ALREADY_REVOKED`,
`USER_VERIFICATION_MISSING`, `NO_CREDENTIALS`, `RATE_LIMITED`,
`SERVER_VERIFICATION_UNAVAILABLE` (mock), `PROVIDER_NOT_CONFIGURED`,
`OWNERSHIP_INVALID`, `RECOVERY_OPEN`, `RECOVERY_NOT_FOUND`,
`INVALID_SCENARIO`, `INVALID_EXPLANATION`.

## 4. Credential record (data contract — not a schema)

This describes *what* the future vault store must hold. How it is stored is a
backend decision for after approval.

| Field | Notes |
|---|---|
| Credential ID | From the authenticator (base64url). Unique. |
| Student account reference | Internal account key, resolved from the session. |
| Public key | COSE public key from the verified attestation. Server only, never returned to the browser. |
| Authenticator type | `platform` / `cross-platform`. |
| Registered device name | Student-supplied, sanitised, ≤ 60 chars. |
| Credential creation date | |
| Last authentication date | Set only after a **verified** signature. |
| Credential status | `active` / `revoked`. |
| Backup eligibility / state | BE / BS flags from the verified authenticator data. |
| Revocation information | Date, reason, actor (`student` / `administrator`). |
| Signature counter | For clone detection. |
| Transports, AAGUID | Optional, for UX and policy. |

**Never stored:** fingerprint images or templates, private keys, plaintext
biometric templates, raw face images (unless a separately justified and secured
identity-verification purpose is approved), or any secret in frontend code.

Related records: consent (student, method, notice version, date), event log
(student, time, type, outcome, credential, suspicious flag), recovery requests
(reference, student, scenario, explanation, status history).

## 5. Server verification checklist (WebAuthn)

- [ ] Random challenges of at least 16 bytes, bound to the student and the ceremony type, single use, expiring after about 2 minutes.
- [ ] `clientDataJSON`: `type`, `challenge`, and `origin` checked against an allow-list.
- [ ] RP ID hash in `authenticatorData` checked against the expected RP ID.
- [ ] UP and UV flags set (`userVerification: "required"`).
- [ ] Attestation verified per policy (`none` is acceptable unless an AAGUID allow-list is required).
- [ ] Signature verified with the stored public key (ES256 / RS256).
- [ ] Signature counter increases; a regression is flagged as suspicious.
- [ ] Credential belongs to the session's student and is `active`.
- [ ] Rejected attempts are rate-limited per student and per IP. The mock pauses checks after 5 rejections in 15 minutes.
- [ ] Use a maintained library (e.g. SimpleWebAuthn, py_webauthn, webauthn4j) rather than hand-written crypto.

## 6. Facial authentication

- A camera preview, or browser-side face detection, is **not** identity verification.
- Matching and liveness must be done by a specialised provider. The vault server opens the provider session; the provider SDK handles the stream. ICCT stores the provider's enrollment reference and results, not images.
- Preferred alternative: device face unlock (Windows Hello, Face ID, Android) through passkeys. The face match happens on the device and the vault receives only a signature.
- Until `config.vault.faceProvider` is set and the endpoints exist, face enrollment and verification report **unavailable**, never success.

## 7. Access control (future backend)

| Role | Can | Cannot |
|---|---|---|
| Student | Enroll (with consent and fresh re-auth), view, rename and revoke **own** credentials, view own history, request recovery | Touch another student's credentials |
| Vault administrator | View enrollment status, credential counts, event metadata and revoked credentials; review suspicious activity; decide recovery requests | View biometric images or templates, retrieve keys, sign in as a student, edit credentials outside an approved recovery process |
| Auditor (optional) | Read-only event metadata | Everything else |

Every admin action is itself logged.

## 8. Privacy (RA 10173 — Data Privacy Act of 2012)

To be confirmed by the institution's Data Protection Officer before production:

- **Lawful basis:** explicit, informed consent per method, recorded with the notice version. Biometric data is sensitive personal information.
- **Purpose limitation:** sign-in to online examinations only.
- **Data minimisation:** passkeys need only public keys; prefer them over server-side face matching.
- **Optional:** `config.vault.enrollmentRequired = false` until an approved policy and a Privacy Impact Assessment exist. Gmail verification always remains available.
- **Retention:** define how long revoked credentials and events are kept (placeholder in the UI: "pending approval").
- **Rights:** access (history page), erasure and withdrawal (revoke in Devices), objection (alternative sign-in).
- **Recovery:** Gmail-verified and administrator-reviewed. Failures never automatically disable protections.
- **PIA:** required before enabling face matching.

## 9. Configuration (`js/config.js` → `vault`)

| Key | Default | Meaning |
|---|---|---|
| `enrollmentRequired` | `false` | Keep false until policy is approved |
| `consentPolicyVersion` | `DRAFT-2026-11 (pending institutional approval)` | Shown with the notice and recorded with consent |
| `reauthWindowSeconds` | `300` | How fresh a Gmail code must be for credential changes |
| `challengeTtlSeconds` | `120` | WebAuthn challenge lifetime |
| `maxActiveCredentials` | `5` | Per student |
| `maxRejectedAttempts` / `rejectedWindowMinutes` | `5` / `15` | Temporary pause |
| `allowEnrollmentDuringSignIn` | `true` | Keeps the original behaviour (first passkey created at sign-in). Set `false` to allow enrollment only in the Vault |
| `faceProvider` | `null` | Identity-verification provider; `null` means unavailable |

## 10. Going live

1. Implement the endpoints above with a WebAuthn library and the approved storage.
2. Write a `"live"` vault adapter implementing every method in `js/vault/vault-api.js`, and register it with `ExamApp.vault.registerAdapter("live", adapter)`.
3. Replace `ExamApp.mockAuthority` / `ExamApp.mockVaultHooks` usage with server-side calls between the auth service and the vault service.
4. Remove the mock script tags (`vault-mock.js`, `mock-api.js`, `dev-panel.js`).
