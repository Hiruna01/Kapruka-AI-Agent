/**
 * The Kapruka brand mark — the real logo asset (`public/kapruka-logo.png`).
 * Used everywhere the brand identity appears: the sidebar, the collapsed rail,
 * the chat header, the assistant avatar, and the welcome hero. Sizing, rounding,
 * ring and shadow are all driven by `className` on the image.
 */
interface BrandMarkProps {
  /** Image classes — size, rounding (e.g. `rounded-full`), ring, shadow. */
  className?: string;
  /** Optional alt text override (defaults to "Kapruka"). */
  alt?: string;
}

export default function BrandMark({
  className = "h-9 w-9 rounded-[14px]",
  alt = "Kapruka",
}: BrandMarkProps) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static brand asset, no optimization needed
    <img src="/kapruka-logo.png" alt={alt} className={`object-cover ${className}`} />
  );
}
