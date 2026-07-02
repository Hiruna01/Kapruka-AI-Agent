/**
 * The single stroked-icon wrapper — ONE stroke width (1.7) and one rounding
 * convention for every icon in the app, so glyphs from different components
 * always read as one family. Pass paths/shapes as children.
 */
interface IconProps {
  /** Sizing/color classes; defaults to a 17px square inheriting currentColor. */
  className?: string;
  children: React.ReactNode;
}

export default function Icon({
  className = "h-[1.05rem] w-[1.05rem] shrink-0",
  children,
}: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
