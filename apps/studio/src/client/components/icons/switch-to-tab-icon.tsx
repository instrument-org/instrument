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
      fill="currentColor"
      viewBox="0 0 256 256"
    >
      {/* The window and its tab as one outline with the page cut out, so a
          see-through ink is no darker where they meet. */}
      <path
        d="M48 36h160a28 28 0 0 1 28 28v128a28 28 0 0 1-28 28H48a28 28 0 0 1-28-28V64a28 28 0 0 1 28-28ZM48 60a4 4 0 0 0-4 4v128a4 4 0 0 0 4 4h160a4 4 0 0 0 4-4v-88h-84V60Z"
        fillRule="evenodd"
      />
    </svg>
  );
}
