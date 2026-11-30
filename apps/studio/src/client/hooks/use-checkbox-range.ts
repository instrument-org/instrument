import { checkedAfterClick, checkedWithAll } from "@/client/lib/checkbox-range";
import { isTypingInto } from "@/client/lib/is-typing-into";
import { commandKeyHeld } from "@/client/lib/utils";
import { useRef } from "react";

/**
 * A list's row boxes as a mailbox's work: Shift-click checks or clears the
 * run from the box clicked last, and ⌘A (Ctrl+A off the Mac) checks every
 * row shown. `onKeyDown` goes on an element around the list; a field keeps
 * its own select-all.
 */
export function useCheckboxRange({
  checked,
  order,
  setChecked,
}: {
  checked: ReadonlySet<string>;
  /** The ids of the rows shown, in their order. */
  order: readonly string[];
  setChecked: (next: ReadonlySet<string>) => void;
}) {
  const from = useRef<string | undefined>(undefined);
  return {
    /** A row's box clicked to `on`, with Shift held or not. */
    check: (id: string, on: boolean, { shiftKey }: { shiftKey: boolean }) => {
      setChecked(
        checkedAfterClick(checked, {
          from: from.current,
          id,
          isRange: shiftKey,
          on,
          order,
        }),
      );
      from.current = id;
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key.toLowerCase() !== "a" ||
        !commandKeyHeld(event) ||
        event.shiftKey ||
        event.altKey ||
        isTypingInto(event.target) ||
        order.length === 0
      ) {
        return;
      }
      event.preventDefault();
      setChecked(checkedWithAll(checked, order));
    },
  };
}
