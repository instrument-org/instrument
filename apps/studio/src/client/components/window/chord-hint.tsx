import { Kbd } from "@/client/components/ui/kbd";
import { cn } from "@/client/lib/utils";

/**
 * The keys that pick a tab or a group, in quiet secondary text on an opaque
 * muted chip, so nothing under it shows through, while their modifier is
 * held (`heldHintAtom`). It fades in, and appears at once for reduced motion.
 */
export function ChordHint({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  return (
    <Kbd
      className={cn(
        "z-20 bg-gray-100 text-[11px] tabular-nums shadow-xs dark:bg-gray-700 transition-opacity duration-100 motion-reduce:transition-none starting:opacity-0",
        className,
      )}
      data-chord-hint=""
    >
      {children}
    </Kbd>
  );
}
