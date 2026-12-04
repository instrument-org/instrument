/**
 * A tab open somewhere else: a window's outline with a filled tab at its
 * top right, as Material Symbols' `tab` draws it. Drawn to Phosphor's grid
 * (a 256 box and 24-unit round strokes) so it sits with the rows' other
 * marks.
 */
export function SwitchToTabIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={24}
      viewBox="0 0 256 256"
    >
      <rect height="160" rx="16" width="192" x="32" y="48" />
      <path
        d="M128 48h80a16 16 0 0 1 16 16v40h-96z"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}
