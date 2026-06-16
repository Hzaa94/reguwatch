import { PDFParse } from "pdf-parse";

/**
 * Extracts plain text from FCA PDFs.
 *
 * FCA policy statements are published as PDFs linked from the document landing
 * page. This module downloads a PDF and returns its concatenated text, ready to
 * hand to the Claude processor.
 */

/** Download a PDF and return its bytes. */
export async function fetchPdf(url: string): Promise<Uint8Array> {
  const res = await fetch(url, {
    headers: { Accept: "application/pdf" },
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(
      `Failed to download PDF (${res.status} ${res.statusText}) from ${url}`,
    );
  }

  return new Uint8Array(await res.arrayBuffer());
}

/** Extract concatenated document text from PDF bytes. */
export async function extractTextFromPdf(data: Uint8Array): Promise<string> {
  const parser = new PDFParse({ data });
  try {
    const result = await parser.getText();
    return result.text.trim();
  } finally {
    await parser.destroy();
  }
}

/** Convenience: download a PDF by URL and return its extracted text. */
export async function extractTextFromUrl(url: string): Promise<string> {
  const data = await fetchPdf(url);
  return extractTextFromPdf(data);
}

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

function decodeEntities(text: string): string {
  return text.replace(
    /&(?:amp|lt|gt|quot|#39|apos|nbsp);/g,
    (m) => HTML_ENTITIES[m] ?? m,
  );
}

/** Strip tags, scripts, and styles from HTML and return readable text. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<\/(?:p|div|li|h[1-6]|tr|br)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Find the most likely primary document PDF link in a page's HTML. Resolves
 * relative URLs against `baseUrl`. Returns null if no PDF link is present.
 */
export function findPrimaryPdfUrl(html: string, baseUrl: string): string | null {
  const hrefs = [...html.matchAll(/href\s*=\s*["']([^"']+\.pdf[^"']*)["']/gi)].map(
    (m) => m[1],
  );
  if (hrefs.length === 0) return null;
  try {
    return new URL(decodeEntities(hrefs[0]), baseUrl).toString();
  } catch {
    return null;
  }
}

/**
 * Resolve a document landing-page URL to its text. If the URL is a PDF, parse
 * it directly. If it's an HTML page, prefer the primary linked PDF; otherwise
 * fall back to the stripped page text.
 */
export async function resolveDocumentText(
  url: string,
): Promise<{ text: string; pdfUrl: string | null }> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(
      `Failed to fetch document (${res.status} ${res.statusText}) from ${url}`,
    );
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/pdf")) {
    const data = new Uint8Array(await res.arrayBuffer());
    return { text: await extractTextFromPdf(data), pdfUrl: url };
  }

  const html = await res.text();
  const pdfUrl = findPrimaryPdfUrl(html, url);
  if (pdfUrl) {
    return { text: await extractTextFromUrl(pdfUrl), pdfUrl };
  }

  return { text: htmlToText(html), pdfUrl: null };
}
