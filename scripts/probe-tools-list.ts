/**
 * scripts/probe-tools-list.ts — ONE-OFF DIAGNOSTIC (not part of the app)
 *
 * READ-ONLY. Lists every Kapruka MCP tool and dumps the FULL definition of
 * `kapruka_create_order` (description + input/output schema). This lets us
 * learn the real shape of an order / pay-link response WITHOUT ever calling
 * create_order (which makes a REAL guest order). Never invokes any tool.
 *
 * Run with:  npx tsx scripts/probe-tools-list.ts
 *
 * NOTE: the MCP endpoint is behind a Cloudflare bot challenge. This will 403
 * from datacenter / CI IPs — run it from a normal machine/network.
 */

const MCP_URL = "https://mcp.kapruka.com/mcp";
const PROTOCOL_VERSION = "2025-06-18";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

async function readBody(res: Response): Promise<unknown> {
  const ct = res.headers.get("content-type") ?? "";
  const text = await res.text();
  if (ct.includes("text/event-stream")) {
    const payloads: unknown[] = [];
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (t.startsWith("data:")) {
        const data = t.slice(5).trim();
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

async function rpc(body: Record<string, unknown>, sessionId?: string) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": PROTOCOL_VERSION,
    "User-Agent": UA,
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (res.status === 202) return { parsed: null, res };
  return { parsed: await readBody(res), res };
}

async function main() {
  console.log(`→ MCP endpoint: ${MCP_URL}\n`);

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

  console.log("=== initialize ===");
  console.log("HTTP", init.res.status, init.res.statusText);
  if (init.res.status !== 200) {
    console.log(
      "Blocked (likely Cloudflare). Run this from a normal machine/network.",
    );
    console.log(String(init.parsed).slice(0, 200));
    return;
  }

  const sessionId =
    init.res.headers.get("mcp-session-id") ??
    init.res.headers.get("Mcp-Session-Id") ??
    undefined;

  await rpc(
    { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
    sessionId,
  );

  const list = await rpc(
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    sessionId,
  );

  const tools =
    (list.parsed as { result?: { tools?: Record<string, unknown>[] } })?.result
      ?.tools ?? [];

  console.log("\n=== all tools ===");
  for (const t of tools) console.log("-", t.name);

  const createOrder = tools.find((t) => t.name === "kapruka_create_order");
  console.log("\n=== kapruka_create_order (FULL definition) ===");
  console.log(JSON.stringify(createOrder ?? "(not found)", null, 2));
}

main().catch((err) => {
  console.error("PROBE FAILED:", err);
  process.exit(1);
});

export {};
