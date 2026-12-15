import { ShortcutKeys } from "@/client/components/shortcut-keys";
import {
  type SharedTooltipLook,
  useSharedTooltips,
  useSharedTooltipTrigger,
} from "@/client/components/toolbar-tooltip-surface";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { type ShortcutAccelerator } from "@/shared/shortcuts";
import {
  WINDOW_SHORTCUTS,
  type WindowShortcutId,
} from "@/shared/window-shortcuts";
import { Slot } from "@radix-ui/react-slot";
import { useId } from "react";

/**
 * Tooltip for the toolbar's icon controls: the window's shortcut table's own
 * label and chord, so a control reads the same here as it does in the native
 * menu. The label doubles as the button's
 * accessible name, since these are unlabeled icons.
 *
 * `label` covers a control the shortcut table has no entry for, so a toolbar
 * does not have to mix this with a bare `title` and end up with two kinds of
 * tooltip in one row. It names the control and shows no chord, because there
 * is none to show, unless `accelerator` gives one the table doesn't have (a
 * viewer's own key). Given with a chord, it names the control in the words the
 * control has for its state ("Hide the inbox") while the chord stays the
 * table's.
 *
 * Opens faster than the app default; the whole row is on the path to everything
 * else.
 *
 * Not hoverable: it has nothing to reach. A hoverable tooltip closes only on a
 * document pointermove outside the trigger and its content, and while it waits
 * for one no other trigger opens. The row sits over the browser's page, whose
 * guest sends the document no moves, so the tooltip would stay up over the
 * page, and a move to the neighboring control would not switch to its tooltip.
 *
 * Under a `ToolbarTooltipProvider` it shows through the provider's one shared
 * tooltip, which slides from control to control; elsewhere, a tooltip of its
 * own.
 */
const TOOLBAR_LOOK: SharedTooltipLook = {
  align: "center",
  className: "rounded-md shadow-float-md",
  delay: 300,
  kind: "toolbar",
};

export function ToolbarTooltip({
  accelerator: ownAccelerator,
  children,
  chord,
  label,
}: {
  accelerator?: ShortcutAccelerator | undefined;
  children: React.ReactNode;
  chord?: WindowShortcutId;
  label?: string;
}) {
  const entry = chord ? WINDOW_SHORTCUTS[chord] : undefined;
  const text = label ?? entry?.label ?? "";
  const accelerator = entry?.accelerator ?? ownAccelerator;
  const shared = useSharedTooltips();
  const trigger = useSharedTooltipTrigger(shared, useId(), {
    content: (
      <div className="flex items-center gap-2 px-3 py-1.5 whitespace-nowrap">
        {text}
        {accelerator ? <ShortcutKeys accelerator={accelerator} /> : null}
      </div>
    ),
    look: TOOLBAR_LOOK,
  });

  if (shared) {
    return (
      <Slot aria-label={text} {...trigger}>
        {children}
      </Slot>
    );
  }

  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger aria-label={text} asChild>
        {children}
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-2" side="bottom">
        {text}
        {accelerator ? <ShortcutKeys accelerator={accelerator} /> : null}
      </TooltipContent>
    </Tooltip>
  );
}
