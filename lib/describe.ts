/**
 * Product-description enhancement — turns the noisy MCP `description` field
 * (marketing fluff, mashed-together feature lines, SKU/boilerplate) into a short,
 * structured form for the detail panel: one clean summary sentence + a few terse
 * feature bullets. Pure/client-safe (no server imports), so the panel imports the
 * `StructuredDescription` type while the /api/describe route imports the prompt +
 * parser. Mirrors lib/reflection.ts (Haiku call, deterministic parse, fail-open).
 *
 * HARD RULE: the model only ever RE-STRUCTURES facts already in the source — it
 * never invents materials, sizes, or claims (the project's no-fabrication rule).
 */

/** The structured description rendered on the product detail panel. */
export interface StructuredDescription {
  /** One short, natural sentence — what the product is. May be empty. */
  summary: string;
  /** A few very short feature bullets, drawn only from the source description. */
  highlights: string[];
}

/** Haiku 4.5 — cheap, fast; the enhancement is cosmetic, not the Sonnet brain. */
export const DESCRIBE_MODEL = "claude-haiku-4-5";

export const DESCRIBE_SYSTEM = `You rewrite ONE e-commerce product description into a clear, well-structured form for a product detail card. The goal: a shopper should understand the product FULLY at a glance — what it is, and every concrete detail worth knowing — without reading a messy paragraph.

Strict rules:
- Use ONLY information present in the provided description. NEVER invent or assume features, materials, sizes, quantities, ingredients, colours, or claims that aren't stated. If it isn't in the text, leave it out. Don't add praise words like "premium" or "high-quality" unless the source actually says so.
- Capture ALL the useful, concrete information that IS in the source — don't over-trim. It's better to include a real detail than to drop it. Cover things like size/dimensions, material, what's included, ingredients, features, who or what it suits, and use cases — whenever the description mentions them.
- Strip only noise: product codes / SKUs, repeated text, and generic boilerplate ("Available at Kapruka in Sri Lanka", "Buy online now", call-to-action filler).
- Keep it factual, clear, and warm — informative, never salesy.

Output STRICT JSON and nothing else:
{"summary": string, "highlights": string[]}
- "summary": 1 to 2 natural sentences (max ~45 words) describing what the product is and what makes it appealing, in the source's own terms.
- "highlights": 3 to 6 clear bullet points, each a complete, specific detail (max ~16 words). Order them most-useful first. Each bullet should add NEW information, not repeat the summary. Only include details actually in the description; if there genuinely isn't enough for 3 bullets, return fewer (or an empty array).
- No markdown, no code fences, no extra keys, no text outside the JSON object.`;

/** Build the user turn for the describe call. */
export function buildDescribeUserMessage(input: {
  name: string;
  description: string;
}): string {
  const name = input.name.trim();
  const header = name ? `Product name: ${name}\n\n` : "";
  return `${header}Description:\n${input.description.trim()}`;
}

/**
 * Parse + validate the Haiku reply into a StructuredDescription. Deterministic
 * and fail-open: anything malformed, off-shape, or empty returns null so the
 * caller falls back to the cleaned raw description (never a crash, never junk).
 */
export function parseStructuredDescription(
  raw: string,
): StructuredDescription | null {
  if (!raw) return null;

  let text = raw.trim();
  // Tolerate a ```json … ``` fence if the model adds one.
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return null;

  let obj: unknown;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;

  const summary =
    typeof o.summary === "string" ? o.summary.trim().slice(0, 400) : "";
  const highlights = (Array.isArray(o.highlights) ? o.highlights : [])
    .filter((h): h is string => typeof h === "string")
    .map((h) => h.trim().replace(/^[-•*]\s*/, "").slice(0, 180))
    .filter(Boolean)
    .slice(0, 6);

  if (!summary && highlights.length === 0) return null;
  return { summary, highlights };
}
