/**
 * The Kapruka MCP `description` field is noisy: it often leads with product
 * codes (e.g. "CAKE00KA001783 - ...") and repeats weight strings ("500g 500g",
 * "1kg / 1kg"). This module makes it readable WITHOUT inventing any prose — it
 * only ever removes or collapses; it never adds words. Callers that can't show
 * a confidently cleaned string should truncate + offer a "more" toggle rather
 * than fabricate (see ProductDetailCard).
 */

/** A leading SKU/product code: a 5+ char run of caps/digits containing a digit. */
const LEADING_CODE = /^\s*(?=[A-Z0-9]*\d)[A-Z0-9]{5,}\b[\s:.–—-]*/;

/** A weight/volume token like "500g", "1.5 kg", "250ml", "2 L". */
const WEIGHT = String.raw`\d+(?:\.\d+)?\s?(?:g|kg|ml|l)\b`;

/** The same weight token repeated back-to-back (any light separator between). */
const DUP_WEIGHT = new RegExp(
  String.raw`(\b${WEIGHT})(?:\s*[,/&·-]?\s*\1)+`,
  "gi",
);

/**
 * Clean a raw MCP description for display. Strips leading product codes,
 * collapses immediately-repeated weight strings, and normalises whitespace.
 * Returns a trimmed string (possibly empty if the input was only noise — the
 * caller should then render nothing rather than invent text).
 */
export function cleanDescription(raw: string | null | undefined): string {
  if (!raw) return "";

  let text = raw.replace(/\s+/g, " ").trim();

  // Peel any stacked leading codes (e.g. "ABC123 - XYZ987 : real text").
  let prev: string;
  do {
    prev = text;
    text = text.replace(LEADING_CODE, "");
  } while (text !== prev && text.length > 0);

  // Collapse runs of the same weight token down to one.
  text = text.replace(DUP_WEIGHT, "$1");

  return text.replace(/\s+/g, " ").trim();
}

/** Length past which the UI offers a "more" toggle instead of showing it all. */
export const DESCRIPTION_CLAMP = 180;
