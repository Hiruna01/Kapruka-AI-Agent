import "server-only";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import type { ChatSessionSummary, StoredChatMessage } from "@/lib/chats";

/**
 * Server-only chat persistence. Uses the SERVICE-ROLE client, always scoped by a
 * VERIFIED user_id resolved from the request's bearer token (see resolveUserId)
 * — never an id supplied by the client. RLS is the backstop, this is the gate.
 */

/**
 * Sync a whole conversation: ensure a session row exists (create it if
 * `sessionId` is null), then UPSERT every message keyed by its client id (so
 * repeated syncs are idempotent — no dedupe or seq bookkeeping). Returns the
 * session id the client should remember. Best-effort; throws are caught by the
 * route, which degrades to "not persisted this turn".
 */
export async function syncConversation(opts: {
  userId: string;
  sessionId: string | null;
  title: string;
  messages: StoredChatMessage[];
}): Promise<{ sessionId: string } | null> {
  if (!isSupabaseConfigured) return null;
  const { userId, title } = opts;
  const supabase = getSupabaseServiceClient();

  // Resolve the session — verify an incoming id actually belongs to this user
  // before writing to it (never trust a client-supplied session id).
  let sessionId = opts.sessionId;
  if (sessionId) {
    const { data } = await supabase
      .from("chat_sessions")
      .select("id")
      .eq("id", sessionId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!data) sessionId = null; // unknown / not theirs → make a fresh one
  }

  if (!sessionId) {
    const { data, error } = await supabase
      .from("chat_sessions")
      .insert({ user_id: userId, title })
      .select("id")
      .single();
    if (error || !data) throw error ?? new Error("Failed to create chat session");
    sessionId = data.id as string;
  }

  if (opts.messages.length > 0) {
    const rows = opts.messages.map((m, i) => ({
      id: m.id,
      session_id: sessionId,
      user_id: userId,
      role: m.role,
      content: m.content,
      meta: m.meta ?? {},
      seq: i,
    }));
    const { error } = await supabase
      .from("chat_messages")
      .upsert(rows, { onConflict: "id" });
    if (error) throw error;

    // Keep the title fresh on the first sync and bump recency every time.
    await supabase
      .from("chat_sessions")
      .update({ title, last_message_at: new Date().toISOString() })
      .eq("id", sessionId)
      .eq("user_id", userId);
  }

  return { sessionId };
}

/**
 * Load one conversation's messages in order — but only if the session belongs to
 * `userId`. Returns null when the session is missing or not theirs (so the route
 * can 404), an empty array for a session with no messages yet.
 */
export async function loadConversation(
  userId: string,
  sessionId: string,
): Promise<StoredChatMessage[] | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = getSupabaseServiceClient();

  const { data: session } = await supabase
    .from("chat_sessions")
    .select("id")
    .eq("id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!session) return null;

  const { data, error } = await supabase
    .from("chat_messages")
    .select("id, role, content, meta")
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .order("seq", { ascending: true });
  if (error || !data) return [];

  return data.map((r) => ({
    id: r.id as string,
    role: r.role as "user" | "assistant",
    content: (r.content as string) ?? "",
    meta: (r.meta as StoredChatMessage["meta"]) ?? {},
  }));
}

/**
 * Permanently delete one conversation — but only if it belongs to `userId`.
 * `chat_messages.session_id` is `on delete cascade`, so removing the session row
 * takes its messages with it; no second statement, nothing orphaned.
 *
 * Returns false when the session is missing or not theirs (so the route can 404
 * instead of reporting a delete that never happened). The `select()` is what
 * makes that distinction possible — a filtered delete that matches nothing is
 * not an error, it just affects zero rows.
 */
export async function deleteConversation(
  userId: string,
  sessionId: string,
): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const supabase = getSupabaseServiceClient();

  const { data, error } = await supabase
    .from("chat_sessions")
    .delete()
    .eq("id", sessionId)
    .eq("user_id", userId)
    .select("id");
  if (error) throw error;

  return (data?.length ?? 0) > 0;
}

/** List a user's recent conversations (for the future "previous chats" sidebar). */
export async function listConversations(
  userId: string,
  limit = 30,
): Promise<ChatSessionSummary[]> {
  if (!isSupabaseConfigured) return [];
  const supabase = getSupabaseServiceClient();
  const { data } = await supabase
    .from("chat_sessions")
    .select("id, title, last_message_at")
    .eq("user_id", userId)
    .eq("archived", false)
    .order("last_message_at", { ascending: false })
    .limit(limit);
  return (data as ChatSessionSummary[] | null) ?? [];
}
