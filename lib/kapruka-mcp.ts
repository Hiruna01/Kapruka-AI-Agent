import type { KaprukaProductDetail } from "@/lib/types";

/**
 * Direct, server-side client for the Kapruka MCP over Streamable HTTP
 * (JSON-RPC 2.0). This bypasses Claude for *deterministic* read lookups like
 * `kapruka_get_product`, so the detail panel doesn't pay LLM-inference latency.
 *
 * Protocol flow: initialize -> notifications/initialized -> tools/call.
 *
 * IMPORTANT: the endpoint sits behind Cloudflare and 403s some datacenter IPs
 * (e.g. serverless/CI). Callers MUST treat a throw here as "fall back to the
 * Anthropic MCP connector path" rather than a hard failure. No auth, no keys.
 */

const MCP_URL = "https://mcp.kapruka.com/mcp";
const PROTOCOL_VERSION = "2025-06-18";
const TIMEOUT_MS = 8000;

/** Parse a Streamable-HTTP body that may be application/json or SSE frames. */
async function readBody(res: Response): Promise<unknown> {
  const ct = res.headers.get("content-type") ?? "";
  const text = await res.text();

  if (ct.includes("text/event-stream")) {
    const payloads: unknown[] = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith("data:")) {
        const data = trimmed.slice(5).trim();
        if (data && data !== "[DONE]") {
          try {
            payloads.push(JSON.parse(data));
          } catch {
            payloads.push(data);
          }
        }
      }
    }
    return payloads.length === 1 ? payloads[0] : payloads;
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function rpc(
  body: Record<string, unknown>,
  signal: AbortSignal,
  sessionId?: string,
): Promise<{ parsed: unknown; res: Response }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": PROTOCOL_VERSION,
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;

  const res = await fetch(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    // Drain so the connection can be reused, then surface for the fallback.
    await res.text().catch(() => undefined);
    throw new Error(`MCP HTTP ${res.status}`);
  }
  if (res.status === 202) return { parsed: null, res };
  return { parsed: await readBody(res), res };
}

/** Pull the single-encoded JSON payload out of a tools/call result block. */
function parseToolResult(parsed: unknown): unknown | null {
  const result = (parsed as { result?: { content?: unknown[]; isError?: boolean } })
    ?.result;
  if (!result || result.isError) return null;
  const content = result.content;
  if (!Array.isArray(content)) return null;
  const textBlock = content.find(
    (b) => (b as { type?: string }).type === "text",
  ) as { text?: string } | undefined;
  if (typeof textBlock?.text !== "string") return null;
  try {
    return JSON.parse(textBlock.text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Like parseToolResult, but keeps the payload even when isError is set —
 * check_delivery returns its "Error (...)" cases as content, and we want to
 * surface those rather than drop them.
 */
function parseToolResultRaw(parsed: unknown): unknown | null {
  const content = (parsed as { result?: { content?: unknown[] } })?.result?.content;
  if (!Array.isArray(content)) return null;
  const textBlock = content.find(
    (b) => (b as { type?: string }).type === "text",
  ) as { text?: string } | undefined;
  if (typeof textBlock?.text !== "string") return null;
  try {
    return JSON.parse(textBlock.text) as unknown;
  } catch {
    return textBlock.text; // a bare "Error: ..." string that isn't JSON
  }
}

function isProductDetail(value: unknown): value is KaprukaProductDetail {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  return typeof p.id === "string" && typeof p.name === "string";
}

/**
 * Fetch one product's full detail directly from the MCP. Returns the parsed
 * detail, or throws if the endpoint is unreachable / blocked (so the caller can
 * fall back to the Anthropic connector).
 */
export async function getProductDirect(
  productId: string,
  currency = "LKR",
): Promise<KaprukaProductDetail | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const init = await rpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "kapruka-concierge", version: "1.0.0" },
        },
      },
      controller.signal,
    );

    const sessionId =
      init.res.headers.get("mcp-session-id") ??
      init.res.headers.get("Mcp-Session-Id") ??
      undefined;

    await rpc(
      { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      controller.signal,
      sessionId,
    );

    const call = await rpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "kapruka_get_product",
          // Args nest under `params` (confirmed via tools/list inputSchema).
          arguments: {
            params: { product_id: productId, currency, response_format: "json" },
          },
        },
      },
      controller.signal,
      sessionId,
    );

    const payload = parseToolResult(call.parsed);
    return isProductDetail(payload) ? payload : null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Check delivery feasibility directly from the MCP (no LLM). Returns the parsed
 * payload — an object on success, or a string like "Error (city_not_found): …"
 * on failure (callers normalise via lib/delivery `parseDeliveryPayload`).
 * Throws only on transport failure (unreachable / Cloudflare 403) so the caller
 * can fall back to the Anthropic connector.
 */
export async function checkDeliveryDirect(
  city: string,
  deliveryDate: string,
  productId?: string,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const init = await rpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "kapruka-concierge", version: "1.0.0" },
        },
      },
      controller.signal,
    );

    const sessionId =
      init.res.headers.get("mcp-session-id") ??
      init.res.headers.get("Mcp-Session-Id") ??
      undefined;

    await rpc(
      { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      controller.signal,
      sessionId,
    );

    const call = await rpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "kapruka_check_delivery",
          arguments: {
            params: {
              city,
              delivery_date: deliveryDate,
              ...(productId ? { product_id: productId } : {}),
              response_format: "json",
            },
          },
        },
      },
      controller.signal,
      sessionId,
    );

    return parseToolResultRaw(call.parsed);
  } finally {
    clearTimeout(timer);
  }
}

/** Shared MCP session bootstrap: initialize → notifications/initialized. */
async function openSession(signal: AbortSignal): Promise<string | undefined> {
  const init = await rpc(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "kapruka-concierge", version: "1.0.0" },
      },
    },
    signal,
  );
  const sessionId =
    init.res.headers.get("mcp-session-id") ??
    init.res.headers.get("Mcp-Session-Id") ??
    undefined;
  await rpc(
    { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
    signal,
    sessionId,
  );
  return sessionId;
}

/**
 * Search the canonical delivery-city list. A `query` is REQUIRED in practice —
 * without one the MCP returns only the first 25 cities alphabetically (all A's),
 * so city autocomplete must query as the user types.
 */
export async function listDeliveryCitiesDirect(
  query?: string,
  limit = 50,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const sessionId = await openSession(controller.signal);
    const call = await rpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "kapruka_list_delivery_cities",
          arguments: {
            params: {
              ...(query ? { query } : {}),
              limit,
              response_format: "json",
            },
          },
        },
      },
      controller.signal,
      sessionId,
    );
    return parseToolResult(call.parsed);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Create a guest-checkout order directly from the MCP. ⚠️ This places a REAL
 * order and returns a click-to-pay link — treat as TEST MODE; never pay. Returns
 * the parsed payload (object on success, "Error (...)" string on failure).
 * Throws only on transport failure (so the caller can fall back); a Cloudflare
 * 403 blocks the request before any order is created, so a fallback is safe.
 */
export async function createOrderDirect(
  params: Record<string, unknown>,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS * 2);
  try {
    const sessionId = await openSession(controller.signal);
    const call = await rpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "kapruka_create_order",
          arguments: { params: { ...params, response_format: "json" } },
        },
      },
      controller.signal,
      sessionId,
    );
    return parseToolResultRaw(call.parsed);
  } finally {
    clearTimeout(timer);
  }
}
