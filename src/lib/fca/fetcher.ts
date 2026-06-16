/**
 * Polls the FCA's RSS feed for newly published documents.
 *
 * The FCA publishes news and publications as RSS. The feed URL is configurable
 * via the FCA_RSS_URL env var so it can be pointed at the publications/policy
 * feed (or a test fixture) without a code change.
 *
 * FCA documents are published under the Open Government Licence, so ingesting
 * and reusing them commercially is permitted.
 */

const DEFAULT_FCA_RSS_URL = "https://www.fca.org.uk/news/rss.xml";

export interface FeedItem {
  /** Item title, e.g. "PS24/1: Improvements to the Appointed Representatives regime". */
  title: string;
  /** Canonical link to the document landing page. */
  link: string;
  /** Stable identifier (guid, falling back to link). */
  guid: string;
  /** Publication date as an ISO 8601 string, or null if unparseable. */
  publishedDate: string | null;
  /** Short description / excerpt from the feed, if any. */
  summary: string | null;
}

/** Strip a single CDATA wrapper and decode the handful of XML entities feeds use. */
function decodeXmlText(raw: string): string {
  const cdata = raw.match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
  const text = cdata ? cdata[1] : raw;
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

/** Extract the inner text of the first <tag>…</tag> within a chunk of XML. */
function extractTag(itemXml: string, tag: string): string | null {
  const match = itemXml.match(
    new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"),
  );
  return match ? decodeXmlText(match[1]) : null;
}

function toIsoDate(value: string | null): string | null {
  if (!value) return null;
  const ts = Date.parse(value);
  return Number.isNaN(ts) ? null : new Date(ts).toISOString();
}

/**
 * Parse an RSS document into feed items. Tolerant of CDATA and missing tags;
 * intentionally minimal (no XML dependency).
 */
export function parseRssFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  const itemMatches = xml.matchAll(/<item\b[\s\S]*?<\/item>/gi);

  for (const match of itemMatches) {
    const itemXml = match[0];
    const title = extractTag(itemXml, "title");
    const link = extractTag(itemXml, "link");
    if (!title || !link) continue;

    items.push({
      title,
      link,
      guid: extractTag(itemXml, "guid") ?? link,
      publishedDate: toIsoDate(extractTag(itemXml, "pubDate")),
      summary: extractTag(itemXml, "description"),
    });
  }

  return items;
}

/** Fetch and parse the FCA RSS feed. */
export async function fetchFcaFeed(
  feedUrl: string = process.env.FCA_RSS_URL ?? DEFAULT_FCA_RSS_URL,
): Promise<FeedItem[]> {
  const res = await fetch(feedUrl, {
    headers: { Accept: "application/rss+xml, application/xml, text/xml" },
    // Always hit the network — the cron job wants fresh items.
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(
      `Failed to fetch FCA feed (${res.status} ${res.statusText}) from ${feedUrl}`,
    );
  }

  return parseRssFeed(await res.text());
}

/**
 * Heuristic: is this feed item a policy statement? FCA policy statements are
 * numbered "PSyy/n" (e.g. "PS24/1"). Matches the code anywhere in the title.
 */
export function isPolicyStatement(item: FeedItem): boolean {
  return /\bPS\d{2}\/\d+\b/i.test(item.title);
}

/**
 * Return only items newer than the given cursor (an ISO 8601 timestamp).
 * Items with no parseable date are included so they aren't silently dropped.
 */
export function itemsSince(items: FeedItem[], since?: string | null): FeedItem[] {
  if (!since) return items;
  const cutoff = Date.parse(since);
  if (Number.isNaN(cutoff)) return items;

  return items.filter((item) => {
    if (!item.publishedDate) return true;
    return Date.parse(item.publishedDate) > cutoff;
  });
}
