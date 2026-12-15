/* The sign-in email sent by identifier-auth: the 8-digit code only, no link.
   Design: ICCT Engineering "Email Verification" template (supplied by the
   project owner). The logo is attached inline (cid), so it shows without a
   public image URL.
   Plain JavaScript (ESM) so both the Edge Function and the Node tests use it. */

import { LOGO_CID, LOGO_JPEG_BASE64 } from "./email-logo.mjs";

const SUBJECT = "Your ICCT Engineering verification code";

export function buildOtpEmail({ code, minutes }) {
  if (typeof code !== "string" || !/^\d{8}$/.test(code)) {
    throw new Error("The sign-in code must be exactly 8 digits.");
  }
  const mins = Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : 5;
  const expiry = mins === 1 ? "1 minute" : `${mins} minutes`;

  const text = [
    "ICCT COLLEGES — COLLEGE OF ENGINEERING",
    "Online Examination System",
    "",
    "Verify Your Email Address",
    "",
    `Your 8-digit verification code: ${code}`,
    "",
    "Enter this code in the verification screen of your examination portal.",
    "Your verification code is confidential. Never share it with anyone, including",
    "individuals claiming to be system administrators or school personnel.",
    "",
    `This verification code expires after ${expiry}. If it expires, request a new`,
    "verification code through the examination portal.",
    "If you did not initiate this request, you may safely ignore this email.",
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="color-scheme" content="light">
    <meta name="supported-color-schemes" content="light">
    <title>ICCT Engineering - Email Verification</title>
</head>

<body style="margin:0;padding:0;background-color:#eef1f5;font-family:Arial, Helvetica, sans-serif;">

<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eef1f5;padding:35px 12px;">
<tr>
<td align="center">

<!-- MAIN CONTAINER -->
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background-color:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 5px 25px rgba(0,0,0,0.08);">

    <!-- HEADER -->
    <tr>
        <td align="center" style="background-color:#171b22;padding:32px 20px 28px;">

            <!-- ENGINEERING LOGO -->
            <img src="cid:${LOGO_CID}" alt="ICCT College of Engineering" width="125" style="display:block;width:125px;max-width:100%;height:auto;margin:0 auto 18px;border:0;">

            <h1 style="margin:0;color:#ffffff;font-size:23px;font-weight:800;letter-spacing:2px;">
                ICCT COLLEGES
            </h1>

            <p style="margin:9px 0 0;color:#d6a34b;font-size:12px;font-weight:bold;letter-spacing:3px;">
                COLLEGE OF ENGINEERING
            </p>

            <p style="margin:10px 0 0;color:#aeb7c4;font-size:10px;letter-spacing:2px;">
                ONLINE EXAMINATION SYSTEM
            </p>

        </td>
    </tr>

    <!-- GOLD DIVIDER -->
    <tr>
        <td style="height:5px;background-color:#c28a35;font-size:0;line-height:0;">&nbsp;</td>
    </tr>

    <!-- MAIN CONTENT -->
    <tr>
        <td style="padding:38px 30px 30px;">

            <p style="margin:0 0 12px;text-align:center;color:#b47b27;font-size:11px;font-weight:bold;letter-spacing:2px;">
                ACCOUNT SECURITY VERIFICATION
            </p>

            <h2 style="margin:0 0 18px;color:#202a36;font-size:25px;font-weight:bold;text-align:center;line-height:1.3;">
                Verify Your Email Address
            </h2>

            <p style="margin:0;color:#596575;font-size:14px;line-height:1.8;text-align:center;">
                Welcome to the ICCT Engineering Online Examination System.
                We are glad to have you on board.
                To complete your account registration, please use
                the verification code provided below.
            </p>

            <!-- OTP SECTION -->
            <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:30px 0;">
                <tr>
                    <td align="center" style="background-color:#f5f6f8;border:1px solid #e3e6eb;border-radius:10px;padding:28px 12px;">

                        <p style="margin:0 0 17px;color:#687587;font-size:11px;font-weight:bold;letter-spacing:2px;">
                            YOUR 8-DIGIT VERIFICATION CODE
                        </p>

                        <h1 style="margin:0;color:#b47b27;font-size:36px;font-weight:800;letter-spacing:8px;line-height:1.4;">
                            ${code}
                        </h1>

                        <p style="margin:14px 0 0;color:#8993a1;font-size:11px;">
                            One-Time Password (OTP)
                        </p>

                    </td>
                </tr>
            </table>

            <p style="margin:0;color:#596575;font-size:13px;line-height:1.8;text-align:center;">
                Enter this code in the verification screen
                of your examination portal to confirm your
                email address and activate your account.
            </p>

            <!-- SECURITY NOTICE -->
            <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px;">
                <tr>
                    <td style="background-color:#fff8eb;border-left:4px solid #c28a35;padding:16px;">
                        <p style="margin:0 0 8px;color:#8c5c16;font-size:12px;font-weight:bold;letter-spacing:1px;">
                            SECURITY REMINDER
                        </p>
                        <p style="margin:0;color:#765f3c;font-size:12px;line-height:1.8;">
                            Your verification code is confidential.
                            Never share it with anyone, including
                            individuals claiming to be system
                            administrators or school personnel.
                        </p>
                    </td>
                </tr>
            </table>

            <p style="margin:24px 0 0;color:#7b8491;font-size:12px;line-height:1.7;text-align:center;">
                This verification code expires after ${expiry}.
                If it expires, request a new verification code
                through the examination portal.
            </p>

            <p style="margin:18px 0 0;color:#8993a1;font-size:11px;line-height:1.7;text-align:center;">
                If you did not initiate this registration,
                you may safely ignore this email.
            </p>

        </td>
    </tr>

    <!-- FOOTER -->
    <tr>
        <td align="center" style="background-color:#171b22;padding:26px 20px;">

            <p style="margin:0;color:#ffffff;font-size:13px;font-weight:bold;letter-spacing:1px;">
                ICCT COLLEGE OF ENGINEERING
            </p>

            <p style="margin:10px 0 0;color:#d6a34b;font-size:10px;letter-spacing:2px;">
                ENGINEERING ONLINE EXAMINATION SYSTEM
            </p>

            <div style="width:45px;height:2px;background-color:#c28a35;margin:18px auto;"></div>

            <p style="margin:0;color:#aeb7c4;font-size:11px;line-height:1.7;">
                Official System Notification
                <br>
                This is an automated email. Please do not reply.
            </p>

            <p style="margin:18px 0 0;color:#77818e;font-size:10px;">
                &copy; ICCT Engineering Online Examination System
            </p>

        </td>
    </tr>

</table>
<!-- END MAIN CONTAINER -->

</td>
</tr>
</table>

</body>
</html>`;

  const attachments = [{
    filename: "icct-engineering-logo.jpg",
    content: LOGO_JPEG_BASE64,
    encoding: "base64",
    contentType: "image/jpeg",
    cid: LOGO_CID,
    contentDisposition: "inline",
  }];

  return { subject: SUBJECT, text, html, attachments };
}
