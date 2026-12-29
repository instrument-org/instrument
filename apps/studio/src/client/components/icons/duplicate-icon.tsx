/**
 * A second one of the thing, made in place: Phosphor's Copy with a plus in
 * the front sheet, the way macOS draws Duplicate. Drawn to Phosphor's grid (a
 * 256 box and 24-unit round strokes).
 */
export function DuplicateIcon({ className }: { className?: string }) {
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
      {/* One path, so a see-through ink is no darker where lines meet. */}
      <path d="M88 88V48a8 8 0 0 1 8-8h112a8 8 0 0 1 8 8v112a8 8 0 0 1-8 8h-40M48 88h112a8 8 0 0 1 8 8v112a8 8 0 0 1-8 8H48a8 8 0 0 1-8-8V96a8 8 0 0 1 8-8ZM104 124v56M76 152h56" />
    </svg>
  );
}
