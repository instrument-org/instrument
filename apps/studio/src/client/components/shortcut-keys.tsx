import { Fragment } from "react";
import { Kbd } from "@/client/components/ui/kbd";
import { formatAccelerator } from "@/client/lib/format-accelerator";
import { cn, osConventions } from "@/client/lib/utils";
import type { ShortcutAccelerator } from "@/shared/shortcuts";

/**
 * How far a key's symbol moves to sit at the middle of its cap. Inter's
 * loaded subsets leave out the keyboard symbols, so the system's font draws
 * them: its ↩ sits a pixel high, and punctuation sits on the baseline, low in
 * a cap of its own. ⌃ stays high, as macOS draws it.
 */
const KEY_NUDGE: Partial<Record<string, string>> = {
  ",": "-translate-y-1",
  ".": "-translate-y-1",
  "↩": "translate-y-px",
};

/**
 * A shortcut as one cap, its keys in the order the system writes them: run
 * together on macOS (`⇧⌘T`), and elsewhere, where the keys are words, with a
 * faint plus between them as Windows and Linux write it (`Ctrl+Shift+T`).
 * While the person holds the shortcut's modifiers (`isHeld`), their part of
 * the cap is drawn pressed and the last key stays as it is, still to be
 * pressed.
 */
export function ShortcutKeys({
  accelerator,
  "aria-hidden": ariaHidden,
  isHeld = false,
}: {
  accelerator: ShortcutAccelerator;
  "aria-hidden"?: boolean;
  isHeld?: boolean;
}) {
  const separated = osConventions().keyJoiner !== "";
  const keys = formatAccelerator(accelerator);
  return (
    <Kbd
      aria-hidden={ariaHidden}
      className={cn(separated ? "gap-px px-0.5" : "gap-0 px-[3px]")}
    >
      {keys.map((key, index) => {
        const isPressed = isHeld && index < keys.length - 1;
        return (
          <Fragment key={key}>
            {separated && index > 0 ? (
              <span aria-hidden className="opacity-50">
                +
              </span>
            ) : null}
            <span
              className={cn(
                "flex h-4 items-center rounded-[3px]",
                // Room around a word for its pressed fill; symbols sit close.
                separated ? "px-0.5" : "px-px",
                isPressed &&
                  "bg-foreground/14 text-foreground shadow-[inset_0_1px_1.5px_rgb(0_0_0/0.18)]",
              )}
              data-pressed={isPressed || undefined}
            >
              <span className={KEY_NUDGE[key]}>{key}</span>
            </span>
          </Fragment>
        );
      })}
    </Kbd>
  );
}
