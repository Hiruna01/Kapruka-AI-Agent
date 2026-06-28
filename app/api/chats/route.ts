import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/supabase/memory-server";
import {
  listConversations,
  syncConversation,
} from "@/lib/supabase/chats-server";
import type { StoredChatMessage } from "@/lib/chats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET  /api/chats        → the caller's recent conversations (future history list).
 * POST /api/chats        → sync a whole conversation (create-or-upsert), returns
 *                          { sessionId }. Anonymous callers get { sessionId: null }
 *                          and nothing is persisted — chat history requires login.
 *
 * Identity is the VERIFIED bearer token only (resolveUserId), never a client id.
 * Best-effort throughout: a failure returns a soft 200 so it never breaks chat.
 */

export async function GET(request: Request): Promise<Response> {
  try {
    const userId = await resolveUserId(request);
    if (!userId) return NextResponse.json({ sessions: [] });
    return NextResponse.json({ sessions: await listConversations(userId) });
  } catch (err) {
    console.error("[/api/chats] list failed:", err);
    return NextResponse.json({ sessions: [] });
  }
}

type SyncBody = {
  sessionId?: unknown;
  title?: unknown;
  messages?: unknown;
};

function readMessages(value: unknown): StoredChatMessage[] {
  if (!Array.isArray(value)) return [];
  const out: StoredChatMessage[] = [];
  for (const it of value) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id : "";
    const role = o.role === "assistant" ? "assistant" : o.role === "user" ? "user" : null;
    if (!id || !role) continue;
    out.push({
      id,
      role,
      content: typeof o.content === "string" ? o.content : "",
      meta: o.meta && typeof o.meta === "object" ? (o.meta as StoredChatMessage["meta"]) : {},
    });
  }
  return out;
}

export async function POST(request: Request): Promise<Response> {
  let body: SyncBody;
  try {
    body = (await request.json()) as SyncBody;
  } catch {
    return NextResponse.json({ sessionId: null }, { status: 400 });
  }

  try {
    const userId = await resolveUserId(request);
    // Anonymous → no persistence (history requires login). Soft success.
    if (!userId) return NextResponse.json({ sessionId: null });

    const messages = readMessages(body.messages);
    if (messages.length === 0) return NextResponse.json({ sessionId: null });

    const sessionId = typeof body.sessionId === "string" && body.sessionId ? body.sessionId : null;
    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : "New conversation";

    const result = await syncConversation({ userId, sessionId, title, messages });
    return NextResponse.json(result ?? { sessionId: null });
  } catch (err) {
    console.error("[/api/chats] sync failed:", err);
    return NextResponse.json({ sessionId: null });
  }
}
