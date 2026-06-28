import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/supabase/memory-server";
import { loadConversation } from "@/lib/supabase/chats-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/chats/[id] → { messages } for the caller's own conversation (used to
 * restore the active chat after a browser refresh). 404 when the session is
 * unknown or belongs to someone else (loadConversation verifies ownership).
 * Requires a verified bearer token — anonymous callers have no stored chats.
 */
export async function GET(
  request: Request,
  { params }: { params: { id: string } },
): Promise<Response> {
  try {
    const userId = await resolveUserId(request);
    if (!userId) return NextResponse.json({ messages: [] }, { status: 401 });

    const messages = await loadConversation(userId, params.id);
    if (messages === null) {
      return NextResponse.json({ messages: [] }, { status: 404 });
    }
    return NextResponse.json({ messages });
  } catch (err) {
    console.error("[/api/chats/[id]] load failed:", err);
    return NextResponse.json({ messages: [] }, { status: 500 });
  }
}
