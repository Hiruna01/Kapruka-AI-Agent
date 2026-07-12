import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import {
  DESCRIBE_MODEL,
  DESCRIBE_SYSTEM,
  buildDescribeUserMessage,
  parseStructuredDescription,
} from "@/lib/describe";
import { guardApi } from "@/lib/api-guard";

// Called when a shopper opens a product, so a real session hits it often —
// a generous per-IP burst limit that still stops a scripted spray of the
// (paid) Haiku call.
const DESCRIBE_RATE_LIMIT = 60; // requests…
const DESCRIBE_RATE_WINDOW_MS = 60_000; // …per minute per IP

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/describe
 *
 * Body:  { name?: string, description: string }
 * Reply: { description: StructuredDescription | null }
 *
 * Reformats one product's noisy MCP `description` into a short summary + a few
 * feature bullets for the detail panel, via a cheap Haiku 4.5 call. Kept SEPARATE
 * from /api/product so the panel's images + variants paint instantly and only the
 * polished copy waits on the model. Best-effort: every failure (no key, bad input,
 * model error, unparseable reply) returns { description: null } — never a 5xx — so
 * the client cleanly falls back to the raw cleaned description.
 */

export async function POST(request: Request) {
  // Same-origin + per-IP guard. On block we return the same { description: null }
  // shape (with the status) so the client cleanly falls back to the raw copy.
  const guard = guardApi(request, {
    bucket: "describe",
    limit: DESCRIBE_RATE_LIMIT,
    windowMs: DESCRIBE_RATE_WINDOW_MS,
  });
  if (!guard.ok) {
    return NextResponse.json(
      { description: null },
      {
        status: guard.status,
        headers:
          guard.status === 429
            ? { "Retry-After": String(guard.retryAfterSec) }
            : undefined,
      },
    );
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return NextResponse.json({ description: null });

  let body: { name?: unknown; description?: unknown };
  try {
    body = (await request.json()) as { name?: unknown; description?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : "";
  // Nothing to polish — let the client show the raw (cleaned) text instead.
  if (description.length < 12) return NextResponse.json({ description: null });

  try {
    const client = new Anthropic({ apiKey });
    const resp = await client.messages.create({
      model: DESCRIBE_MODEL,
      max_tokens: 700,
      system: DESCRIBE_SYSTEM,
      messages: [
        { role: "user", content: buildDescribeUserMessage({ name, description }) },
      ],
    });
    const raw = resp.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    return NextResponse.json({ description: parseStructuredDescription(raw) });
  } catch (err) {
    console.error("[/api/describe] error (falling back to raw):", err);
    return NextResponse.json({ description: null });
  }
}
