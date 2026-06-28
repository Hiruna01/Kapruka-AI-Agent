/**
 * Turn a Kapruka MCP tool call into warm, human-readable status text for the
 * "visible thinking" surface (see components/AgentActivity). Pure and runtime-
 * safe (used by the streaming /api/chat route on the server). Never throws — an
 * unrecognised tool or odd args fall back to a friendly default.
 *
 * Gotcha mirror (CLAUDE.md): every Kapruka tool nests its real args under a
 * `params` object, so we read `input.params` first and fall back to `input`.
 */

function paramsOf(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object") return {};
  const obj = input as Record<string, unknown>;
  const params = obj.params;
  if (params && typeof params === "object") return params as Record<string, unknown>;
  return obj;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** "kapruka_search_products" → "Search products" (last-resort label). */
function humanizeToolName(name: string): string {
  const stripped = name.replace(/^kapruka_/, "").replace(/_/g, " ").trim();
  if (!stripped) return "Working";
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

export function toolActivityLabel(name: string, input?: unknown): string {
  const p = paramsOf(input);

  switch (name) {
    case "kapruka_search_products": {
      const q = str(p.q) || str(p.query) || str(p.search);
      return q ? `Searching for ${q}…` : "Searching the store…";
    }
    case "kapruka_get_product":
      return "Pulling up the details…";
    case "kapruka_list_categories":
      return "Browsing categories…";
    case "kapruka_list_delivery_cities": {
      const q = str(p.query) || str(p.q);
      return q ? `Finding cities matching "${q}"…` : "Looking up delivery cities…";
    }
    case "kapruka_check_delivery": {
      const city = str(p.city);
      return city ? `Checking delivery to ${city}…` : "Checking delivery…";
    }
    case "kapruka_create_order":
      return "Creating your pay link…";
    case "kapruka_track_order": {
      const ref = str(p.order_number) || str(p.order_ref) || str(p.order_id);
      return ref ? `Tracking order ${ref}…` : "Tracking your order…";
    }
    default:
      return `${humanizeToolName(name)}…`;
  }
}
