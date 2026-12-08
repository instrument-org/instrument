import { Fragment } from "react";
import { Kbd, KbdGroup } from "@/client/components/ui/kbd";
import { formatAccelerator } from "@/client/lib/format-accelerator";
import { osConventions } from "@/client/lib/utils";
import type { ShortcutAccelerator } from "@/shared/shortcuts";

/**
 * One key cap per key. macOS sets its symbol caps side by side (`⇧` `⌘` `T`);
 * elsewhere the caps are words, so a plus goes between them as Windows and
 * Linux write it (`Ctrl` + `Shift` + `T`). While the person holds the
 * shortcut's modifiers (`isHeld`), their caps are drawn pressed and the last
 * key stays as it is, still to be pressed.
 */
export function ShortcutKeys({
  accelerator,
  isHeld = false,
}: {
  accelerator: ShortcutAccelerator;
  isHeld?: boolean;
}) {
  const separated = osConventions().keyJoiner !== "";
  const keys = formatAccelerator(accelerator);
  return (
    <KbdGroup>
      {keys.map((key, index) => (
        <Fragment key={key}>
          {separated && index > 0 ? (
            <span aria-hidden className="text-xs text-muted-foreground">
              +
            </span>
          ) : null}
          <Kbd isPressed={isHeld && index < keys.length - 1}>{key}</Kbd>
        </Fragment>
      ))}
    </KbdGroup>
  );
}
