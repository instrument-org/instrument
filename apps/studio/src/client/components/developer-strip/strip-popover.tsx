import { PopoverContent } from "@/client/components/ui/popover";
import { cn } from "@/client/lib/utils";
import { type CSSProperties, type ReactNode } from "react";

/** A floating panel in the window's theme, at what opened it. */
export function StripPopover({
  align,
  children,
  className,
  side = "top",
  sideOffset,
  style,
}: {
  align: "end" | "start";
  children: ReactNode;
  className?: string;
  /** Which side of what opened it: over it, unless it stands at the window's top. */
  side?: "bottom" | "top";
  sideOffset?: number;
  style?: CSSProperties;
}) {
  return (
    <PopoverContent
      align={align}
      // Off the window's edge, which the band's first cell starts at.
      alignOffset={align === "start" ? 8 : 0}
      className={cn(
        "rounded-lg border p-0 font-mono text-[11px] shadow-xl select-text",
        className,
      )}
      // The panel itself takes the keyboard, not its first button: left on
      // nothing, the keyboard goes to the chat's composer, which closes it.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        if (event.currentTarget instanceof HTMLElement) {
          event.currentTarget.focus({ preventScroll: true });
        }
      }}
      side={side}
      sideOffset={sideOffset}
      style={style}
    >
      {children}
    </PopoverContent>
  );
}

export function StripHeading({
  children,
  className,
  end,
}: {
  children: ReactNode;
  className?: string;
  end?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex h-9 shrink-0 items-center justify-between gap-3 border-b px-3 text-muted-foreground select-none",
        className,
      )}
    >
      <span className="min-w-0 truncate">{children}</span>
      {end && <span className="flex shrink-0 items-center gap-3">{end}</span>}
    </div>
  );
}
