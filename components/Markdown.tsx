"use client";

import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders assistant markdown as neutral, elegant prose — dark neutral text, not
 * purple. Brand colour is kept out of body copy on purpose; emphasis is carried
 * by weight, and the only restrained accent is a faint gold list marker. Links
 * render as plain, non-navigable styled text: this keeps the test-mode pay-link
 * safeguard intact (no accidental checkout) until real link components exist.
 */
const components: Components = {
  p: ({ children }) => (
    <p className="my-2 leading-relaxed first:mt-0 last:mb-0">{children}</p>
  ),
  // Emphasis via weight, not colour — keeps the bubble calm and neutral.
  strong: ({ children }) => (
    <strong className="font-semibold text-ink">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-1.5 pl-5 marker:text-kapruka-gold/70">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-1.5 pl-5 marker:text-ink-faint">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1 leading-relaxed">{children}</li>,
  a: ({ children }) => (
    <span className="font-medium text-ink underline decoration-kapruka-line underline-offset-2">
      {children}
    </span>
  ),
  h1: ({ children }) => (
    <h3 className="mb-1 mt-3 font-display text-heading text-ink">{children}</h3>
  ),
  h2: ({ children }) => (
    <h4 className="mb-1 mt-3 font-display text-subheading text-ink">
      {children}
    </h4>
  ),
  h3: ({ children }) => (
    <h5 className="mb-1 mt-2 font-semibold text-ink">{children}</h5>
  ),
  code: ({ children }) => (
    <code className="rounded bg-kapruka-card-muted px-1.5 py-0.5 font-mono text-[0.85em] text-ink">
      {children}
    </code>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-kapruka-line pl-3 italic text-muted-text">
      {children}
    </blockquote>
  ),
};

export default function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {children}
    </ReactMarkdown>
  );
}
