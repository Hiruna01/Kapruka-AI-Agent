import type Anthropic from "@anthropic-ai/sdk";

/**
 * Helpers for reading an Anthropic Messages API response that used the Kapruka
 * MCP connector. Everything here selects content blocks **by type**, never by
 * positional index — the order and count of blocks varies run to run, so
 * `content[0]` is never a safe assumption.
 */

type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
type BetaContentBlock = BetaMessage["content"][number];
type BetaMCPToolUseBlock = Anthropic.Beta.Messages.BetaMCPToolUseBlock;
type BetaMCPToolResultBlock = Anthropic.Beta.Messages.BetaMCPToolResultBlock;

/** A single MCP tool invocation Claude made (tool name + the input it passed). */
export interface McpToolUse {
  id: string;
  name: string;
  serverName: string;
  input: unknown;
}

// Kapruka commerce data shapes live in lib/types.ts (single source of truth).
// Re-export the ones tied to MCP results so callers parsing those results can
// import the matching type from this module too.
export type {
  KaprukaProduct,
  KaprukaProductDetail,
  KaprukaOrderResult,
} from "@/lib/types";

/** Everything we pull out of one assistant response, grouped by block type. */
export interface ParsedMessage {
  /** All `text` blocks, in order, joined into the assistant's spoken reply. */
  text: string;
  /** Every `mcp_tool_use` block — what Claude asked the MCP to do. */
  toolUses: McpToolUse[];
  /** Every `mcp_tool_result` block — the raw payloads the MCP sent back. */
  toolResults: BetaMCPToolResultBlock[];
}

function isTextBlock(
  block: BetaContentBlock,
): block is Extract<BetaContentBlock, { type: "text" }> {
  return block.type === "text";
}

function isToolUseBlock(
  block: BetaContentBlock,
): block is BetaMCPToolUseBlock {
  return block.type === "mcp_tool_use";
}

function isToolResultBlock(
  block: BetaContentBlock,
): block is BetaMCPToolResultBlock {
  return block.type === "mcp_tool_result";
}

/**
 * Walk the response content once and bucket it by block type. Returns the
 * joined assistant text plus the tool-use and tool-result blocks separately.
 */
export function parseMessage(response: BetaMessage): ParsedMessage {
  const text: string[] = [];
  const toolUses: McpToolUse[] = [];
  const toolResults: BetaMCPToolResultBlock[] = [];

  for (const block of response.content) {
    if (isTextBlock(block)) {
      text.push(block.text);
    } else if (isToolUseBlock(block)) {
      toolUses.push({
        id: block.id,
        name: block.name,
        serverName: block.server_name,
        input: block.input,
      });
    } else if (isToolResultBlock(block)) {
      toolResults.push(block);
    }
  }

  return { text: text.join("\n\n").trim(), toolUses, toolResults };
}

/** The MCP tool name that creates a real guest order and returns a pay link. */
export const CREATE_ORDER_TOOL = "kapruka_create_order";

const CHECKOUT_URL_KEY = "checkout_url";
const PAY_LINK_KEY = /^(checkout[_-]?(link|url)|pay(ment)?[_-]?(link|url))$/i;
const GENERIC_LINK_KEY = /^(url|link)$/i;

/**
 * Pull the click-to-pay URL out of a parsed `create_order` payload. The real
 * field is `checkout_url` (confirmed via tools/list — see
 * scripts/probe-tools-list.ts): { checkout_url, order_ref, summary, expires_at }.
 * We read that key directly, then fall back to a heuristic search of
 * pay/checkout-named keys (and any generic http(s) url/link), recursing a few
 * levels, in case the shape shifts.
 *
 * NOTE: create_order must be called with response_format:'json' for the result
 * to parse into an object — a default markdown result won't. Returns `null` if
 * nothing link-like is found.
 */
export function extractPayLink(data: unknown, depth = 0): string | null {
  if (depth > 4 || data === null || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;

  if (typeof obj[CHECKOUT_URL_KEY] === "string") {
    return obj[CHECKOUT_URL_KEY] as string;
  }

  const entries = Object.entries(obj);
  for (const [key, value] of entries) {
    if (typeof value === "string" && PAY_LINK_KEY.test(key)) return value;
  }
  for (const [key, value] of entries) {
    if (
      typeof value === "string" &&
      GENERIC_LINK_KEY.test(key) &&
      /^https?:\/\//i.test(value)
    ) {
      return value;
    }
  }
  for (const [, value] of entries) {
    const found = extractPayLink(value, depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * Kapruka tool results are single-encoded: the result block's content is
 * `[{ type: "text", text: "<json>" }]`, where that `text` is a JSON string of
 * the real payload (e.g. `{ results, next_cursor, applied_filters }` for a
 * search). Parsing it once gives the structured object. Confirmed against a
 * live run saved in scripts/probe-output.json. Returns `null` on malformed
 * data rather than throwing.
 */
export function parseKaprukaResult(block: BetaMCPToolResultBlock): unknown | null {
  try {
    const { content } = block;
    const text =
      typeof content === "string"
        ? content
        : content.find((b) => b.type === "text")?.text;
    if (typeof text !== "string") return null;

    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
