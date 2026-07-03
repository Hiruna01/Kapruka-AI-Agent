import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { parseMessage, parseKaprukaResult } from "@/lib/mcp-parse";
import { getProductDirect } from "@/lib/kapruka-mcp";
import { cleanProductName } from "@/lib/products";
import type { KaprukaProductDetail } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/product
 *
 * Body:  { id: string, name?: string }
 * Reply: { detail: KaprukaProductDetail | null }
 *
 * Fetches one product's full detail (description, variants, gallery) for the
 * right-hand detail panel, which opens when a user taps a card in the carousel.
 *
 * Two-tier strategy, fastest first:
 *   1. DIRECT MCP call (lib/kapruka-mcp) — a plain HTTP lookup, no LLM. This is
 *      the fast path; it skips Claude inference entirely.
 *   2. FALLBACK: the Anthropic MCP connector (same proven path as /api/chat).
 *      Used only if the direct call throws — the Kapruka endpoint is behind
 *      Cloudflare and may 403 datacenter IPs (e.g. serverless), whereas
 *      Anthropic's connector always reaches it.
 *
 * Both paths are read-only lookups — no orders, no side effects.
 */

const MODEL = "claude-sonnet-4-6";
const MAX_TOKENS = 4000;
const MCP_BETA = "mcp-client-2025-11-20";
const GET_PRODUCT_TOOL = "kapruka_get_product";

const MCP_SERVERS: Anthropic.Beta.Messages.BetaRequestMCPServerURLDefinition[] = [
  { type: "url", url: "https://mcp.kapruka.com/mcp", name: "kapruka" },
];

// MCP connector 2025-11-20 requires each server to be referenced by a toolset.
const MCP_TOOLS: Anthropic.Beta.Messages.BetaMCPToolset[] = [
  { type: "mcp_toolset", mcp_server_name: "kapruka" },
];

type ProductRequest = { id?: unknown; name?: unknown };

/** Repair upstream HTML junk in the detail's name (see cleanProductName). */
function withCleanName(detail: KaprukaProductDetail | null): KaprukaProductDetail | null {
  if (!detail || typeof detail.name !== "string") return detail;
  return { ...detail, name: cleanProductName(detail.name) };
}

export async function POST(request: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;

  let body: ProductRequest;
  try {
    body = (await request.json()) as ProductRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!id) {
    return NextResponse.json(
      { error: "Field 'id' is required." },
      { status: 400 },
    );
  }

  // ── Fast path: direct MCP lookup (no LLM) ──────────────────────────────
  try {
    const detail = await getProductDirect(id);
    if (detail) return NextResponse.json({ detail: withCleanName(detail) });
    // Reachable but no product found — no point invoking Claude for the same.
    console.warn(`[/api/product] direct lookup returned no detail for ${id}`);
    return NextResponse.json({ detail: null });
  } catch (err) {
    // Endpoint unreachable/blocked (e.g. Cloudflare 403 from serverless) —
    // fall through to the connector path below.
    console.warn(
      "[/api/product] direct MCP call failed, falling back to connector:",
      err instanceof Error ? err.message : err,
    );
  }

  // ── Fallback: Anthropic MCP connector ──────────────────────────────────
  if (!apiKey) {
    return NextResponse.json(
      { error: "Couldn't load product details." },
      { status: 502 },
    );
  }
  const client = new Anthropic({ apiKey });

  const instruction =
    `Call ${GET_PRODUCT_TOOL} to fetch the full details of the product with ` +
    `id "${id}"${name ? ` (name: "${name}")` : ""}. Always request ` +
    `response_format: 'json'. Do not write any explanation — just call the tool.`;

  try {
    const response = await client.beta.messages.create({
      betas: [MCP_BETA],
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system:
        "You are a product-detail fetcher for Kapruka. Use the Kapruka MCP " +
        "tools only. Respond with no prose.",
      mcp_servers: MCP_SERVERS,
      tools: MCP_TOOLS,
      messages: [{ role: "user", content: instruction }],
    });

    console.log("[/api/product] usage", response.usage);

    const { toolUses, toolResults } = parseMessage(response);
    const toolNameById = new Map(toolUses.map((t) => [t.id, t.name]));

    // Prefer the get_product result; fall back to the first non-error result.
    const blocks = toolResults.map((block) => ({
      toolName: toolNameById.get(block.tool_use_id) ?? "",
      isError: block.is_error,
      data: parseKaprukaResult(block),
    }));

    const match =
      blocks.find((b) => b.toolName === GET_PRODUCT_TOOL && !b.isError) ??
      blocks.find((b) => !b.isError && b.data);

    const detail = (match?.data as KaprukaProductDetail | undefined) ?? null;

    return NextResponse.json({ detail: withCleanName(detail) });
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      console.error(`[/api/product] Anthropic error ${err.status}:`, err.message);
      return NextResponse.json(
        { error: "Couldn't load product details. Please try again." },
        { status: 502 },
      );
    }
    console.error("[/api/product] Unexpected error:", err);
    return NextResponse.json(
      { error: "Something went wrong." },
      { status: 500 },
    );
  }
}
