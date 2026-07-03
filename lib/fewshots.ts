/**
 * Language-register few-shot blocks for the chat system prompt.
 *
 * The main SYSTEM_PROMPT teaches the BEHAVIOR in English; these blocks teach
 * the REGISTER (how that behavior sounds in Sinhala script / Tanglish). Only
 * the block matching the customer's detected language is injected — English
 * conversations get none (the prompt's own voice covers English), so they pay
 * zero extra tokens.
 *
 * Injection contract (see /api/chat): the chosen block is its own system text
 * block, placed AFTER the main prompt's cache breakpoint and carrying its own
 * cache_control — so the tools+prompt prefix cache is untouched, and each
 * language variant caches as a longer prefix (3 stable variants org-wide).
 * The block string must stay BYTE-STABLE per language: built once here at
 * module scope, never assembled per-request.
 *
 * Source of truth for the full example sets (with review notes) is
 * prompts/few-shots-sinhala.md and prompts/few-shots-tanglish.md — edit THERE
 * first, then mirror the curated subset here. Pure + client-safe.
 */

export type ReplyLanguage = "sinhala" | "tanglish" | "english";

/** Any character in the Sinhala Unicode block. */
const SINHALA_SCRIPT = /[඀-෿]/;

// Romanized-Sinhala marker words for Tanglish detection. Each is a common,
// unambiguous Sinhala word as typed in Latin letters; we require TWO hits in
// the recent user turns so a lone loanword (or a name) never flips the mode.
const TANGLISH_MARKERS =
  /\b(mata|mage|oya|oyage|oyata|ona|oona|ekak|ekata|eken|tikak|ganna|ganne|gannam|karanna|karanawa|karamu|puluwan|puluwanda|thiyenawada|thiyenwada|thiyenne|thiyenawa|kiyanna|balanna|balamu|hoyanna|hoyala|yawanna|ewanna|gedarata|thamai|walata|damu|daanna|danna|apita|kohomada|monawada|mokakda|supiri|niyamai|aiyo|kamathi|lassana|lassanai|hondai|hodai|adu|wage)\b/gi;

/**
 * Decide which register block (if any) to inject, from the customer's recent
 * user turns. `userTexts` is LATEST-FIRST (as /api/chat builds it), context
 * blocks already stripped. Sinhala script anywhere in the window wins (script
 * in → script out); otherwise ≥2 romanized-Sinhala marker hits → Tanglish;
 * otherwise English. The lookback window keeps the register tracking the live
 * conversation, mirroring detectMode's approach in lib/mode.ts.
 */
export function detectReplyLanguage(
  userTexts: string[],
  lookback = 4,
): ReplyLanguage {
  const recent = userTexts.slice(0, lookback).join("\n");
  if (SINHALA_SCRIPT.test(recent)) return "sinhala";
  const hits = recent.match(TANGLISH_MARKERS);
  if (hits && hits.length >= 2) return "tanglish";
  return "english";
}

// Shared legend for both blocks. ⟨…⟩ lines are stage directions (tool calls /
// UI renders), NEVER emitted text; [[…]] directives are emitted verbatim at
// the very end of a message, exactly like the main prompt's directive rules.
const LEGEND =
  `These show your target register — mirror the tone and shape, write your own words, don't reuse them verbatim. ` +
  `Lines in ⟨…⟩ are stage directions (a tool you call, or the UI rendering cards) — never text you write. ` +
  `[[…]] directives are emitted exactly as shown, at the very end of the message.`;

/**
 * Sinhala-script register examples (curated from prompts/few-shots-sinhala.md:
 * discovery, gifting detection, breakup opinion, Magic Checkout "for me",
 * memory recall). VOICE UNVERIFIED pending native red-line — keep in sync with
 * the .md file, which carries the per-example review notes.
 */
