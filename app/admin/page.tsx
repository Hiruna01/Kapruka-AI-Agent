"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import BrandMark from "@/components/BrandMark";
import Button from "@/components/ui/Button";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings";

/**
 * Admin portal — a small management page for admin accounts only:
 *   • Daily message limits (anonymous vs signed-in shoppers)
 *   • App management (kill switch + the paused notice shown to shoppers)
 *
 * The `useAuth().isAdmin` check here only gates the UI; every read/write goes
 * through /api/admin/settings, which re-verifies the admin role SERVER-SIDE
 * from the bearer token. Requires migration 0005 (app_settings/message_usage).
 */

type SaveState = "idle" | "saving" | "saved" | "error";

export default function AdminPage() {
  const { enabled, loading, user, isAdmin, session, displayName } = useAuth();

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [fetching, setFetching] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  const authed = enabled && !loading && Boolean(user) && isAdmin;

  // Load the current settings once the admin session is confirmed.
  useEffect(() => {
    if (!authed || !session?.access_token) return;
    let active = true;
    setFetching(true);
    fetch("/api/admin/settings", {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Server responded with ${r.status}`);
        return (await r.json()) as AppSettings;
      })
      .then((data) => {
        if (!active) return;
        setSettings(data);
        setLoadError(null);
      })
      .catch(() => {
        if (active) setLoadError("Couldn't load the current settings.");
      })
      .finally(() => {
        if (active) setFetching(false);
      });
    return () => {
      active = false;
    };
  }, [authed, session]);

  const save = useCallback(async () => {
    if (!session?.access_token) return;
    setSaveState("saving");
    setSaveError(null);
    try {
      const r = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(settings),
      });
      const data = (await r.json()) as AppSettings & { error?: string };
      if (!r.ok) throw new Error(data.error || "Save failed");
      setSettings(data);
      setSaveState("saved");
      window.setTimeout(() => setSaveState("idle"), 2500);
    } catch (err) {
      setSaveState("error");
      setSaveError(err instanceof Error ? err.message : "Couldn't save settings.");
    }
  }, [session, settings]);

  const setLimit = (key: "anonDailyLimit" | "userDailyLimit", raw: string) => {
    const n = Math.max(0, Math.min(1000, Math.round(Number(raw))));
    setSettings((s) => ({ ...s, [key]: Number.isFinite(n) ? n : 0 }));
  };

  // ── Gate states ───────────────────────────────────────────────────────────
  if (loading) {
    return (
      <Shell>
        <div className="flex items-center gap-2.5 rounded-full border border-kapruka-line bg-kapruka-card px-4 py-2 shadow-soft">
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-kapruka-line border-t-kapruka-purple" />
          <span className="text-caption text-muted-text">Checking your access…</span>
        </div>
      </Shell>
    );
  }

  if (!authed) {
    return (
      <Shell>
        <div className="w-full max-w-md rounded-2xl border border-kapruka-line bg-kapruka-card p-6 text-center shadow-card">
          <BrandMark className="mx-auto h-12 w-12 rounded-full shadow-soft" />
          <h1 className="mt-4 font-display text-heading text-ink">Admin access only</h1>
          <p className="mt-2 text-caption leading-relaxed text-muted-text">
            This page is reserved for Kapruka Genie administrators. Sign in with an
            admin account from the sidebar to manage the app.
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex items-center justify-center rounded-xl bg-kapruka-purple px-4 py-2.5 text-caption font-semibold text-on-purple shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-purple-hover"
          >
            Back to the concierge
          </Link>
        </div>
      </Shell>
    );
  }

  // ── The portal ────────────────────────────────────────────────────────────
  return (
    <div className="min-h-[100dvh] bg-kapruka-bg">
      <div className="mx-auto flex w-full max-w-2xl flex-col px-4 pb-16 pt-8 sm:px-6">
        {/* Header */}
        <div className="flex items-center gap-3.5">
          <BrandMark className="h-11 w-11 shrink-0 rounded-xl shadow-soft" />
          <div className="min-w-0 flex-1 leading-tight">
            <h1 className="font-display text-title text-ink">Admin portal</h1>
            <p className="mt-0.5 text-caption text-muted-text">
              Signed in as {displayName} · changes apply within ~30 seconds
            </p>
          </div>
          <Link
            href="/"
            className="shrink-0 rounded-xl border border-kapruka-line bg-kapruka-card px-3.5 py-2 text-caption font-semibold text-kapruka-purple shadow-soft transition-all hover:-translate-y-0.5 hover:border-kapruka-purple/30"
          >
            Back to app
          </Link>
        </div>

        {loadError && (
          <p className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-caption text-rose-700">
            {loadError} Is migration <code className="font-mono">0005</code> applied?
          </p>
        )}

        {/* Daily message limits */}
        <section className="mt-7 rounded-2xl border border-kapruka-line bg-kapruka-card p-5 shadow-card sm:p-6">
          <h2 className="text-subheading font-semibold text-ink">Daily message limits</h2>
          <p className="mt-1 text-caption leading-relaxed text-muted-text">
            How many chat messages a shopper can send per day (Asia/Colombo).
            Admin accounts are always exempt.
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <LimitField
              label="Guest shoppers"
              hint="Not signed in"
              value={settings.anonDailyLimit}
              disabled={fetching}
              onChange={(v) => setLimit("anonDailyLimit", v)}
            />
            <LimitField
              label="Signed-in shoppers"
              hint="With an account"
              value={settings.userDailyLimit}
              disabled={fetching}
              onChange={(v) => setLimit("userDailyLimit", v)}
            />
          </div>
        </section>

        {/* App management */}
        <section className="mt-5 rounded-2xl border border-kapruka-line bg-kapruka-card p-5 shadow-card sm:p-6">
          <h2 className="text-subheading font-semibold text-ink">App management</h2>
          <div className="mt-4 flex items-center justify-between gap-4 rounded-xl bg-kapruka-purple-soft/60 px-4 py-3">
            <div className="min-w-0 leading-tight">
              <p className="text-caption font-semibold text-ink">
                {settings.appEnabled ? "The concierge is live" : "The concierge is paused"}
              </p>
              <p className="mt-0.5 text-micro text-muted-text">
                {settings.appEnabled
                  ? "Shoppers can chat normally."
                  : "Shoppers see the notice below; only admins can chat."}
              </p>
            </div>
            {/* On/off switch — solid purple when live, muted grey when paused.
                Colours + knob position are driven by inline CSS-variable styles
                (not conditional Tailwind classes) so the two states always
                render deterministically and can never be purged. */}
            <div className="flex shrink-0 items-center gap-2.5">
              <span
                className={`text-caption font-semibold tabular-nums ${
                  settings.appEnabled ? "text-kapruka-purple" : "text-muted-text"
                }`}
              >
                {settings.appEnabled ? "On" : "Off"}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.appEnabled}
                aria-label={settings.appEnabled ? "Turn the app off" : "Turn the app on"}
                disabled={fetching}
                onClick={() => setSettings((s) => ({ ...s, appEnabled: !s.appEnabled }))}
                className="relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-40"
                style={{
                  backgroundColor: settings.appEnabled
                    ? "rgb(var(--kap-purple))"
                    : "rgb(var(--kap-faint))",
                }}
              >
                <span
                  className="absolute top-1 left-1 h-5 w-5 rounded-full bg-white shadow-soft transition-transform"
                  style={{
                    transform: settings.appEnabled ? "translateX(20px)" : "translateX(0)",
                  }}
                />
              </button>
            </div>
          </div>

          <label className="mt-4 block">
            <span className="text-overline uppercase text-ink-faint">
              Paused notice shown to shoppers
            </span>
            <textarea
              rows={2}
              maxLength={300}
              value={settings.offlineMessage}
              disabled={fetching}
              onChange={(e) =>
                setSettings((s) => ({ ...s, offlineMessage: e.target.value }))
              }
              className="scroll-soft mt-1.5 w-full resize-none rounded-xl border border-kapruka-line bg-kapruka-bg px-3.5 py-2.5 text-caption leading-relaxed text-ink outline-none transition-colors focus:border-kapruka-purple/40 disabled:opacity-50"
            />
          </label>
        </section>

        {/* Save */}
        <div className="mt-6 flex items-center gap-3">
          <Button onClick={() => void save()} disabled={fetching || saveState === "saving"}>
            {saveState === "saving" ? "Saving…" : "Save changes"}
          </Button>
          {saveState === "saved" && (
            <span className="text-caption font-medium text-emerald-600">Saved ✓</span>
          )}
          {saveState === "error" && saveError && (
            <span className="text-caption text-rose-600">{saveError}</span>
          )}
        </div>
      </div>
    </div>
  );
}

/** Centered single-card layout for the loading / not-authorized states. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-kapruka-bg px-4">
      {children}
    </div>
  );
}

function LimitField({
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  disabled: boolean;
  onChange: (raw: string) => void;
}) {
  return (
    <label className="block rounded-xl border border-kapruka-line bg-kapruka-bg px-4 py-3">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-caption font-semibold text-ink">{label}</span>
        <span className="text-micro text-ink-faint">{hint}</span>
      </span>
      <input
        type="number"
        min={0}
        max={1000}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 w-full rounded-lg border border-kapruka-line bg-kapruka-card px-3 py-2 text-body font-semibold tabular-nums text-ink outline-none transition-colors focus:border-kapruka-purple/40 disabled:opacity-50"
      />
      <span className="mt-1 block text-micro text-muted-text">messages per day</span>
    </label>
  );
}
