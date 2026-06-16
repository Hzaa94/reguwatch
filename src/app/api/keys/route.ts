import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { generateApiKey } from "@/lib/auth/apiKey";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * API key management for the dashboard.
 *
 * Guarded by the signed-in dashboard user (Supabase Auth cookie session) — NOT
 * by an API key. Uses the service-role client for the actual table writes so
 * keys are managed regardless of row-level security.
 *
 *   GET    — list keys (metadata only; never the raw key or hash)
 *   POST   — create a key; returns the raw key exactly once
 *   DELETE — revoke a key (?id=<uuid>)
 */

async function getDashboardUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

const KEY_METADATA = "id, name, key_prefix, created_at, last_used_at, revoked_at";

export async function GET() {
  if (!(await getDashboardUser())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from("api_keys")
    .select(KEY_METADATA)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: "Failed to list API keys" },
      { status: 500 },
    );
  }

  return NextResponse.json({ keys: data ?? [] });
}

const createKeySchema = z.object({ name: z.string().min(1).max(100) });

export async function POST(request: NextRequest) {
  if (!(await getDashboardUser())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid body", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { key, keyHash, keyPrefix } = generateApiKey();
  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from("api_keys")
    .insert({
      name: parsed.data.name,
      key_hash: keyHash,
      key_prefix: keyPrefix,
    })
    .select("id, name, key_prefix, created_at")
    .single();

  if (error) {
    return NextResponse.json(
      { error: "Failed to create API key" },
      { status: 500 },
    );
  }

  // The raw key is returned here and only here — it cannot be retrieved later.
  return NextResponse.json({ ...data, key }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  if (!(await getDashboardUser())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }

  const supabase = createServiceClient();
  const { error } = await supabase
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id);

  if (error) {
    return NextResponse.json(
      { error: "Failed to revoke API key" },
      { status: 500 },
    );
  }

  return NextResponse.json({ revoked: id });
}
