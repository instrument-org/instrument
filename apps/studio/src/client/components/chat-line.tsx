import { cn } from "@/client/lib/utils";
import { type ComponentProps, type ReactNode } from "react";

/**
 * A small note in a chat, such as a permission given or a task stopped: one
 * gray line, its bare 16px icon in the place a step's stands, so the two line
 * up. Long words wrap under the first of them.
 */
export function ChatLine({
  children,
  className,
  icon,
  ...props
}: ComponentProps<"div"> & { icon: ReactNode }) {
  return (
    <div
      {...props}
      className={cn(
        "flex min-h-7 min-w-0 items-start gap-2 py-1 text-sm leading-5 text-muted-foreground",
        className,
      )}
    >
      <ChatLineIcon className="mt-0.5">{icon}</ChatLineIcon>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** The 16px place a line's icon stands in, a step's as well as a note's. */
export function ChatLineIcon({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center text-faint-foreground [&>svg:not([class*='size-'])]:size-4",
        className,
      )}
    >
      {children}
    </span>
  );
}
