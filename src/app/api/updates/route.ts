import { NextResponse, type NextRequest } from "next/server";
import { verifyApiKey } from "@/lib/auth/apiKey";
import { createServiceClient } from "@/lib/supabase/server";
import { updatesQuerySchema } from "@/lib/schemas/update";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/updates — the endpoint AI agents poll.
 *
 * Auth: API key via `Authorization: Bearer <key>` or `x-api-key`.
 * Returns only `approved` records. Supports cursor polling via `?since=<ts>`;
 * the response includes `next_cursor` for the agent to store and pass next time.
 */

// Columns returned to agents — excludes full_text, embedding, and review_status.
const PUBLIC_COLUMNS =
  "id, title, published_date, effective_date, source_url, document_type, obligation_type, summary, affected_entity_types, obligations, supersedes, since_cursor";

export async function GET(request: NextRequest) {
  const apiKey = await verifyApiKey(request);
  if (!apiKey) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = updatesQuerySchema.safeParse(
    Object.fromEntries(request.nextUrl.searchParams),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid query parameters", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { since, limit, entity_type, obligation_type, document_type } =
    parsed.data;

  const supabase = createServiceClient();
  let query = supabase
    .from("regulatory_updates")
    .select(PUBLIC_COLUMNS)
    .eq("review_status", "approved")
    .order("since_cursor", { ascending: true })
    .limit(limit);

  if (since) query = query.gt("since_cursor", since);
  if (obligation_type) query = query.eq("obligation_type", obligation_type);
  if (document_type) query = query.eq("document_type", document_type);
  if (entity_type) query = query.contains("affected_entity_types", [entity_type]);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: "Failed to fetch updates" },
      { status: 500 },
    );
  }

  const updates = (data ?? []) as Array<
    Record<string, unknown> & { since_cursor: string }
  >;

  // Cursor for the next poll: the newest item returned, or the caller's own
  // cursor if this page was empty (so they don't lose their place).
  const next_cursor =
    updates.length > 0
      ? updates[updates.length - 1].since_cursor
      : (since ?? null);

  return NextResponse.json({
    updates,
    count: updates.length,
    next_cursor,
  });
}
