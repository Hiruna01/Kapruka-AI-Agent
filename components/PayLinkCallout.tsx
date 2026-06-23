"use client";

/**
 * Shows a create_order checkout URL as PLAIN, non-clickable text under a loud
 * "TEST MODE — do not pay" label. create_order makes a real guest order, so the
 * link is never an anchor and there is no payment step anywhere. Shared by the
 * chat transcript and the checkout panel.
 */
export default function PayLinkCallout({ url }: { url: string }) {
  return (
    <div className="w-full rounded-2xl border border-kapruka-gold/40 bg-kapruka-gold-soft px-4 py-3">
      <p className="flex items-center gap-1.5 text-overline uppercase text-kapruka-gold-hover">
        <span aria-hidden>⚠</span> Test mode — pay link generated, do not pay
      </p>
      <p className="mt-1.5 select-all break-all font-mono text-caption text-kapruka-purple-deep">
        {url}
      </p>
    </div>
  );
}
