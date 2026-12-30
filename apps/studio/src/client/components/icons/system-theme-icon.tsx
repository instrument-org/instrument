/**
 * The theme that follows the system: Phosphor's Monitor with the screen split
 * corner to corner, light above and dark below. Drawn to Phosphor's grid (a
 * 256 box and 24-unit round strokes).
 */
export function SystemThemeIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      className={className}
      fill="currentColor"
      viewBox="0 0 256 256"
    >
      {/* The screen as one outline with its light half cut out, so a
          see-through ink is no darker where its frame meets its dark half. */}
      <path
        d="M48 36h160a28 28 0 0 1 28 28v112a28 28 0 0 1-28 28H48a28 28 0 0 1-28-28V64a28 28 0 0 1 28-28ZM48 60a4 4 0 0 0-4 4v112a4 4 0 0 0 2.13 3.54L210.5 60ZM96 212h64a12 12 0 0 1 0 24H96a12 12 0 0 1 0-24Z"
        fillRule="evenodd"
      />
    </svg>
  );
}
