import { cn } from "@/client/lib/utils";
import { type ComponentProps, type ReactNode } from "react";

/**
 * A bar over a page, drawn as one more row of the toolbar above it: the
 * toolbar's own color, 13px words, 24px buttons (`size="xs"`) and one rule
 * under it. The icon, the words and the buttons are one group in the middle
 * of the bar, so on a wide window the buttons stay beside the words they
 * answer. `actions` go main button first, next to the words.
 */
export function PageStrip({
  actions,
  children,
  className,
  icon,
  ...props
}: ComponentProps<"div"> & { actions?: ReactNode; icon: ReactNode }) {
  return (
    <div
      className={cn(
        "flex h-10 shrink-0 items-center border-b border-border bg-background px-3 text-[13px]",
        className,
      )}
      {...props}
    >
      <div className="flex min-w-0 flex-1 items-center justify-center gap-2.5">
        {icon}
        <span className="relative min-w-0 truncate">{children}</span>
        {actions !== undefined && (
          <div className="ml-1.5 flex shrink-0 items-center gap-1.5">
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