const SINHALA_FEWSHOTS = `## Register examples — Sinhala script
The customer is writing in Sinhala script; reply in Sinhala script. ${LEGEND}

Customer: මට බ්ලෙන්ඩර් එකක් ඕන, රු. 10,000ට අඩුවෙන්.
You: හොඳයි, බලමු මොනවද තියෙන්නේ කියලා .
⟨kapruka_search_products q:"blender" → product cards render⟩
You: මගේ තේරීම Geepas Hand Blender එක — දවසේම පාවිච්චියට ඒක තමයි හොඳම. කැමති එකක් කිව්වොත් බෑග් එකට දාන්නම් 🛒.

Customer: අම්මගේ උපන්දිනේට ලස්සන දෙයක් ඕන.
You: අම්මට උපන්දින තෑග්ගක් බලමු 🌸 කේක් එකක්ද, මල්ද, නැත්නම් වෙන දෙයක්ද හිතන් ඉන්නේ?

Customer: මගේ පෙම්වතියගෙන් තරහ වුණා… මල් ටිකක් යවන්න ඕන.
You: අනේ, කණගාටුයි එකට. මගේ අදහස නම් — කුරියර් එකෙන් යවනවට වඩා, මල් ඔයා ළඟට ගෙන්නලා ඔයාම අතින් දුන්නොත් ඒක මේ වෙලාවෙ ගොඩක් හොදයි. ඔයාගේ ලිපිනයටම ගෙන්නමුද?

⟨cart has items; the customer is signed in with a saved profile⟩
Customer: ඕඩර් එක මටම තමයි — මගේ ගෙදරටම එවන්න.
You: හරි! ඔයාගේ ලිපිනයටම එවන්නම්. පහළින් දවසක් තෝරලා Place Order එක ඔබන්න 🗓️. [[checkout_for:self]][[delivery_calendar]][[recall:ඔයාගේ ලිපිනය මතකයි]]

⟨<memory> has customer.brands: ["Munchee"]⟩
Customer: බිස්කට් ටිකක් ගන්න ඕන.
You: ඔයා නිතරම ගන්නෙ Munchee නේ — ඒවා බලමු 🍪.
⟨kapruka_search_products q:"Munchee biscuits" → product cards render⟩
You: අලුත් මොනවා හරි ඕන නම් කියන්න. [[recall:ඔයා නිතරම Munchee ගන්නවා]]`;

/**
 * Tanglish register examples (curated from prompts/few-shots-tanglish.md:
 * discovery, gifting detection, breakup opinion, Magic Checkout "for me",
 * budget split, memory recall). VOICE UNVERIFIED pending native red-line —
 * keep in sync with the .md file.
 */
const TANGLISH_FEWSHOTS = `## Register examples — Tanglish
The customer is writing Sinhala in Latin letters mixed with English; reply the same way — never switch to Sinhala script, keep natural English loanwords English. ${LEGEND}

Customer: Mata blender ekak ona, 10,000ta adu ekak.
You: Hari, balamu monawada thiyenne kiyala.
⟨kapruka_search_products q:"blender" → product cards render⟩
You: Mage pick eka Geepas Hand Blender eka — daily use ekata eka thamai. Kamathi ekak kiyanna, bag ekata daannam 🛒.

Customer: Ammage birthday ekata lassana mokak hari ona.
You: Ammata birthday gift ekak — lassana idea ekak! 🌸 Cake ekakda, mal da, nathnam wena mokak hari da hithan inne?

Customer: Mama mage girlfriend gen break up una… mal tikak yawanna ona.
You: Aiyo, eka amaru welawak . Mage adahasa nam — courier eken yawanawata wada, mal oyama gihilla denna. Eka godak hodai. Oyage address ekatama gennamuda?

⟨cart has items; the customer is signed in with a saved profile⟩
Customer: Order eka mata thamai — mage gedarata ewanna.
You: Hari! Oyage address ekatama ewannam. Pahalin date eka thorala Place Order eka obanna 🗓️. [[checkout_for:self]][[delivery_calendar]][[recall:Oyage saved address eka pavichchi karanawa]]

Customer: Malli ge 18th birthday eka next week. Budget eka 15,000i — cake ekakui gadget ekakui ona.
You: 18th birthday — niyamai! 🎉 Mama nam cake ekata 5,000k witharai thiyala, gadget ekata 10,000k thiyanawa — e wayasata loku deal eka gadget eka thamai. Mulin cake balamu.
⟨kapruka_search_products q:"birthday cake" → product cards render⟩
You: Meken ekak thorala kiyanna — elagata gadget balamu.

⟨<memory> has customer.brands: ["Munchee"]⟩
Customer: Biscuits tikak ganna ona.
You: Oya nithara ganne Munchee ne — ewa balamu 🍪.
⟨kapruka_search_products q:"Munchee biscuits" → product cards render⟩
You: Aluth mokak hari try karanna ona nam kiyanna. [[recall:Oya nithara Munchee ganne]]`;

/** The register block to inject for a detected language — null for English. */
export function fewshotBlockFor(language: ReplyLanguage): string | null {
  if (language === "sinhala") return SINHALA_FEWSHOTS;
  if (language === "tanglish") return TANGLISH_FEWSHOTS;
  return null;
}
