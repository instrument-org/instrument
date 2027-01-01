/**
 * The chat list's row densities, each drawn as one row: a rounded box holding
 * as many lines as the row shows, so the box is shorter for fewer lines.
 * Drawn to Phosphor's grid (a 256 box and 24-unit round strokes) so they sit
 * with the menu's other marks.
 */
function RowDensityIcon({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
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
      {children}
    </svg>
  );
}

export function TwoLinesIcon({ className }: { className?: string }) {
  return (
    <RowDensityIcon className={className}>
      <rect height="128" rx="28" width="192" x="32" y="64" />
      <path d="M72 108H184M72 148H144" />
    </RowDensityIcon>
  );
}

export function OneLineIcon({ className }: { className?: string }) {
  return (
    <RowDensityIcon className={className}>
      <rect height="80" rx="28" width="192" x="32" y="88" />
      <path d="M72 128H184" />
    </RowDensityIcon>
  );
}

/** Rows led by a small picture. */
export function SmallPicturesIcon({ className }: { className?: string }) {
  return (
    <RowDensityIcon className={className}>
      <rect height="72" rx="20" width="88" x="32" y="40" />
      <rect height="72" rx="20" width="88" x="32" y="144" />
      <path d="M156 76H224M156 180H224" />
    </RowDensityIcon>
  );
}

/** A picture across the row, with its title under it. */
export function LargePicturesIcon({ className }: { className?: string }) {
  return (
    <RowDensityIcon className={className}>
      <rect height="128" rx="28" width="192" x="32" y="40" />
      <path d="M40 208H168" />
    </RowDensityIcon>
  );
}
