import type { ChatMessage, ChatPayLinkData, ToolResult } from "@/lib/types";

/**
 * Chat persistence — the wire/DB shape of a stored message and pure transforms
 * between it and the in-memory ChatMessage. Kept client-safe (no server imports)
 * so both ChatContainer and the API route can share it.
 *
 * Only DISPLAY-stable fields are persisted. Live, in-flight state is dropped:
 *  • `streaming`, `activities` — transient turn state.
 *  • `showRecipientChooser`, `showDeliveryCalendar` — interactive checkout
 *    affordances that depend on live ChatContainer state (draft/cart). Restoring
 *    them would render dead widgets, so they're intentionally not stored.
 * Informational blocks ARE persisted so they re-render after a refresh:
 *  • `toolResults` (product carousels / tracking / detail cards), `recalls`
 *    (memory chips), `introLength` (intro↔recommendation split), `payLinkOrder`
 *    (the in-chat pay-link receipt card).
 */

/** A row from chat_sessions for the sidebar's "recent chats" list. */
export interface ChatSessionSummary {
  id: string;
  title: string | null;
  last_message_at: string;
}

/** What crosses the wire to/from /api/chats and lands in chat_messages. */
export interface StoredChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  meta: StoredMessageMeta;
}

interface StoredMessageMeta {
  toolResults?: ToolResult[];
  recalls?: string[];
  introLength?: number;
  payLinkOrder?: ChatPayLinkData;
  /** A context-only user turn (e.g. the "someone new" nudge) — never rendered. */
  hidden?: boolean;
  /** Mismatched search results the agent suppressed — keep them hidden on restore
   *  (toolResults are stored, so without this the junk cards would reappear). */
  hideProducts?: boolean;
  /** Agent-curated carousel whitelist — keep only these ids visible on restore
   *  (toolResults hold the full list, so without this the junk cards reappear). */
  shownProductIds?: string[];
}

/** Project a live ChatMessage down to its persistable form. */
export function serializeMessage(m: ChatMessage): StoredChatMessage {
  const meta: StoredMessageMeta = {};
  if (m.toolResults?.length) meta.toolResults = m.toolResults;
  if (m.recalls?.length) meta.recalls = m.recalls;
  if (typeof m.introLength === "number") meta.introLength = m.introLength;
  if (m.payLinkOrder) meta.payLinkOrder = m.payLinkOrder;
  if (m.hidden) meta.hidden = true;
  if (m.hideProducts) meta.hideProducts = true;
  if (m.shownProductIds?.length) meta.shownProductIds = m.shownProductIds;
  return { id: m.id, role: m.role, content: m.content, meta };
}

/** Rebuild a settled (non-streaming) ChatMessage from a stored row. */
export function deserializeMessage(s: StoredChatMessage): ChatMessage {
  const meta = s.meta ?? {};
  return {
    id: s.id,
    role: s.role,
    content: s.content,
    streaming: false,
    ...(meta.toolResults?.length ? { toolResults: meta.toolResults } : {}),
    ...(meta.recalls?.length ? { recalls: meta.recalls } : {}),
    ...(typeof meta.introLength === "number" ? { introLength: meta.introLength } : {}),
    ...(meta.payLinkOrder ? { payLinkOrder: meta.payLinkOrder } : {}),
    ...(meta.hidden ? { hidden: true } : {}),
    ...(meta.hideProducts ? { hideProducts: true } : {}),
    ...(meta.shownProductIds?.length ? { shownProductIds: meta.shownProductIds } : {}),
  };
}

/**
 * A conversation is persistable once it has at least one settled assistant turn.
 * Filters out the still-streaming placeholder so we never store a partial reply.
 */
export function persistableMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.filter((m) => !m.streaming);
}

/** Derive a short, human chat title from the first real user message. */
export function chatTitleFrom(messages: ChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user" && !m.hidden);
  const text = (firstUser?.content ?? "").trim().replace(/\s+/g, " ");
  if (!text) return "New conversation";
  const words = text.split(" ").slice(0, 7).join(" ");
  return words.length < text.length ? `${words}…` : words;
}

/** localStorage key for a user's active conversation id (per user — never shared). */
export function activeChatKey(userId: string): string {
  return `kapruka-active-chat:${userId}`;
}
