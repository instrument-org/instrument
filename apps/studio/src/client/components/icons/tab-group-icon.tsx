/**
 * A tab group: a window whose top is a strip of three tabs, the first open
 * into the page below. Drawn to Phosphor's grid (a 256 box and 24-unit round
 * strokes) so it sits with the menus' other marks.
 */
export function TabGroupIcon({ className }: { className?: string }) {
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
      <path d="M48 48h160a16 16 0 0 1 16 16v128a16 16 0 0 1-16 16H48a16 16 0 0 1-16-16V64a16 16 0 0 1 16-16ZM96 48v48M160 48v48M96 96h128" />
    </svg>
  );
}
