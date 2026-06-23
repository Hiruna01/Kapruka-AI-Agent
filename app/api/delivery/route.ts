import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { parseMessage, parseKaprukaResult } from "@/lib/mcp-parse";
import { checkDeliveryDirect } from "@/lib/kapruka-mcp";
import { parseDeliveryPayload, isPastDate } from "@/lib/delivery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/delivery
 *
 * Body:  { city: string, date: string (YYYY-MM-DD), productId?: string }
 * Reply: { result: DeliveryCheck | null, error: DeliveryError | null }
 *
 * Validates a delivery date/city against kapruka_check_delivery. Same two-tier
 * strategy as /api/product: a direct MCP call first (fast, no LLM), then the
 * Anthropic MCP connector as a fallback for Cloudflare 403s from serverless.
 * Read-only — never creates an order.
 */

const MODEL = "claude-sonnet-4-6";
const MAX_TOKENS = 2000;
const MCP_BETA = "mcp-client-2025-11-20";
const CHECK_DELIVERY_TOOL = "kapruka_check_delivery";

const MCP_SERVERS: Anthropic.Beta.Messages.BetaRequestMCPServerURLDefinition[] = [
  { type: "url", url: "https://mcp.kapruka.com/mcp", name: "kapruka" },
];
const MCP_TOOLS: Anthropic.Beta.Messages.BetaMCPToolset[] = [
  { type: "mcp_toolset", mcp_server_name: "kapruka" },
];

type DeliveryRequest = { city?: unknown; date?: unknown; productId?: unknown };

export async function POST(request: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;

  let body: DeliveryRequest;
  try {
    body = (await request.json()) as DeliveryRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const city = typeof body.city === "string" ? body.city.trim() : "";
  const date = typeof body.date === "string" ? body.date.trim() : "";
  const productId =
    typeof body.productId === "string" && body.productId.trim()
      ? body.productId.trim()
      : undefined;

  if (!city || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json(
      { result: null, error: { code: "missing_field", message: "City and a YYYY-MM-DD date are required." } },
      { status: 400 },
    );
  }

  // Defence in depth — the UI already disables past dates.
  if (isPastDate(date)) {
    return NextResponse.json({
      result: null,
      error: { code: "past_delivery_date", message: "That date is in the past." },
    });
  }

  // ── Fast path: direct MCP call (no LLM) ────────────────────────────────
  try {
    const raw = await checkDeliveryDirect(city, date, productId);
    return NextResponse.json(parseDeliveryPayload(raw));
  } catch (err) {
    console.warn(
      "[/api/delivery] direct MCP call failed, falling back to connector:",
      err instanceof Error ? err.message : err,
    );
  }

  // ── Fallback: Anthropic MCP connector ──────────────────────────────────
  if (!apiKey) {
    return NextResponse.json(
      { result: null, error: { code: null, message: "Couldn't check delivery." } },
      { status: 502 },
    );
  }
  const client = new Anthropic({ apiKey });

  const instruction =
    `Call ${CHECK_DELIVERY_TOOL} with city "${city}", delivery_date "${date}"` +
    `${productId ? `, product_id "${productId}"` : ""}, and response_format 'json'. ` +
    `Do not write any explanation — just call the tool.`;

  try {
    const response = await client.beta.messages.create({
      betas: [MCP_BETA],
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system:
        "You are a delivery-availability checker for Kapruka. Use the Kapruka " +
        "MCP tools only. Respond with no prose.",
      mcp_servers: MCP_SERVERS,
      tools: MCP_TOOLS,
      messages: [{ role: "user", content: instruction }],
    });

    console.log("[/api/delivery] usage", response.usage);

    const { toolUses, toolResults } = parseMessage(response);
    const toolNameById = new Map(toolUses.map((t) => [t.id, t.name]));
    const block =
      toolResults.find(
        (b) => toolNameById.get(b.tool_use_id) === CHECK_DELIVERY_TOOL,
      ) ?? toolResults[0];

    if (!block) {
      return NextResponse.json({
        result: null,
        error: { code: null, message: "No delivery data returned." },
      });
    }

    return NextResponse.json(parseDeliveryPayload(parseKaprukaResult(block)));
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      console.error(`[/api/delivery] Anthropic error ${err.status}:`, err.message);
    } else {
      console.error("[/api/delivery] Unexpected error:", err);
    }
    return NextResponse.json(
      { result: null, error: { code: null, message: "Couldn't check delivery. Please try again." } },
      { status: 502 },
    );
  }
}
