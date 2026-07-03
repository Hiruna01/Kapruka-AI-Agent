"use client";

import type { ChatPayLinkData } from "@/lib/types";
import { PayDocket, formatDate } from "@/components/PayLinkCallout";

interface ChatPayLinkCardProps {
  data: ChatPayLinkData;
  /** Reopen the editable checkout panel. Hidden (disabled) when not provided. */
  onEditOrder?: () => void;
}

/**
 * The in-chat pay-link card shown after an agent-led checkout — a thin adapter
 * over the shared `PayDocket` (see PayLinkCallout.tsx), so the chat card and
 * the checkout panel's success view are literally the same docket and can
 * never drift apart. Width (24rem) matches the other in-chat cards.
 */
export default function ChatPayLinkCard({ data, onEditOrder }: ChatPayLinkCardProps) {
  const currency = data.currency;
  const deliveryMeta = [
    data.recipientName && `For ${data.recipientName}`,
    data.deliveryCity,
    formatDate(data.deliveryDate),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <PayDocket
      view={{
        url: data.url,
        orderRef: data.orderRef || null,
        items: data.items.map((it, i) => ({
          key: `${i}-${it.name}`,
          name: it.name,
          qty: it.qty,
          lineTotal: { amount: it.lineTotal, currency },
        })),
        deliveryMeta: deliveryMeta || null,
        totals: {
          items: { amount: data.itemsTotal, currency },
          delivery: { amount: data.deliveryFee, currency },
          addons:
            data.addonsTotal > 0 ? { amount: data.addonsTotal, currency } : null,
          grand: { amount: data.grandTotal, currency },
        },
        onEditOrder,
      }}
    />
  );
}
