/**
 * Closing the side panel: a window with its panel ruled off at the right
 * and an arrow pushing toward it, the way Chrome draws Close side panel.
 * Drawn to Phosphor's grid (a 256 box and 24-unit round strokes) so it sits
 * with the row's other marks; Phosphor's sidebar alone is the app's own
 * sidebar toggle, which this must not read as.
 */
export function CloseSidePanelIcon({ className }: { className?: string }) {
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
      <path d="M48 48h160a16 16 0 0 1 16 16v128a16 16 0 0 1-16 16H48a16 16 0 0 1-16-16V64a16 16 0 0 1 16-16ZM168 48v160M72 128h56M104 104l24 24-24 24" />
    </svg>
  );
}
