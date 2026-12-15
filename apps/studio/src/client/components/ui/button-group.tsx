import { cn } from "@/client/lib/utils";
import { Slot } from "@radix-ui/react-slot";
import * as React from "react";

/**
 * Buttons joined into one control. Filled halves (brand, default) share one
 * shadow (and secondary halves one dark-mode ring), the group's, since each half's own ring would draw a double line
 * where they meet. Halves are divided by a short line, inset from the top
 * and bottom, in a share of each half's ink (lighter on brand), so the
 * control keeps one outline; outline halves drop the border on the sides
 * that meet for the same reason. Corners go by position rather than by
 * `data-slot`, which a menu trigger's `asChild` renames on the button it
 * wraps.
 */
export function ButtonGroup({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex w-fit items-stretch rounded-lg has-[>[data-variant=brand]]:shadow-xs has-[>[data-variant=default]]:shadow-sm has-[>[data-variant=secondary]]:shadow-xs dark:has-[>[data-variant=secondary]]:shadow-none dark:has-[>[data-variant=secondary]]:inset-ring dark:has-[>[data-variant=secondary]]:inset-ring-white/8 [&>*]:relative [&>*]:focus-visible:z-10 [&>*:not(:first-child)]:rounded-l-none [&>*:not(:last-child)]:rounded-r-none [&>[data-variant=brand]]:shadow-none [&>[data-variant=default]]:shadow-none [&>[data-variant=secondary]]:shadow-none dark:[&>[data-variant=secondary]]:inset-ring-0 [&>[data-variant=outline]:not(:first-child)]:border-l-0 [&>[data-variant=outline]:not(:last-child)]:border-r-0 [&>*:not(:first-child)]:before:pointer-events-none [&>*:not(:first-child)]:before:absolute [&>*:not(:first-child)]:before:inset-y-1/4 [&>*:not(:first-child)]:before:left-0 [&>*:not(:first-child)]:before:w-px [&>*:not(:first-child)]:before:bg-current/20 [&>[data-variant=brand]:not(:first-child)]:before:bg-white/40",
        className,
      )}
      data-slot="button-group"
      role="group"
      {...props}
    />
  );
}

export function ButtonGroupSeparator({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      aria-orientation="vertical"
      className={cn("z-10 w-px bg-border/50", className)}
      data-slot="button-group-separator"
      role="separator"
      {...props}
    />
  );
}

export function ButtonGroupText({
  asChild = false,
  className,
  ...props
}: React.ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "div";

  return (
    <Comp
      className={cn(
        "flex items-center border-y px-3 text-sm text-muted-foreground first:rounded-l-lg first:border-l last:rounded-r-lg last:border-r",
        className,
      )}
      data-slot="button-group-text"
      {...props}
    />
  );
}
