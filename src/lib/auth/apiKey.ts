import { createHash, randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * API key issuance + verification.
 *
 * Raw keys are shown to the operator exactly once at creation; only a SHA-256
 * hash and a short display prefix are stored. Verification hashes the presented
 * key and looks up the (non-revoked) row.
 *
 * Assumed `api_keys` columns:
 *   id uuid pk, name text, key_hash text unique, key_prefix text,
 *   created_at timestamptz default now(), last_used_at timestamptz null,
 *   revoked_at timestamptz null
 */

const KEY_PREFIX = "rw_live_";

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Generate a new API key. The raw `key` is returned only here — never stored. */
export function generateApiKey(): {
  key: string;
  keyHash: string;
  keyPrefix: string;
} {
  const secret = randomBytes(24).toString("base64url");
  const key = `${KEY_PREFIX}${secret}`;
  return { key, keyHash: hashApiKey(key), keyPrefix: key.slice(0, 12) };
}

/** Pull the API key from an `Authorization: Bearer` or `x-api-key` header. */
export function extractApiKey(request: NextRequest): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice("Bearer ".length).trim() || null;
  }
  return request.headers.get("x-api-key")?.trim() || null;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  key_prefix: string;
}

/**
 * Verify the request's API key. Returns the key record on success (and bumps
 * `last_used_at`), or null if missing/invalid/revoked.
 */
export async function verifyApiKey(
  request: NextRequest,
): Promise<ApiKeyRecord | null> {
  const key = extractApiKey(request);
  if (!key) return null;

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from("api_keys")
    .select("id, name, key_prefix")
    .eq("key_hash", hashApiKey(key))
    .is("revoked_at", null)
    .maybeSingle();

  if (error || !data) return null;

  await supabase
    .from("api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", data.id);

  return data as ApiKeyRecord;
}
