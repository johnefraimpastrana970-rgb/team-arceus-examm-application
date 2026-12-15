"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const functionDir = path.join(__dirname, "../../supabase/functions/identifier-auth");
const source = fs.readFileSync(path.join(functionDir, "index.ts"), "utf8");

test("approved portal identities are provisioned as confirmed Auth users before a code is sent", () => {
  assert.match(source, /createUser\(\{\s*email,\s*email_confirm:\s*true,/);
  assert.match(source, /updateUserById\(existing\.id,\s*\{\s*email_confirm:\s*true,/);
  assert.equal((source.match(/await ensureConfirmedAuthUser\(service, identity\.email\)/g) || []).length, 2);
});

test("sign-in codes are emailed by the function itself, never by a Supabase Auth email", () => {
  // Supabase Auth email senders (magic link / OTP / signup templates) are gone.
  assert.doesNotMatch(source, /signInWithOtp|resetPasswordForEmail|inviteUserByEmail|\.auth\.signUp\(/);
  // The code is created without sending anything, then mailed through SMTP.
  assert.match(source, /admin\.generateLink\(\{\s*type:\s*"magiclink",\s*email\s*\}\)/);
  assert.match(source, /properties\?\.email_otp/);
  assert.match(source, /code\.length !== OTP_LENGTH/);
  assert.match(source, /transport\.sendMail\(/);
  assert.equal((source.match(/await sendSignInCode\(service, identity\.email, challenge\.expires_at\)/g) || []).length, 2);
  // Verification stays server-side with the 8-digit code.
  assert.match(source, /verifyOtp\(\{\s*email:\s*identity\.email,\s*token:\s*code,\s*type:\s*"email"/);
  assert.match(source, /const OTP_LENGTH = 8;/);
});

test("the sign-in email contains only the 8-digit code, no link", async () => {
  const { buildOtpEmail } = await import(pathToFileURL(path.join(functionDir, "otp-email.mjs")).href);
  const message = buildOtpEmail({ code: "04817263", minutes: 5 });

  assert.match(message.subject, /verification code/i);
  assert.doesNotMatch(message.subject, /link/i);
  for (const part of [message.text, message.html]) {
    assert.match(part, /04817263/);
    assert.doesNotMatch(part, /https?:\/\/|<a\b|href=|sign-in link|magic|\{\{|YOUR_PUBLIC/i);
    assert.match(part, /expires after 5 minutes/);
  }
  assert.match(message.html, /YOUR 8-DIGIT VERIFICATION CODE/);
  assert.equal(buildOtpEmail({ code: "04817263", minutes: 1 }).text.includes("expires after 1 minute."), true);

  // The logo travels inside the email (cid), not as a link.
  const [logo] = message.attachments;
  assert.match(message.html, new RegExp(`src="cid:${logo.cid}"`));
  assert.equal(logo.contentType, "image/jpeg");
  const bytes = Buffer.from(logo.content, "base64");
  assert.ok(bytes.length > 10000 && bytes.length < 40000, "logo stays small");
  assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff], "valid JPEG");

  for (const bad of ["123456", "1234567890", "abcdefgh", "", undefined]) {
    assert.throws(() => buildOtpEmail({ code: bad, minutes: 5 }), /exactly 8 digits/);
  }
});
