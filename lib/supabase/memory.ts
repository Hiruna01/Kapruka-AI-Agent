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
}

export interface CustomerProfileRow {
  user_id: string;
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
