import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { Button } from "@/client/components/ui/button";
import { DEFAULT_ANSWER } from "@/client/components/ui/press-default";
import { cn } from "@/client/lib/utils";
import { type AIProviderType } from "@instrument-org/shared";
import { type ComponentProps, type ReactNode } from "react";

/** How wide the provider dialogs are. */
export const PROVIDER_DIALOG_WIDTH = "560px";

/**
 * A page of the Add a provider sheet, and of a provider's Manage dialog: a
 * serif title with an optional mark beside it and line under it, a body that
 * scrolls when the window is short, and the buttons under a rule, one at each
 * end. A page with no title lays out its own.
 */
export function SheetFrame({
  bodyClassName,
  children,
  footer,
  line,
  mark,
  search,
  title,
}: {
  bodyClassName?: string;
  children?: ReactNode;
  footer: ReactNode;
  line?: ReactNode;
  /** A `ProviderTile`, before the title. */
  mark?: ReactNode;
  /** A field that stays put over a body that scrolls. */
  search?: ReactNode;
  title?: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {title && (
        <div className="shrink-0 px-8 pt-8">
          <div className="flex items-center gap-3.5">
            {mark}
            <div className="min-w-0">
              {/* Clear of the dialog's close button, which the line is under. */}
              <h2 className="pr-8 font-serif text-[22px] leading-7 font-medium text-foreground">
                {title}
              </h2>
              {line && (
                <p className="mt-1 text-sm text-muted-foreground">{line}</p>
              )}
            </div>
          </div>
          {search && <div className="mt-5">{search}</div>}
        </div>
      )}
      <div
        className={cn(
          "min-h-0 shrink grow overflow-y-auto scroll-fade-y px-8 pb-6",
          title ? "pt-1" : "pt-8",
          bodyClassName,
        )}
      >
        {children}
      </div>
      <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-t border-border px-6">
        {footer}
      </div>
    </div>
  );
}

/** A provider's mark on a tile, before a page's title. */
export function ProviderTile({ type }: { type: AIProviderType }) {
  return (
    <span className="grid size-12 shrink-0 place-items-center rounded-2xl border bg-card shadow-xs">
      <AIProviderIcon className="size-6" colored type={type} />
    </span>
  );
}

/** A page's filled button, which Return presses and says so. */
export function DefaultButton({
  children,
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button variant="brand" {...DEFAULT_ANSWER} {...props}>
      {children}
      <span aria-hidden className="contents">
        <ShortcutKeys accelerator="Enter" />
      </span>
    </Button>
  );
}
