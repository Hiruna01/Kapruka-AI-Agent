"use client";

import { useState } from "react";
import DeliveryDatePicker from "@/components/DeliveryDatePicker";
import type { DeliveryResolved } from "@/lib/delivery";

/**
 * Manual-test harness for DeliveryDatePicker (not part of the product UI).
 * Visit /delivery-test, type a canonical city ("Colombo 03", "Galle", …) and
 * optionally a product id (a CAKE…/FLOWER… id triggers the perishable warning),
 * then pick dates. The resolved payload is shown live. Safe to delete later.
 */
export default function DeliveryTestPage() {
  const [city, setCity] = useState("Colombo 03");
  const [productId, setProductId] = useState("");
  const [resolved, setResolved] = useState<DeliveryResolved | null>(null);

  return (
    <div className="min-h-[100dvh] bg-kapruka-bg p-6">
      <div className="mx-auto max-w-md space-y-5">
        <h1 className="font-display text-heading text-ink">
          Delivery date picker — test
        </h1>

        <div className="space-y-3 rounded-2xl border border-kapruka-line bg-kapruka-card p-4">
          <label className="block">
            <span className="text-caption font-semibold text-muted-text">
              City (canonical)
            </span>
            <input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g. Colombo 03"
              className="mt-1 w-full rounded-xl border border-kapruka-line bg-kapruka-card px-3 py-2 text-body text-ink outline-none focus:border-kapruka-purple/40"
            />
          </label>
          <label className="block">
            <span className="text-caption font-semibold text-muted-text">
              Product id (optional — CAKE…/FLOWER… shows a perishable warning)
            </span>
            <input
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              placeholder="e.g. CAKE00KA001913"
              className="mt-1 w-full rounded-xl border border-kapruka-line bg-kapruka-card px-3 py-2 text-body text-ink outline-none focus:border-kapruka-purple/40"
            />
          </label>
        </div>

        <DeliveryDatePicker
          city={city.trim() || undefined}
          productId={productId.trim() || undefined}
          onDeliveryResolved={setResolved}
        />

        <div className="rounded-2xl border border-kapruka-line bg-kapruka-card-muted p-4">
          <p className="text-caption font-semibold text-muted-text">
            onDeliveryResolved →
          </p>
          <pre className="mt-1.5 whitespace-pre-wrap break-words font-mono text-[0.72rem] text-muted-text">
            {resolved ? JSON.stringify(resolved, null, 2) : "null"}
          </pre>
        </div>
      </div>
    </div>
  );
}
