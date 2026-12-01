import { Kbd } from "@/client/components/ui/kbd";
import { cn } from "@/client/lib/utils";

/**
 * The keys that pick a tab or a group, on a chip in the text's own color,
 * while their modifier is held (`heldHintAtom`). It fades in, and appears at
 * once for reduced motion.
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
        "z-20 bg-foreground/85 text-[11px] text-background tabular-nums shadow-xs transition-opacity duration-100 motion-reduce:transition-none starting:opacity-0",
        className,
      )}
      data-chord-hint=""
    >
      {children}
    </Kbd>
  );
}
