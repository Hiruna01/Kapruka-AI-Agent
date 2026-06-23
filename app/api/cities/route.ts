import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { parseMessage, parseKaprukaResult } from "@/lib/mcp-parse";
import { listDeliveryCitiesDirect } from "@/lib/kapruka-mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/cities?q=<partial> → { cities: { name, aliases }[] }
 *
 * Searches the canonical Kapruka delivery-city list for the checkout city
 * autocomplete. A query is REQUIRED in practice — without one the MCP only
 * returns the first 25 cities alphabetically (all A's). Direct MCP first,
 * Anthropic-connector fallback (Cloudflare 403). Read-only.
 */

const MODEL = "claude-sonnet-4-6";
const MCP_BETA = "mcp-client-2025-11-20";
const CITIES_TOOL = "kapruka_list_delivery_cities";

const MCP_SERVERS: Anthropic.Beta.Messages.BetaRequestMCPServerURLDefinition[] = [
  { type: "url", url: "https://mcp.kapruka.com/mcp", name: "kapruka" },
];
const MCP_TOOLS: Anthropic.Beta.Messages.BetaMCPToolset[] = [
  { type: "mcp_toolset", mcp_server_name: "kapruka" },
];

function citiesFrom(payload: unknown): unknown[] {
  const cities = (payload as { cities?: unknown[] } | null)?.cities;
  return Array.isArray(cities) ? cities : [];
}

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  // Too short to be a meaningful search — don't spam the MCP.
  if (q.length < 2) return NextResponse.json({ cities: [] });

  // ── Fast path: direct MCP ──────────────────────────────────────────────
  try {
    const cities = citiesFrom(await listDeliveryCitiesDirect(q, 50));
    return NextResponse.json({ cities });
  } catch (err) {
    console.warn(
      "[/api/cities] direct MCP call failed, falling back to connector:",
      err instanceof Error ? err.message : err,
    );
  }

  // ── Fallback: Anthropic MCP connector ──────────────────────────────────
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return NextResponse.json({ cities: [] });
  const client = new Anthropic({ apiKey });

  try {
    const response = await client.beta.messages.create({
      betas: [MCP_BETA],
      model: MODEL,
      max_tokens: 2000,
      system: "Use the Kapruka MCP tools only. Respond with no prose.",
      mcp_servers: MCP_SERVERS,
      tools: MCP_TOOLS,
      messages: [
        {
          role: "user",
          content: `Call ${CITIES_TOOL} with query "${q}", limit 50, response_format 'json'. Just call the tool.`,
        },
      ],
    });
    const { toolResults } = parseMessage(response);
    const block = toolResults[0];
    const cities = block ? citiesFrom(parseKaprukaResult(block)) : [];
    return NextResponse.json({ cities });
  } catch (err) {
    console.error("[/api/cities] connector error:", err);
    return NextResponse.json({ cities: [] });
  }
}
