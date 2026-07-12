"use client";

import { motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";

interface MessageInputProps {
  onSend: (message: string) => void;
  isLoading: boolean;
  /** On the welcome screen, show a row of quick-prompt chips above the composer. */
  showSuggestions?: boolean;
  /** Hard-disable the composer (app paused by an admin). */
  disabled?: boolean;
}

/** Capability-teaching placeholders that cycle while the composer is idle —
 *  showcases gifting, delivery, and Sinhala/Tanglish range. First entry matches
 *  the static default so SSR and first paint stay identical. */
const PLACEHOLDERS = [
  "Ask for anything on Kapruka…",
  "Birthday cake for my sister in Kandy…",
  "Fresh flowers, delivered tomorrow…",
  "5000ට අඩුවෙන් තෑග්ගක්…",
  "Something thoughtful for Amma…",
];

/** Quick example prompts shown only on the welcome screen — a fast on-ramp that
 *  sits just above the composer (distinct from the merchandised hero tiles). */
const QUICK_CHIPS = [
  "Anniversary flowers",
  "Cake for a 5-year-old",
  "Same-day delivery to Kandy",
  "Gift under Rs 3,000",
];

/**
 * Composer pinned to the bottom. Auto-growing textarea + a gold send button
 * that glows on hover. Enter sends, Shift+Enter inserts a newline.
 */
export default function MessageInput({
  onSend,
  isLoading,
  showSuggestions = false,
  disabled = false,
}: MessageInputProps) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const [phIndex, setPhIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Cycle the placeholder only while idle — paused on focus or any typed text.
  useEffect(() => {
    if (focused || value) return;
    const id = setInterval(
      () => setPhIndex((i) => (i + 1) % PLACEHOLDERS.length),
      3500,
    );
    return () => clearInterval(id);
  }, [focused, value]);

  const autoGrow = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  const resetHeight = () => {
    requestAnimationFrame(() => {
      if (textareaRef.current) textareaRef.current.style.height = "auto";
    });
  };

  const submit = () => {
    const trimmed = value.trim();
    if (!trimmed || isLoading || disabled) return;
    onSend(trimmed);
    setValue("");
    resetHeight();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submit();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const canSend = value.trim().length > 0 && !isLoading && !disabled;

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
      className="sticky bottom-0 z-20 border-t border-kapruka-line/70 bg-kapruka-bg/85 backdrop-blur-xl"
    >
      <div className="mx-auto w-full max-w-conversation px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3 sm:px-6 sm:pb-[calc(env(safe-area-inset-bottom)+0.875rem)] sm:pt-3.5">
        {/* Welcome-only quick prompts — a fast on-ramp above the composer. */}
        {showSuggestions && !disabled && (
          // Hidden on mobile: the hero's entry tiles cover the same intents, and
          // a horizontally-clipped chip row read as broken on small screens.
          <div className="mb-3 hidden flex-wrap justify-center gap-2 sm:flex">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => onSend(chip)}
                className="shrink-0 whitespace-nowrap rounded-full border border-kapruka-line bg-kapruka-card px-3.5 py-2 text-caption font-medium text-kapruka-purple shadow-soft transition-all hover:-translate-y-0.5 hover:border-kapruka-purple/30 active:translate-y-0 active:scale-95"
              >
                {chip}
              </button>
            ))}
          </div>
        )}
        <form
          onSubmit={handleSubmit}
          className="flex items-end gap-2 rounded-3xl border border-kapruka-line bg-kapruka-card p-1.5 pl-3.5 shadow-lift transition-all focus-within:border-kapruka-purple/40 focus-within:shadow-card focus-within:ring-2 focus-within:ring-kapruka-purple/25 sm:p-2 sm:pl-4"
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              autoGrow();
            }}
            onKeyDown={handleKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            disabled={disabled}
            placeholder={disabled ? "The concierge is paused right now" : PLACEHOLDERS[phIndex]}
            aria-label="Message Kapruka Genie"
            className="scroll-soft max-h-32 flex-1 resize-none bg-transparent py-2 text-body-lg leading-relaxed text-ink outline-none placeholder:text-ink-faint disabled:cursor-not-allowed sm:max-h-40 sm:text-body"
          />

          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send message"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-kapruka-purple text-on-purple shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-purple-hover active:translate-y-0 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:hover:translate-y-0"
          >
            {isLoading ? (
              <motion.span
                className="h-4 w-4 rounded-full border-2 border-on-purple/30 border-t-on-purple"
                animate={{ rotate: 360 }}
                transition={{ duration: 0.7, repeat: Infinity, ease: "linear" }}
              />
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="h-5 w-5"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M7 11l5-5 5 5M12 6v13" />
              </svg>
            )}
          </button>
        </form>

        {/* One short line on mobile (the two-line version cost ~30px of the
            welcome screen's fold); the full sentence from sm: up. */}
        <p className="mt-2 text-center text-micro text-ink-faint">
          <span className="sm:hidden">
            Live Kapruka prices · orders are test-mode.
          </span>
          <span className="hidden sm:inline">
            Prices and stock come live from Kapruka. Orders are test-mode
            during the challenge.
          </span>
        </p>
      </div>
    </motion.div>
  );
}
