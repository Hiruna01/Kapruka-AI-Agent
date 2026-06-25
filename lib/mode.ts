import type { ChatMessage } from "@/lib/types";

/**
 * The concierge runs in one of two adaptive modes. "gifting" is detected when
 * the recent conversation mentions a recipient or an occasion; otherwise the
 * customer is shopping for themselves. Pure + client-safe so the header can
 * reflect it live and it stays unit-testable.
 */
export type ConciergeMode = "self" | "gifting";

// Recipient relationships + occasions, including common Sinhala/Tanglish terms.
const GIFT_PATTERNS: RegExp[] = [
  /\bgifts?\b|\bpresents?\b|\bhampers?\b/i,
  /\bfor (my|her|his|their|a|someone|the)\b/i,
  /\bsomeone special\b/i,
  /\bsurprise\b/i,
  /\b(mother|mom|mum|amma|ammi|father|dad|thatha|wife|husband|son|daughter|sister|brother|aiya|nangi|akka|malli|friend|girlfriend|boyfriend|partner|colleague|boss|teacher|grandmother|grandfather|aachchi|seeya|loku amma|kella|kolla)\b/i,
  /\b(birthday|anniversary|wedding|valentine'?s?|christmas|new ?year|graduation|farewell|baby ?shower|housewarming|mother'?s day|father'?s day|get ?well|congratulations|avurudu|vesak|poson|deepavali|diwali|eid|ramadan|thai pongal)\b/i,
  // Sinhala script hints (gift / birthday / wishes).
  /තෑගි|තෑග්ග|උපන්\s*දින|සුබ\s*පැතුම්/,
];

/** True when a single message's text reads as a gifting intent. */
function isGiftingText(text: string): boolean {
  return GIFT_PATTERNS.some((re) => re.test(text));
}

/**
 * Decide the current mode from the conversation. We look at the most recent few
 * user turns (not the whole history) so the mode tracks the live intent: once a
 * recipient/occasion is mentioned we switch to gifting, and it relaxes back to
 * self-shopping as those turns scroll out of the window.
 */
export function detectMode(
  messages: ChatMessage[],
  lookback = 4,
): ConciergeMode {
  const recentUserTurns = messages
    .filter((m) => m.role === "user")
    .slice(-lookback);
  return recentUserTurns.some((m) => isGiftingText(m.content))
    ? "gifting"
    : "self";
}
