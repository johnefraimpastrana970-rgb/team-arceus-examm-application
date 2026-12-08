import { createClient } from "npm:@supabase/supabase-js@2";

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

function challengeView(
  challenge: { id: string; expires_at: string; last_sent_at: string; attempts: number; resends: number },
) {
  return {
    challengeId: challenge.id,
    purpose: "portal-sign-in",
    maskedDestination: "your registered institutional email",
    length: 6,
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
      const identifier = normalizeIdentifier(body?.identifier);
      if (!identifier || identifier.length > 80) return respond({ error: "Enter a valid ID." }, 400);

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
        .select("id, email")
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
        const { error: provisionError } = await service.auth.admin.createUser({
          email: identity.email,
          email_confirm: false,
        });
        if (provisionError && !isExistingAuthUser(provisionError)) {
          await service.from("auth_challenges").delete().eq("id", challenge.id);
          console.error("Supabase Auth could not provision an approved identity.");
          return respond({ error: "Sign-in could not be started. Please try again later." }, 503);
        }

        const { error: otpError } = await authClient.auth.signInWithOtp({
          email: identity.email,
          options: { shouldCreateUser: false },
        });
        if (otpError) {
          await service.from("auth_challenges").delete().eq("id", challenge.id);
          console.error("Supabase Auth could not send a sign-in code.");
          return respond({ error: "Sign-in could not be started. Please try again later." }, 503);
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
        .select("email")
        .eq("id", identityId)
        .eq("active", true)
        .maybeSingle();
      if (identityError) throw identityError;
      if (!identity) return respond({ error: "This account cannot sign in. Contact your administrator." }, 403);

      const { error: otpError } = await authClient.auth.signInWithOtp({
        email: identity.email,
        options: { shouldCreateUser: false },
      });
      if (otpError) {
        console.error("Supabase Auth could not resend a sign-in code.");
        return respond({ error: "The code could not be resent. Please try again later." }, 503);
      }

      const { data: challenge, error: updatedChallengeError } = await service
        .from("auth_challenges")
        .select("id, expires_at, last_sent_at, attempts, resends")
        .eq("id", challengeId)
        .eq("portal", portal)
        .single();
      if (updatedChallengeError) throw updatedChallengeError;
      return respond({ challenge: challengeView(challenge) });
    }

    if (action === "verify") {
      const challengeId = typeof body?.challengeId === "string" ? body.challengeId : "";
      const code = typeof body?.code === "string" ? body.code.trim() : "";
      if (!/^\d{6}$/.test(code)) return respond({ error: "Enter the 6-digit code." }, 400);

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
        displayName: identity.display_name,
        maskedEmail: maskEmail(identity.email),
        session: authData.session,
      });
    }

    return respond({ error: "Invalid sign-in request." }, 400);
  } catch (error) {
    console.error("Identifier sign-in failed.", error instanceof Error ? error.name : "UnknownError");
    return respond({ error: "Sign-in is temporarily unavailable. Please try again later." }, 500);
  }
});
