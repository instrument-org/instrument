import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { useToolbarTooltips } from "@/client/components/toolbar-tooltip-surface";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import {
  WINDOW_SHORTCUTS,
  type WindowShortcutId,
} from "@/shared/window-shortcuts";
import { Slot } from "@radix-ui/react-slot";
import { useEffect, useId } from "react";

/**
 * Tooltip for the toolbar's icon controls: the window's shortcut table's own
 * label and chord, so a control reads the same here as it does in the native
 * menu. The label doubles as the button's
 * accessible name, since these are unlabeled icons.
 *
 * `label` covers a control the shortcut table has no entry for, so a toolbar
 * does not have to mix this with a bare `title` and end up with two kinds of
 * tooltip in one row. It names the control and shows no chord, because there
 * is none to show. Given with a chord, it names the control in the words the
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
export function ToolbarTooltip({
  children,
  chord,
  label,
}: {
  children: React.ReactNode;
  chord?: WindowShortcutId;
  label?: string;
}) {
  const entry = chord ? WINDOW_SHORTCUTS[chord] : undefined;
  const text = label ?? entry?.label ?? "";
  const shared = useToolbarTooltips();
  const id = useId();

  useEffect(() => {
    shared?.retell(id, { chord, text });
  }, [shared, id, chord, text]);
  useEffect(
    () => () => {
      shared?.release(id, "gone");
    },
    [shared, id],
  );

  if (shared) {
    const tip = { chord, text };
    return (
      <Slot
        aria-label={text}
        onBlur={() => {
          shared.release(id, "left");
        }}
        onFocus={(event) => {
          // A focus handed back by a closing menu is not a request to read the
          // control (`TooltipTrigger`); a visible one is.
          if (event.currentTarget.matches(":focus-visible")) {
            shared.reach(id, event.currentTarget, tip, "focus");
          }
        }}
        onPointerDown={() => {
          shared.press(id);
        }}
        onPointerLeave={() => {
          shared.release(id, "left");
        }}
        onPointerMove={(event) => {
          if (event.pointerType !== "touch" && event.buttons === 0) {
            shared.reach(id, event.currentTarget, tip, "pointer");
          }
        }}
      >
        {children}
      </Slot>
    );
  }

  return (
    <Tooltip delayDuration={300} disableHoverableContent>
      <TooltipTrigger aria-label={text} asChild>
        {children}
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-2" side="bottom">
        {text}
        {entry ? <ShortcutKeys accelerator={entry.accelerator} /> : null}
      </TooltipContent>
    </Tooltip>
  );
}
