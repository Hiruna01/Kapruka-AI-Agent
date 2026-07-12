import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { parseMessage, parseKaprukaResult } from "@/lib/mcp-parse";
import { createOrderDirect } from "@/lib/kapruka-mcp";
import { parseOrderResult } from "@/lib/order";
import { validateOrderItems, validateCheckoutProfile } from "@/lib/memory-extract";
import {
  recordOrder,
  resolveUserId,
  saveCheckoutProfile,
} from "@/lib/supabase/memory-server";
import { guardApi } from "@/lib/api-guard";
import type { KaprukaOrderResult } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/order
 *
 * Body:  { payload: <kapruka_create_order params> }
 * Reply: { result: KaprukaOrderResult | null, error: { code, message } | null }
 *
 * ⚠️ create_order places a REAL guest order and returns a click-to-pay link.
 * This is TEST MODE: we surface the link as non-clickable text and never pay.
 * The link is only ever produced by an EXPLICIT user click on "Create pay link".
 *
 * Direct MCP first (deterministic payload, no LLM), Anthropic-connector fallback
 * for Cloudflare 403s. A 403 blocks the request before any order is created, so
 * the fallback can't double-order.
 */

const MODEL = "claude-sonnet-4-6";
const MCP_BETA = "mcp-client-2025-11-20";
const CREATE_ORDER_TOOL = "kapruka_create_order";

const MCP_SERVERS: Anthropic.Beta.Messages.BetaRequestMCPServerURLDefinition[] = [
  { type: "url", url: "https://mcp.kapruka.com/mcp", name: "kapruka" },
];
const MCP_TOOLS: Anthropic.Beta.Messages.BetaMCPToolset[] = [
  { type: "mcp_toolset", mcp_server_name: "kapruka" },
];

type OrderRequest = { payload?: unknown; items?: unknown; saveProfile?: unknown };

type OrderOutcome = ReturnType<typeof parseOrderResult>;

/** Fallback order ref when create_order somehow returns none (demo-safe id). */
function generateOrderRef(): string {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
    d.getDate(),
  ).padStart(2, "0")}`;
  return `KAP-${ymd}-${Math.floor(1000 + Math.random() * 9000)}`;
}

/**
 * On a successful order, record it into memory (order_history for signed-in,
 * session for anonymous) using the order_ref from create_order (or a generated
 * one), the client-supplied line items (validated), and the recipient/city from
 * the order payload. Best-effort: a failed write never breaks the order reply.
 */
async function recordIfPlaced(
  request: Request,
  payload: Record<string, unknown>,
  items: unknown,
  saveProfile: unknown,
  outcome: OrderOutcome,
): Promise<Response> {
  const result = outcome.result as KaprukaOrderResult | null;
  if (result) {
    try {
      const userId = await resolveUserId(request);
      const sessionId = request.headers.get("x-kapruka-session");
      const recipient = payload.recipient as { name?: unknown } | undefined;
      const delivery = payload.delivery as { city?: unknown } | undefined;
      await recordOrder({
        userId,
        sessionId,
        order: {
          order_ref: result.order_ref?.trim() || generateOrderRef(),
          items: validateOrderItems(items),
          recipient_name: typeof recipient?.name === "string" ? recipient.name : null,
          city: typeof delivery?.city === "string" ? delivery.city : null,
        },
      });

      // Magic Checkout: persist the delivery details so the next order for this
      // person (or self) is one-tap. Signed-in only; this is the deliberate
      // exception where phone/address ARE stored — at an explicit checkout.
      if (userId) {
        const save = validateCheckoutProfile(saveProfile);
        if (save) await saveCheckoutProfile(userId, save);
      }
    } catch (err) {
      console.error("[/api/order] memory write failed:", err);
    }
  }
  return NextResponse.json(outcome);
}

// Real orders + a shared 30/hour Kapruka cap → keep per-IP well under it. A
// real shopper places one or two; this allows retries but blocks a spray.
const ORDER_RATE_LIMIT = 5; // orders…
const ORDER_RATE_WINDOW_MS = 10 * 60_000; // …per 10 minutes per IP

export async function POST(request: Request) {
  // Same-origin + per-IP guard — returned in this route's { result, error } shape.
  const guard = guardApi(request, {
    bucket: "order",
    limit: ORDER_RATE_LIMIT,
    windowMs: ORDER_RATE_WINDOW_MS,
  });
  if (!guard.ok) {
    return NextResponse.json(
      {
        result: null,
        error: {
          code: guard.reason,
          message:
            guard.reason === "rate_limited"
              ? "Too many order attempts — please wait a moment and try again."
              : "Request blocked.",
        },
      },
      {
        status: guard.status,
        headers:
          guard.status === 429
            ? { "Retry-After": String(guard.retryAfterSec) }
            : undefined,
      },
    );
  }

  let body: OrderRequest;
  try {
    body = (await request.json()) as OrderRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const payload = body.payload;
  if (!payload || typeof payload !== "object") {
    return NextResponse.json(
      { result: null, error: { code: "missing_field", message: "Order payload is required." } },
      { status: 400 },
    );
  }

  console.warn(
    "[/api/order] ⚠️ TEST MODE: creating a REAL guest order via kapruka_create_order. " +
      "DO NOT complete payment. Cap: 30 orders/hour.",
  );

  // ── Fast path: direct MCP (deterministic payload) ──────────────────────
  try {
    const raw = await createOrderDirect(payload as Record<string, unknown>);
    return await recordIfPlaced(
      request,
      payload as Record<string, unknown>,
      body.items,
      body.saveProfile,
      parseOrderResult(raw),
    );
  } catch (err) {
    console.warn(
      "[/api/order] direct MCP call failed, falling back to connector:",
      err instanceof Error ? err.message : err,
    );
  }

  // ── Fallback: Anthropic MCP connector ──────────────────────────────────
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { result: null, error: { code: null, message: "Couldn't create the order." } },
      { status: 502 },
    );
  }
  const client = new Anthropic({ apiKey });

  const instruction =
    `Call ${CREATE_ORDER_TOOL} with EXACTLY these params (do not change any value) ` +
    `and response_format 'json'. Just call the tool, no prose:\n` +
    JSON.stringify(payload);

  try {
    const response = await client.beta.messages.create({
      betas: [MCP_BETA],
      model: MODEL,
      max_tokens: 2000,
      system:
        "You are an order-submission relay for Kapruka. Call the create_order tool " +
        "with the exact params provided. Respond with no prose.",
      mcp_servers: MCP_SERVERS,
      tools: MCP_TOOLS,
      messages: [{ role: "user", content: instruction }],
    });

    console.log("[/api/order] usage", response.usage);

    const { toolUses, toolResults } = parseMessage(response);
    const toolNameById = new Map(toolUses.map((t) => [t.id, t.name]));
    const block =
      toolResults.find((b) => toolNameById.get(b.tool_use_id) === CREATE_ORDER_TOOL) ??
      toolResults[0];

    if (!block) {
      return NextResponse.json({
        result: null,
        error: { code: null, message: "No order confirmation returned." },
      });
    }
    return await recordIfPlaced(
      request,
      payload as Record<string, unknown>,
      body.items,
      body.saveProfile,
      parseOrderResult(parseKaprukaResult(block)),
    );
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      console.error(`[/api/order] Anthropic error ${err.status}:`, err.message);
    } else {
      console.error("[/api/order] Unexpected error:", err);
    }
    return NextResponse.json(
      { result: null, error: { code: null, message: "Couldn't create the order. Please try again." } },
      { status: 502 },
    );
  }
}
