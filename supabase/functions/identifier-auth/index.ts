import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.16";
import { buildOtpEmail } from "./otp-email.mjs";

const OTP_LENGTH = 8;
const AUTH_USER_PAGE_SIZE = 1000;

/* Sign-in codes are emailed by THIS function through the app's own Gmail
   (SMTP_* secrets), never by Supabase Auth, so no Supabase email template —
   and no sign-in link — is ever involved. Supabase only creates the code
   (admin generateLink, which sends nothing) and later verifies it. */
class SignInEmailError extends Error {}

function smtpTransport() {
  const user = (Deno.env.get("SMTP_USER") ?? "").trim();
  // Gmail shows app passwords in groups ("abcd efgh ijkl mnop"); spaces are not part of it.
  const pass = (Deno.env.get("SMTP_PASS") ?? "").replace(/\s+/g, "");
  if (!user || !pass) {
    throw new SignInEmailError("Missing SMTP_USER / SMTP_PASS Edge Function secrets.");
  }
  const host = Deno.env.get("SMTP_HOST") || "smtp.gmail.com";
  const port = Number(Deno.env.get("SMTP_PORT") || "465");
  const from = Deno.env.get("SMTP_FROM") || `ICCT Online Exam <${user}>`;
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  return { transport, from };
}

async function sendSignInCode(
  service: ReturnType<typeof createClient>,
  email: string,
  expiresAtIso: string,
) {
  // Fail on missing Gmail settings before Supabase creates (and replaces) a code.
  const { transport, from } = smtpTransport();
  // generateLink only CREATES the code for this user; it sends no email.
  const { data, error } = await service.auth.admin.generateLink({ type: "magiclink", email });
  if (error) throw new SignInEmailError(`Supabase Auth could not create a sign-in code (${error.code ?? error.name}).`);
  const code = data?.properties?.email_otp;
  if (typeof code !== "string" || !/^\d+$/.test(code)) {
    throw new SignInEmailError("Supabase Auth did not return a numeric sign-in code.");
  }
  if (code.length !== OTP_LENGTH) {
    throw new SignInEmailError(
      `Supabase Auth created a ${code.length}-digit code; set Authentication → Email → Email OTP Length to ${OTP_LENGTH}.`,
    );
  }
  const minutes = Math.max(1, Math.round((Date.parse(expiresAtIso) - Date.now()) / 60000));
  const message = buildOtpEmail({ code, minutes });
  try {
    await transport.sendMail({
      from,
      to: email,
      subject: message.subject,
      text: message.text,
      html: message.html,
      attachments: message.attachments,
    });
  } catch (sendError) {
    const detail = (sendError instanceof Error ? sendError.message : "unknown SMTP error")
      .replace(/[^\s<>@]+@[^\s<>@]+/g, "<address>");
    throw new SignInEmailError(`Gmail SMTP could not send the sign-in code: ${detail}`);
  } finally {
    transport.close();
  }
}

function logSendFailure(stage: string, error: unknown) {
  // Never logs the code, the address or the SMTP password.
  const reason = error instanceof SignInEmailError ? error.message : error instanceof Error ? error.name : "UnknownError";
  console.error(`identifier-auth ${stage}: ${reason}`);
}

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing server environment variable: ${name}`);
  return value;
}

function maskEmail(email: string) {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 1)}•••••@${domain}`;
}

function normalizeIdentifier(value: unknown) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function isExistingAuthUser(error: { code?: string } | null) {
  return !!error && (error.code === "email_exists" || error.code === "user_already_exists");
}

async function ensureConfirmedAuthUser(service: ReturnType<typeof createClient>, email: string) {
  const { data, error } = await service.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (!error) {
    if (!data.user) throw new Error("Supabase Auth did not return the provisioned user.");
    return data.user.id;
  }
  if (!isExistingAuthUser(error)) throw error;

  for (let page = 1; ; page += 1) {
    const { data: userPage, error: listError } = await service.auth.admin.listUsers({
      page,
      perPage: AUTH_USER_PAGE_SIZE,
    });
    if (listError) throw listError;

    const users = userPage.users;
    const existing = users.find((user) =>
      typeof user.email === "string" && user.email.toLowerCase() === email.toLowerCase()
    );
    if (existing) {
      if (!existing.email_confirmed_at) {
        const { error: updateError } = await service.auth.admin.updateUserById(existing.id, {
          email_confirm: true,
        });
        if (updateError) throw updateError;
      }
      return existing.id;
    }
    if (users.length < AUTH_USER_PAGE_SIZE) break;
  }

  throw new Error("The existing Supabase Auth user could not be matched to the approved portal identity.");
}

