import { cn } from "@/client/lib/utils";

/** A key cap. `isPressed` draws it held down, for a modifier the person is holding. */
function Kbd({
  className,
  isPressed = false,
  ...props
}: React.ComponentProps<"kbd"> & { isPressed?: boolean }) {
  return (
    <kbd
      className={cn(
        "pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-sm bg-muted px-1 font-sans text-xs font-medium text-muted-foreground select-none",
        "[&_svg:not([class*='size-'])]:size-3",
        "in-data-[slot=tooltip-content]:text-popover-foreground/70",
        // On a destructive button's red fill, a tint of its white words.
        "in-data-[variant=destructive]:bg-white/20 in-data-[variant=destructive]:text-white/90",
        isPressed &&
          "bg-foreground text-background shadow-[inset_0_1px_2px_rgb(0_0_0/0.35)]",
        className,
      )}
      data-pressed={isPressed || undefined}
      data-slot="kbd"
      {...props}
    />
  );
}

function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <kbd
      className={cn("inline-flex items-center gap-1", className)}
      data-slot="kbd-group"
      {...props}
    />
  );
}

export { Kbd, KbdGroup };
