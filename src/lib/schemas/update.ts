import { z } from "zod";

/**
 * Zod schemas for ReguWatch regulatory updates.
 *
 * Two layers:
 *  - `processedUpdateSchema` is what the Claude processor must return. Every
 *    Claude response is validated against it before anything is written to the
 *    database. It is deliberately free of string-length / numeric constraints
 *    and `format` keywords so the schema can be handed straight to the Claude
 *    structured-outputs API (`output_config.format`) without tripping an
 *    unsupported-keyword 400.
 *  - `regulatoryUpdateSchema` mirrors the `regulatory_updates` table row.
 */

// ---------------------------------------------------------------------------
// Enums (kept small + stable so they're queryable and cache-friendly)
// ---------------------------------------------------------------------------

export const documentTypeEnum = z.enum([
  "policy_statement",
  "consultation_paper",
  "guidance",
  "final_notice",
  "rule_instrument",
  "discussion_paper",
  "other",
]);
export type DocumentType = z.infer<typeof documentTypeEnum>;

export const obligationTypeEnum = z.enum([
  "reporting",
  "conduct",
  "capital",
  "governance",
  "disclosure",
  "operational",
  "consumer_protection",
  "other",
]);
export type ObligationType = z.infer<typeof obligationTypeEnum>;

export const reviewStatusEnum = z.enum(["pending", "approved", "rejected"]);
export type ReviewStatus = z.infer<typeof reviewStatusEnum>;

// ---------------------------------------------------------------------------
// Obligation (one element of the `obligations` jsonb array)
// ---------------------------------------------------------------------------

export const obligationSchema = z.object({
  reference: z
    .string()
    .describe(
      "Short identifier or rule reference for this obligation, e.g. 'SYSC 4.1.1R' or 'PS24/1 §3.2'. Use an empty string if none is stated.",
    ),
  description: z
    .string()
    .describe("Plain-language statement of what the obligation requires."),
  obligation_type: obligationTypeEnum.describe(
    "The category that best describes this specific obligation.",
  ),
  affected_entity_types: z
    .array(z.string())
    .describe(
      "Types of regulated firm this obligation applies to, e.g. ['banks', 'payment institutions']. Use the document's own wording, lowercased.",
    ),
  action_required: z
    .string()
    .describe(
      "The concrete action a firm must take to comply, phrased imperatively.",
    ),
  deadline: z
    .string()
    .nullable()
    .describe(
      "Compliance deadline as an ISO 8601 date (YYYY-MM-DD), or null if the document gives no date.",
    ),
  citation: z
    .string()
    .nullable()
    .describe(
      "A short verbatim quote from the source document supporting this obligation, or null.",
    ),
});
export type Obligation = z.infer<typeof obligationSchema>;

// ---------------------------------------------------------------------------
// Processed update — the Claude processor's structured output contract
// ---------------------------------------------------------------------------

export const processedUpdateSchema = z.object({
  title: z.string().describe("The official title of the document."),
  summary: z
    .string()
    .describe(
      "A concise (2-4 sentence) summary of what the document does and who it affects.",
    ),
  document_type: documentTypeEnum.describe(
    "The kind of FCA publication this is.",
  ),
  obligation_type: obligationTypeEnum.describe(
    "The single category that best characterises the document as a whole.",
  ),
  affected_entity_types: z
    .array(z.string())
    .describe(
      "All firm types affected by the document overall, lowercased, e.g. ['banks', 'asset managers'].",
    ),
  effective_date: z
    .string()
    .nullable()
    .describe(
      "The date the rules take effect, as an ISO 8601 date (YYYY-MM-DD), or null if not stated.",
    ),
  obligations: z
    .array(obligationSchema)
    .describe(
      "Every distinct obligation the document imposes. Empty array if it imposes none (e.g. a pure consultation).",
    ),
  supersedes: z
    .array(z.string())
    .describe(
      "References or titles of earlier documents this one replaces or amends. Empty array if none.",
    ),
});
export type ProcessedUpdate = z.infer<typeof processedUpdateSchema>;

// ---------------------------------------------------------------------------
// Full database row — `regulatory_updates`
// ---------------------------------------------------------------------------

export const regulatoryUpdateSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  published_date: z.string().nullable(),
  effective_date: z.string().nullable(),
  source_url: z.string(),
  document_type: documentTypeEnum,
  obligation_type: obligationTypeEnum,
  summary: z.string(),
  full_text: z.string(),
  affected_entity_types: z.array(z.string()),
  obligations: z.array(obligationSchema),
  supersedes: z.array(z.string()),
  since_cursor: z.string(), // timestamptz, ISO 8601
  review_status: reviewStatusEnum,
  embedding: z.array(z.number()).nullable(),
});
export type RegulatoryUpdate = z.infer<typeof regulatoryUpdateSchema>;

// ---------------------------------------------------------------------------
// API query params — GET /api/updates
// ---------------------------------------------------------------------------

export const updatesQuerySchema = z.object({
  /** ISO 8601 timestamp; return only updates with since_cursor strictly after it. */
  since: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), {
      message: "since must be a valid ISO 8601 timestamp",
    })
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  entity_type: z.string().optional(),
  obligation_type: obligationTypeEnum.optional(),
  document_type: documentTypeEnum.optional(),
});
export type UpdatesQuery = z.infer<typeof updatesQuerySchema>;

// ---------------------------------------------------------------------------
// JSON Schema for the Claude structured-outputs API
// ---------------------------------------------------------------------------

/**
 * Convert {@link processedUpdateSchema} to the JSON Schema accepted by
 * `output_config.format`. We strip the `$schema` dialect marker; everything
 * else `z.toJSONSchema` emits (objects with `additionalProperties: false`,
 * fully-populated `required`, enums, and `anyOf` nullables) is supported.
 */
export function processedUpdateJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(processedUpdateSchema) as Record<
    string,
    unknown
  >;
  delete schema.$schema;
  return schema;
}
