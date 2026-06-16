import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { fetchFcaFeed, isPolicyStatement } from "@/lib/fca/fetcher";
import { resolveDocumentText } from "@/lib/fca/parser";
import { processDocument } from "@/lib/anthropic/processor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Processing several documents through Claude can take a while.
export const maxDuration = 300;

/**
 * Cron-triggered ingest. Polls the FCA RSS feed, processes new policy
 * statements through Claude into schema-valid records, and inserts them as
 * `pending` (with a null embedding — no embedding provider is configured).
 *
 * Auth: `Authorization: Bearer <CRON_SECRET>`. Vercel Cron sends this header
 * automatically when CRON_SECRET is set. Exposed as both GET (cron default)
 * and POST (manual trigger).
 *
 * Query params: `?all=true` to process every feed item (not just policy
 * statements); `?limit=N` to cap how many new docs are processed this run.
 */

const DEFAULT_BATCH = 10;
const MAX_BATCH = 25;
// Below this, the resolved text is almost certainly navigation boilerplate
// rather than a real document — skip rather than waste a Claude call.
const MIN_TEXT_LENGTH = 200;

interface ProcessedResult {
  source_url: string;
  title: string;
  obligations: number;
  pdf_url: string | null;
}
interface ErrorResult {
  source_url: string;
  error: string;
}

function authorize(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

async function runIngest(request: NextRequest) {
  if (!authorize(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  const processAll = params.get("all") === "true";
  const limit = Math.min(
    Math.max(Number(params.get("limit")) || DEFAULT_BATCH, 1),
    MAX_BATCH,
  );

  const supabase = createServiceClient();

  let feed;
  try {
    feed = await fetchFcaFeed();
  } catch (error) {
    return NextResponse.json(
      {
        error: "Failed to fetch FCA feed",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 502 },
    );
  }

  const candidates = processAll ? feed : feed.filter(isPolicyStatement);

  // Dedupe against what's already ingested (by source_url).
  const links = candidates.map((item) => item.link);
  const { data: existing } = links.length
    ? await supabase
        .from("regulatory_updates")
        .select("source_url")
        .in("source_url", links)
    : { data: [] as { source_url: string }[] };
  const seen = new Set((existing ?? []).map((row) => row.source_url));
  const fresh = candidates.filter((item) => !seen.has(item.link));

  const batch = fresh.slice(0, limit);
  const processed: ProcessedResult[] = [];
  const errors: ErrorResult[] = [];

  for (const item of batch) {
    try {
      const { text, pdfUrl } = await resolveDocumentText(item.link);
      if (text.length < MIN_TEXT_LENGTH) {
        throw new Error("Resolved document text too short to process");
      }

      const result = await processDocument({
        title: item.title,
        sourceUrl: item.link,
        publishedDate: item.publishedDate,
        fullText: text,
      });

      const { error } = await supabase.from("regulatory_updates").insert({
        title: result.title,
        // published_date is a DATE column; trim the feed's ISO timestamp.
        published_date: item.publishedDate
          ? item.publishedDate.slice(0, 10)
          : null,
        effective_date: result.effective_date,
        source_url: item.link,
        document_type: result.document_type,
        obligation_type: result.obligation_type,
        summary: result.summary,
        full_text: text,
        affected_entity_types: result.affected_entity_types,
        obligations: result.obligations,
        supersedes: result.supersedes,
        since_cursor: new Date().toISOString(),
        review_status: "pending",
        embedding: null,
      });
      if (error) throw new Error(error.message);

      processed.push({
        source_url: item.link,
        title: result.title,
        obligations: result.obligations.length,
        pdf_url: pdfUrl,
      });
    } catch (error) {
      errors.push({
        source_url: item.link,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return NextResponse.json({
    feed_items: feed.length,
    candidates: candidates.length,
    new: fresh.length,
    processed_count: processed.length,
    skipped: Math.max(fresh.length - batch.length, 0),
    error_count: errors.length,
    processed,
    errors,
  });
}

export const GET = runIngest;
export const POST = runIngest;
