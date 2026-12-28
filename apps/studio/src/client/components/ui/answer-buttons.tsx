import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { Button } from "@/client/components/ui/button";
import { DEFAULT_ANSWER } from "@/client/components/ui/press-default";
import { type ShortcutAccelerator } from "@/shared/shortcuts";
import { type ComponentProps } from "react";

/**
 * The filled button of a dialog, a page or a card over a page, which Return
 * presses (`pressDefaultOnReturn`) and which shows so.
 */
export function DefaultButton({
  children,
  keys = "Enter",
  ...props
}: ComponentProps<typeof Button> & {
  /** The keys shown beside the words, where they are not Return's. */
  keys?: ShortcutAccelerator;
}) {
  return (
    <Button variant="brand" {...DEFAULT_ANSWER} {...props}>
      {children}
      <span aria-hidden className="contents">
        <ShortcutKeys accelerator={keys} />
      </span>
    </Button>
  );
}

/** The button that does what Esc does there, and shows so. */
export function CancelButton({
  children,
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button type="button" variant="outline" {...props}>
      {children}
      <span aria-hidden className="contents">
        <ShortcutKeys accelerator="Escape" />
      </span>
    </Button>
  );
}