async function identifierHash(portal: string, identifier: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${portal}:${identifier}`),
  );
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/* The caller's network address, as reported by the Supabase gateway. */
function clientIp(request: Request) {
  const direct = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-real-ip") ?? "";
  const forwarded = (request.headers.get("x-forwarded-for") ?? "").split(",")[0] ?? "";
  return (direct || forwarded).trim().slice(0, 64);
}

function challengeView(
  challenge: { id: string; expires_at: string; last_sent_at: string; attempts: number; resends: number },
) {
  return {
    challengeId: challenge.id,
    purpose: "portal-sign-in",
    maskedDestination: "your registered institutional email",
    length: OTP_LENGTH,
    expiresAt: Date.parse(challenge.expires_at),
    resendAvailableAt: Date.parse(challenge.last_sent_at) + 60 * 1000,
    resendsLeft: Math.max(0, 3 - challenge.resends),
    attemptsLeft: Math.max(0, 5 - challenge.attempts),
  };
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") ?? "";
  const allowedOrigins = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (!origin || !allowedOrigins.includes(origin)) {
    return new Response("Origin not allowed.", { status: 403 });
  }
  const headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
  const respond = (body: Record<string, unknown>, status = 200) =>
    new Response(JSON.stringify(body), { status, headers });

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== "POST") return respond({ error: "Method not allowed." }, 405);

  try {
    const projectUrl = requiredEnv("SUPABASE_URL");
    const anonKey = requiredEnv("SUPABASE_ANON_KEY");
    const serviceKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
    const service = createClient(projectUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const authClient = createClient(projectUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const body = await request.json();
    const action = body?.action;
    const portal = body?.portal;

    if (portal !== "student" && portal !== "teacher") {
      return respond({ error: "Invalid sign-in request." }, 400);
    }

    if (action === "start") {
      // Bot trap: the sign-in forms send an always-empty hidden field.
      if (typeof body?.website === "string" && body.website !== "") {
        return respond({ error: "Invalid sign-in request." }, 400);
      }
      const identifier = normalizeIdentifier(body?.identifier);
      if (!identifier || identifier.length > 80) return respond({ error: "Enter a valid ID." }, 400);

      // Per network address: 120 code requests per 15 minutes (a lab of
      // students signing in together still fits; a bot trying many IDs
      // does not). Counted separately from the per-ID limit below.
      const ip = clientIp(request);
      if (ip) {
        const ipHash = await identifierHash("ip", ip, serviceKey);
        const { data: ipAllowed, error: ipError } = await service.rpc("allow_identifier_auth_ip", { p_ip_hash: ipHash });
        if (ipError) throw ipError;
        if (!ipAllowed) {
          return respond({ error: "Too many sign-in requests from this network. Wait a few minutes and try again." }, 429);
        }
      }

      const keyHash = await identifierHash(portal, identifier, serviceKey);
      const { data: allowed, error: limitError } = await service.rpc(
        "allow_identifier_auth_start",
        { p_identifier_hash: keyHash },
      );
      if (limitError) throw limitError;
      if (!allowed) return respond({ error: "Too many requests. Wait a few minutes and try again." }, 429);

      const staleBefore = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { error: challengeCleanupError } = await service
        .from("auth_challenges")
        .delete()
        .lt("expires_at", staleBefore);
      if (challengeCleanupError) throw challengeCleanupError;
      const { error: limitCleanupError } = await service
        .from("auth_start_limits")
        .delete()
        .lt("window_started_at", staleBefore);
      if (limitCleanupError) throw limitCleanupError;

      const { data: identity, error: identityError } = await service
        .from("portal_identities")
        .select("id, email, auth_user_id")
        .eq("portal", portal)
        .eq("external_id", identifier)
        .eq("active", true)
        .maybeSingle();
      if (identityError) throw identityError;

      const { data: challenge, error: challengeError } = await service
        .from("auth_challenges")
        .insert({ portal, identity_id: identity?.id ?? null })
        .select("id, expires_at, last_sent_at, attempts, resends")
        .single();
      if (challengeError) throw challengeError;

      if (identity) {
        if (!identity.auth_user_id) {
          let authUserId: string;
          try {
            authUserId = await ensureConfirmedAuthUser(service, identity.email);
          } catch (provisionError) {
            await service.from("auth_challenges").delete().eq("id", challenge.id);
            console.error("Supabase Auth could not provision an approved identity.");
            return respond({ error: "Sign-in could not be started. Please try again later." }, 503);
          }
          const { error: linkError } = await service
            .from("portal_identities")
            .update({ auth_user_id: authUserId, updated_at: new Date().toISOString() })
            .eq("id", identity.id);
          if (linkError) {
            await service.from("auth_challenges").delete().eq("id", challenge.id);
            throw linkError;
          }
        }

        try {
          await sendSignInCode(service, identity.email, challenge.expires_at);
        } catch (sendError) {
          await service.from("auth_challenges").delete().eq("id", challenge.id);
          logSendFailure("start", sendError);
          return respond({ error: "The sign-in code could not be emailed. Please try again later." }, 503);
        }
      } else {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }

      return respond({ challenge: challengeView(challenge) }, 202);
    }

    if (action === "resend") {
      const challengeId = typeof body?.challengeId === "string" ? body.challengeId : "";
      const { data: identityId, error: resendError } = await service.rpc(
        "consume_identifier_auth_resend",
        { p_challenge_id: challengeId, p_portal: portal },
      );
      if (resendError) throw resendError;
      if (!identityId) return respond({ error: "This code cannot be resent yet. Start sign-in again if it expired." }, 400);

      const { data: identity, error: identityError } = await service
        .from("portal_identities")
        .select("id, email, auth_user_id")
        .eq("id", identityId)
        .eq("active", true)
        .maybeSingle();
      if (identityError) throw identityError;
      if (!identity) return respond({ error: "This account cannot sign in. Contact your administrator." }, 403);

      if (!identity.auth_user_id) {
        try {
          const authUserId = await ensureConfirmedAuthUser(service, identity.email);
          const { error: linkError } = await service
            .from("portal_identities")
            .update({ auth_user_id: authUserId, updated_at: new Date().toISOString() })
            .eq("id", identity.id);
          if (linkError) throw linkError;
        } catch (provisionError) {
          console.error("Supabase Auth could not prepare an approved identity for OTP sign-in.");
          return respond({ error: "The code could not be resent. Please try again later." }, 503);
        }
      }

      const { data: challenge, error: updatedChallengeError } = await service
        .from("auth_challenges")
        .select("id, expires_at, last_sent_at, attempts, resends")
        .eq("id", challengeId)
        .eq("portal", portal)
        .single();
      if (updatedChallengeError) throw updatedChallengeError;

      try {
        await sendSignInCode(service, identity.email, challenge.expires_at);
      } catch (sendError) {
        logSendFailure("resend", sendError);
        return respond({ error: "The code could not be resent. Please try again later." }, 503);
      }
      return respond({ challenge: challengeView(challenge) });
    }

    if (action === "verify") {
      const challengeId = typeof body?.challengeId === "string" ? body.challengeId : "";
      const code = typeof body?.code === "string" ? body.code.trim() : "";
      if (code.length !== OTP_LENGTH || !/^\d+$/.test(code)) {
        return respond({ error: `Enter the ${OTP_LENGTH}-digit code.` }, 400);
      }

      const { data: allowed, error: attemptError } = await service.rpc(
        "consume_identifier_auth_attempt",
        { p_challenge_id: challengeId, p_portal: portal },
      );
      if (attemptError) throw attemptError;
      if (!allowed) return respond({ error: "This code has expired or reached its attempt limit. Start sign-in again." }, 400);

      const { data: challenge, error: challengeError } = await service
        .from("auth_challenges")
        .select("portal, identity_id")
        .eq("id", challengeId)
        .eq("portal", portal)
        .eq("status", "active")
        .maybeSingle();
      if (challengeError) throw challengeError;
      if (!challenge?.identity_id) return respond({ error: "The ID or code is invalid. Check it and try again." }, 400);

      const { data: identity, error: identityError } = await service
        .from("portal_identities")
        .select("id, external_id, email, display_name, attributes, active")
        .eq("id", challenge.identity_id)
        .eq("active", true)
        .maybeSingle();
      if (identityError) throw identityError;
      if (!identity) return respond({ error: "This account cannot sign in. Contact your administrator." }, 403);

      const { data: authData, error: verifyError } = await authClient.auth.verifyOtp({
        email: identity.email,
        token: code,
        type: "email",
      });
      if (verifyError || !authData.session || !authData.user) {
        return respond({ error: "The ID or code is invalid. Check it and try again." }, 400);
      }

      const { error: linkError } = await service
        .from("portal_identities")
        .update({ auth_user_id: authData.user.id, updated_at: new Date().toISOString() })
        .eq("id", identity.id);
      if (linkError) throw linkError;

      const { error: profileError } = await service.from("user_profiles").upsert({
        auth_user_id: authData.user.id,
        portal,
        external_id: identity.external_id,
        display_name: identity.display_name,
        attributes: identity.attributes,
        updated_at: new Date().toISOString(),
      });
      if (profileError) throw profileError;

      const { error: completeError } = await service.rpc(
        "complete_identifier_auth_challenge",
        { p_challenge_id: challengeId, p_portal: portal },
      );
      if (completeError) throw completeError;

      return respond({
        portal,
        externalId: identity.external_id,
        authUserId: authData.user.id,
        displayName: identity.display_name,
        maskedEmail: maskEmail(identity.email),
        attributes: identity.attributes,
        session: authData.session,
      });
    }

    return respond({ error: "Invalid sign-in request." }, 400);
  } catch (error) {
    console.error("Identifier sign-in failed.", error instanceof Error ? error.name : "UnknownError");
    return respond({ error: "Sign-in is temporarily unavailable. Please try again later." }, 500);
  }
});
