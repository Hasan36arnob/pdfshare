import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { hashDeleteToken } from "../_shared/delete-token.js";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const DOCUMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DELETE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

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

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Required deletion function secrets are not configured.");
    return jsonResponse({ error: "Deletion service is not configured" }, 503);
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid request body" }, 400);
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return jsonResponse({ error: "Invalid request body" }, 400);
  }

  const { id, deleteToken } = payload as { id?: unknown; deleteToken?: unknown };
  if (
    typeof id !== "string"
    || !DOCUMENT_ID_PATTERN.test(id)
    || typeof deleteToken !== "string"
    || !DELETE_TOKEN_PATTERN.test(deleteToken)
  ) {
    return jsonResponse({ error: "Invalid deletion request" }, 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const tokenHash = await hashDeleteToken(deleteToken);
  const { data: authorized, error: authorizationError } = await admin.rpc(
    "check_document_delete_token",
    { p_document_id: id, p_token_hash: tokenHash },
  );
  if (authorizationError) {
    console.error("Could not verify PDF deletion access:", authorizationError.message);
    return jsonResponse({ error: "Could not verify deletion access" }, 503);
  }
  if (authorized !== true) {
    return jsonResponse({ error: "Deletion access is invalid" }, 403);
  }

  const { error: storageError } = await admin.storage.from("pdfs").remove([`${id}.pdf`]);
  if (storageError) {
    console.error("Could not remove PDF from storage:", storageError.message);
    return jsonResponse({ error: "Could not remove the PDF file" }, 503);
  }

  const { data: deleted, error: deletionError } = await admin.rpc("finish_document_deletion", {
    p_document_id: id,
    p_token_hash: tokenHash,
  });
  if (deletionError) {
    console.error("Could not remove PDF metadata and deletion access:", deletionError.message);
    return jsonResponse({ error: "The PDF file was removed, but its listing could not be deleted" }, 503);
  }
  if (deleted !== true) {
    return jsonResponse({ error: "Deletion access is invalid" }, 403);
  }

  return jsonResponse({ success: true });
});
