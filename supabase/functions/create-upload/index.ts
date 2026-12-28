import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createDeleteToken, hashDeleteToken } from "../_shared/delete-token.js";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MAX_FILE_SIZE = 25 * 1024 * 1024;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const turnstileSecret = Deno.env.get("TURNSTILE_SECRET_KEY");
  const expectedHostname = Deno.env.get("TURNSTILE_EXPECTED_HOSTNAME");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!turnstileSecret || !supabaseUrl || !serviceRoleKey) {
    console.error("Required upload function secrets are not configured.");
    return jsonResponse({ error: "Upload service is not configured" }, 503);
  }

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid request body" }, 400);
  }
  if (typeof requestBody !== "object" || requestBody === null || Array.isArray(requestBody)) {
    return jsonResponse({ error: "Invalid request body" }, 400);
  }
  const payload = requestBody as {
    turnstileToken?: unknown;
    fileSize?: unknown;
    fileType?: unknown;
  };

  if (
    typeof payload.turnstileToken !== "string"
    || payload.turnstileToken.length < 1
    || payload.turnstileToken.length > 4096
    || payload.fileType !== "application/pdf"
    || typeof payload.fileSize !== "number"
    || !Number.isSafeInteger(payload.fileSize)
    || payload.fileSize < 1
    || payload.fileSize > MAX_FILE_SIZE
  ) {
    return jsonResponse({ error: "Invalid PDF upload request" }, 400);
  }

  const turnstileBody = new URLSearchParams({
    secret: turnstileSecret,
    response: payload.turnstileToken,
  });
  const verification = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: turnstileBody,
  });
  if (!verification.ok) {
    console.error("Turnstile verification endpoint returned", verification.status);
    return jsonResponse({ error: "Spam verification is unavailable" }, 502);
  }
  const result = await verification.json() as { success?: unknown; hostname?: unknown };
  if (
    result.success !== true
    || (expectedHostname && result.hostname !== expectedHostname)
  ) {
    return jsonResponse({ error: "Spam verification failed" }, 403);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const id = crypto.randomUUID();
  const deleteToken = createDeleteToken();
  const { data, error } = await admin.storage
    .from("pdfs")
    .createSignedUploadUrl(`${id}.pdf`);
  if (error || !data) {
    console.error("Could not create signed PDF upload URL:", error?.message ?? "No response");
    return jsonResponse({ error: "Could not authorize the upload" }, 503);
  }

  const { error: tokenError } = await admin.rpc("store_document_delete_token", {
    p_document_id: id,
    p_token_hash: await hashDeleteToken(deleteToken),
  });
  if (tokenError) {
    console.error("Could not store PDF deletion access:", tokenError.message);
    return jsonResponse({ error: "Could not authorize the upload" }, 503);
  }

  return jsonResponse({ id, signedUrl: data.signedUrl, deleteToken });
});
