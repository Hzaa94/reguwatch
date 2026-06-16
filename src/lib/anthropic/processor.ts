import Anthropic from "@anthropic-ai/sdk";
import {
  processedUpdateJsonSchema,
  processedUpdateSchema,
  type ProcessedUpdate,
} from "@/lib/schemas/update";

/**
 * Claude processing pipeline.
 *
 * Takes the raw text of an FCA document and returns a structured, schema-valid
 * obligation record. The model is constrained with structured outputs
 * (`output_config.format`) AND the result is re-validated with Zod before it is
 * returned — per the architecture rule that no Claude response reaches the
 * database without passing the Zod schema.
 */

const MODEL = "claude-sonnet-4-6";

// Generous ceiling — a dense policy statement can yield many obligations.
// We stream so this never trips the SDK's non-streaming timeout guard.
const MAX_TOKENS = 16_000;

// Built once; the JSON Schema is stable across requests.
const OUTPUT_SCHEMA = processedUpdateJsonSchema();

const SYSTEM_PROMPT = `You are a regulatory analyst specialising in UK Financial Conduct Authority (FCA) publications.

You will be given the full text of a single FCA document. Extract its regulatory content into the required structured format.

Rules:
- Base every field strictly on the document text. Do not infer obligations that are not stated, and do not invent rule references or dates.
- An "obligation" is a concrete requirement placed on regulated firms. A consultation paper that only proposes rules imposes no obligations yet — return an empty obligations array in that case.
- Dates must be ISO 8601 (YYYY-MM-DD). If a date is absent or only given relatively (e.g. "six months after publication") and you cannot resolve it from the text, use null.
- affected_entity_types should use the document's own terminology, lowercased.
- Be precise and concise. The summary is for downstream AI agents, not marketing.`;

const client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment

export interface RawDocument {
  /** The document's own title (e.g. from the RSS item). */
  title: string;
  /** Canonical source URL. */
  sourceUrl: string;
  /** Publication date if known, ISO 8601 or null. */
  publishedDate?: string | null;
  /** The full extracted text of the document. */
  fullText: string;
}

/** Raised when Claude declines to process a document for safety reasons. */
export class ProcessorRefusalError extends Error {
  constructor(public details?: unknown) {
    super("Claude refused to process the document");
    this.name = "ProcessorRefusalError";
  }
}

function buildUserPrompt(doc: RawDocument): string {
  const header = [
    `Title: ${doc.title}`,
    `Source URL: ${doc.sourceUrl}`,
    `Published date: ${doc.publishedDate ?? "unknown"}`,
  ].join("\n");

  return `${header}\n\n--- BEGIN DOCUMENT TEXT ---\n${doc.fullText}\n--- END DOCUMENT TEXT ---`;
}

/**
 * Process one document into a validated {@link ProcessedUpdate}.
 *
 * @throws {ProcessorRefusalError} if Claude refuses the request.
 * @throws {z.ZodError} if the model's output fails schema validation.
 * @throws {Error} on transport errors or a missing/non-JSON response.
 */
export async function processDocument(
  doc: RawDocument,
): Promise<ProcessedUpdate> {
  const stream = client.messages.stream({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    thinking: { type: "adaptive" },
    system: [
      {
        type: "text",
        text: SYSTEM_PROMPT,
        cache_control: { type: "ephemeral" },
      },
    ],
    output_config: {
      format: {
        type: "json_schema",
        schema: OUTPUT_SCHEMA,
      },
    },
    messages: [{ role: "user", content: buildUserPrompt(doc) }],
  });

  const message = await stream.finalMessage();

  if (message.stop_reason === "refusal") {
    throw new ProcessorRefusalError(message.stop_reason);
  }

  // With output_config.format the JSON arrives in the (single) text block;
  // any thinking blocks precede it.
  const textBlock = message.content.find((block) => block.type === "text");
  if (!textBlock || textBlock.type !== "text") {
    throw new Error("Claude response contained no text block");
  }

  const parsed: unknown = JSON.parse(textBlock.text);

  // Re-validate even though structured outputs already constrained the shape —
  // this is the contract guaranteeing nothing unvalidated reaches the DB.
  return processedUpdateSchema.parse(parsed);
}
