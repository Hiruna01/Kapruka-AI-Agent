/**
 * Shared navigation model + icon primitives for the left navigation, used by
 * BOTH the full `Sidebar` and the collapsed `CollapsedRail` so the two states
 * stay byte-identical (same items, order, icons, and active state). The rail is
 * just the sidebar with labels and extra content hidden.
 */

export type NavItem = {
  label: string;
  icon: JSX.Element;
  /** "home" returns to the welcome screen; "prompt" sends a real message. */
  action: { kind: "home" } | { kind: "prompt"; text: string };
  active?: boolean;
};

export const NAV: NavItem[] = [
  {
    label: "Discover",
    active: true,
    action: { kind: "home" },
    icon: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="M21 21l-4-4" />
      </>
    ),
  },
  {
    label: "Gift ideas",
    action: { kind: "prompt", text: "Help me find a gift for someone special" },
    icon: (
      <>
        <rect x="3.5" y="9" width="17" height="12" rx="1" />
        <path d="M3.5 13h17M12 9v12M12 9S10 4.5 7.8 5.5 9.5 9 12 9zM12 9s2-4.5 4.2-3.5S14.5 9 12 9z" />
      </>
    ),
  },
  {
    label: "Track an order",
    action: { kind: "prompt", text: "I'd like to track my order" },
    icon: (
      <>
        <path d="M3 7h11v9H3zM14 11h4l3 3v2h-7z" />
        <circle cx="7" cy="18.5" r="1.5" />
        <circle cx="17.5" cy="18.5" r="1.5" />
      </>
    ),
  },
];

/** Shared 24×24 stroked icon wrapper. */
export function Glyph({ children }: { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[1.05rem] w-[1.05rem] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** Sidebar-toggle glyph — a panel with a divider (ChatGPT-style). Used as the
 *  collapse control in the sidebar and the expand control in the rail. */
export function PanelIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[1.1rem] w-[1.1rem]"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <line x1="9" y1="4" x2="9" y2="20" />
    </svg>
  );
}

/** The "Admin portal" shield glyph — shown only to admin accounts, shared so
 *  the full sidebar and the collapsed rail stay identical. */
export function AdminIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[1.05rem] w-[1.05rem] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3l7 3v5c0 4.6-2.9 8.1-7 10-4.1-1.9-7-5.4-7-10V6z" />
      <path d="M9.2 12.2l2 2 3.6-3.9" />
    </svg>
  );
}

/** The "About this concierge" info glyph — shared so both states match. */
export function InfoIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[1.05rem] w-[1.05rem] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}
