/**
 * scripts/probe-mcp.ts — ONE-OFF DIAGNOSTIC (not part of the app)
 *
 * Makes a raw Streamable-HTTP MCP call to the public Kapruka MCP server and
 * prints the full raw response for `kapruka_search_products`, so we can see
 * the real shape of a product result (fields, nesting, image URLs, price
 * format).
 *
 * No auth, no keys. Run with:  npx tsx scripts/probe-mcp.ts
 *
 * Protocol flow (MCP Streamable HTTP / JSON-RPC 2.0):
 *   1. initialize                 -> capture Mcp-Session-Id response header
 *   2. notifications/initialized  -> required handshake completion
 *   3. tools/call                 -> kapruka_search_products { q, limit }
 *
 * The server may answer either application/json or text/event-stream, so we
 * sniff the content-type and parse SSE frames when needed.
 */

const MCP_URL = "https://mcp.kapruka.com/mcp";
const PROTOCOL_VERSION = "2025-06-18";

/** Parse a Streamable-HTTP response body that may be JSON or SSE. */
async function readBody(res: Response): Promise<unknown> {
  const ct = res.headers.get("content-type") ?? "";
  const text = await res.text();

  if (ct.includes("text/event-stream")) {
    // SSE frames: lines beginning with "data:" carry JSON payloads.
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
    // Return the last (or only) JSON-RPC message in the stream.
    return payloads.length === 1 ? payloads[0] : payloads;
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Send one JSON-RPC message, returning parsed body + the raw Response. */
async function rpc(
  body: Record<string, unknown>,
  sessionId?: string,
): Promise<{ parsed: unknown; res: Response }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    // Streamable HTTP requires the client to accept both content types.
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": PROTOCOL_VERSION,
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;

  const res = await fetch(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  // 202 Accepted (e.g. for notifications) has no body.
  if (res.status === 202) return { parsed: null, res };

  return { parsed: await readBody(res), res };
}

async function main() {
  console.log(`→ MCP endpoint: ${MCP_URL}\n`);

  // ── 1. initialize ──────────────────────────────────────────────────────
  const init = await rpc({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "kapruka-probe", version: "0.0.0" },
    },
  });

  const sessionId =
    init.res.headers.get("mcp-session-id") ??
    init.res.headers.get("Mcp-Session-Id") ??
    undefined;

  console.log("=== initialize response ===");
  console.log("HTTP", init.res.status, init.res.statusText);
  console.log("Mcp-Session-Id:", sessionId ?? "(none)");
  console.log(JSON.stringify(init.parsed, null, 2));
  console.log();

  // ── 2. notifications/initialized ───────────────────────────────────────
  const inited = await rpc(
    { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
    sessionId,
  );
  console.log("=== notifications/initialized ===");
  console.log("HTTP", inited.res.status, inited.res.statusText, "\n");

  // ── 2.5 tools/list : confirm exact input schema ─────────────────────────
  const list = await rpc(
    { jsonrpc: "2.0", id: 99, method: "tools/list", params: {} },
    sessionId,
  );
  const tools = (list.parsed as { result?: { tools?: unknown[] } })?.result
    ?.tools;
  const searchTool = Array.isArray(tools)
    ? (tools.find(
        (t) => (t as { name?: string }).name === "kapruka_search_products",
      ) as Record<string, unknown> | undefined)
    : undefined;
  console.log("=== kapruka_search_products inputSchema ===");
  console.log(JSON.stringify(searchTool?.inputSchema ?? searchTool, null, 2));
  console.log();

  // ── 3. tools/call : kapruka_search_products ──────────────────────────────
  const call = await rpc(
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "kapruka_search_products",
        // NOTE: this tool nests its real arguments under a `params` object
        // (inputSchema requires { params: SearchProductsInput }).
        arguments: {
          params: {
            q: "Chocolate cake", // query term
            limit: 1,
            response_format: "json", // raw structured data, not markdown
          },
        },
      },
    },
    sessionId,
  );

  console.log("=== tools/call → kapruka_search_products { params: { q: 'Chocolate cake', limit: 1, response_format: 'json' } } ===");
  console.log("HTTP", call.res.status, call.res.statusText);
  console.log("--- FULL RAW RESPONSE ---");
  console.log(JSON.stringify(call.parsed, null, 2));

  // MCP tool results commonly wrap text/JSON inside result.content[].
  // If a content block holds an embedded JSON string, pretty-print it too so
  // the real product field shapes are easy to read.
  const result = (call.parsed as { result?: { content?: unknown[] } })?.result;
  const content = result?.content;
  if (Array.isArray(content)) {
    content.forEach((block, i) => {
      const b = block as { type?: string; text?: string };
      if (b?.type === "text" && typeof b.text === "string") {
        try {
          const inner = JSON.parse(b.text);
          console.log(`\n--- decoded content[${i}].text (embedded JSON) ---`);
          console.log(JSON.stringify(inner, null, 2));
        } catch {
          /* plain text/markdown block — already printed in the raw dump */
        }
      }
    });
  }
}

main().catch((err) => {
  console.error("PROBE FAILED:", err);
  process.exit(1);
});

export {};
