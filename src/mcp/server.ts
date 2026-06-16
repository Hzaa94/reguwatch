#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// Mirrors the enums in src/lib/schemas/update.ts. Inlined (rather than imported)
// so this file has no extensionless relative imports and runs directly under
// `node src/mcp/server.ts`. Keep in sync with the schema module.
const documentTypeEnum = z.enum([
  "policy_statement",
  "consultation_paper",
  "guidance",
  "final_notice",
  "rule_instrument",
  "discussion_paper",
  "other",
]);
const obligationTypeEnum = z.enum([
  "reporting",
  "conduct",
  "capital",
  "governance",
  "disclosure",
  "operational",
  "consumer_protection",
  "other",
]);

/**
 * ReguWatch MCP server.
 *
 * A thin wrapper over the REST API so the auth, approved-only filtering, and
 * cursor-polling logic all live in one place (the /api/updates route). The
 * server speaks stdio and is intended to be launched by an MCP client.
 *
 * Configuration (env):
 *   REGUWATCH_API_URL  base URL of the deployed API (default http://localhost:3000)
 *   REGUWATCH_API_KEY  an API key minted from the dashboard
 */

const API_URL = (process.env.REGUWATCH_API_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const API_KEY = process.env.REGUWATCH_API_KEY ?? "";

const server = new McpServer({ name: "reguwatch", version: "0.1.0" });

server.registerTool(
  "search_regulatory_updates",
  {
    title: "Search FCA regulatory updates",
    description:
      "Retrieve structured FCA regulatory obligation records. For incremental polling, pass `since` set to the `next_cursor` returned by your previous call; the response always includes a fresh `next_cursor` to store for next time. Only approved records are returned.",
    inputSchema: {
      since: z
        .string()
        .optional()
        .describe(
          "ISO 8601 timestamp. Return only updates newer than this cursor. Use the next_cursor from your previous call.",
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe("Maximum number of updates to return (default 50)."),
      entity_type: z
        .string()
        .optional()
        .describe(
          "Filter to updates affecting this firm type, e.g. 'banks' or 'payment institutions'.",
        ),
      obligation_type: obligationTypeEnum
        .optional()
        .describe("Filter by the document's primary obligation category."),
      document_type: documentTypeEnum
        .optional()
        .describe("Filter by FCA document type, e.g. 'policy_statement'."),
    },
  },
  async (args) => {
    const params = new URLSearchParams();
    if (args.since) params.set("since", args.since);
    if (args.limit !== undefined) params.set("limit", String(args.limit));
    if (args.entity_type) params.set("entity_type", args.entity_type);
    if (args.obligation_type) params.set("obligation_type", args.obligation_type);
    if (args.document_type) params.set("document_type", args.document_type);

    const url = `${API_URL}/api/updates?${params.toString()}`;

    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${API_KEY}` },
      });
      const body = await res.text();

      if (!res.ok) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `ReguWatch API request failed (${res.status} ${res.statusText}): ${body}`,
            },
          ],
        };
      }

      return { content: [{ type: "text" as const, text: body }] };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: `Failed to reach ReguWatch API at ${API_URL}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          },
        ],
      };
    }
  },
);

async function main() {
  if (!API_KEY) {
    console.error(
      "Warning: REGUWATCH_API_KEY is not set — the API will reject requests with 401.",
    );
  }
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("ReguWatch MCP server running on stdio");
}

main().catch((error) => {
  console.error("ReguWatch MCP server failed to start:", error);
  process.exit(1);
});
