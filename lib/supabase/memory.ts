/**
 * Shared types + small constants for the concierge's persistent memory.
 * Three tables back cross-session recall (see `supabase/migrations`):
 *  • customer_profile — the shopper's own preferences (one row per user)
 *  • recipients       — people they gift to (Amma, etc.), with allergies/notes
 *  • order_history    — past orders, for "order that again" recall
 *
 * Only ids/names/prices/preferences live here — never payment details.
 */

/** Demo account judges log into with one click (see the AuthDialog button). */
export const DEMO_EMAIL = "demo@kapruka.test";
export const DEMO_PASSWORD = "kapruka-demo-2026";

/** The shopper's own saved preferences — `customer_profile.profile`. */
export interface CustomerProfileData {
  preferences?: string[];
  sizes?: Record<string, string>;
  brands?: string[];
  dietary?: string[];
  default_city?: string;
  default_address?: string;
  /** The shopper's own phone, saved at checkout for Magic Checkout prefill. */
  default_phone?: string;
}

export interface CustomerProfileRow {
  user_id: string;
  // Identity/PII fields promoted to columns (migration 0003). The shopper's own
  // name + default delivery details — validated, queried, written at checkout.
  full_name: string | null;
  default_phone: string | null;
  default_address: string | null;
  default_city: string | null;
  // The flexible bag: preferences, sizes, brands, dietary (the promoted keys are
  // NO LONGER stored here — they live in the columns above).
  profile: CustomerProfileData;
  updated_at: string;
}

/** A person the shopper gifts to — `recipients.profile`. */
export interface RecipientProfileData {
  preferences?: string[];
  dietary?: string[];
  allergies?: string[];
  notes?: string;
}

export interface RecipientRow {
  id: string;
  user_id: string;
  name: string;
  relationship: string | null;
  city: string | null;
  /** Saved delivery details for Magic Checkout prefill (written only at checkout). */
  phone: string | null;
  address: string | null;
  profile: RecipientProfileData;
  updated_at: string;
}

/** A single line of a past order — `order_history.items[]`. */
export interface OrderHistoryItem {
  id: string;
  name: string;
  qty: number;
  price: number;
}

export interface OrderHistoryRow {
  id: string;
  user_id: string;
  order_ref: string | null;
  items: OrderHistoryItem[];
  recipient_name: string | null;
  city: string | null;
  ordered_at: string;
}
