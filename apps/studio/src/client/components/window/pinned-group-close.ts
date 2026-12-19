import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { toast } from "@/client/lib/toast";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";
import { createElement } from "react";

/** How long a second Close Tab has to close a pinned tab group, as long as its toast shows. */
export const PINNED_GROUP_CLOSE_MS = 4000;

/** Says that Close Tab pressed again closes the pinned tab group, for as long as it would. */
export function askForSecondClose() {
  toast(
    `Press ${formatAcceleratorText(WINDOW_SHORTCUTS.closeTab.accelerator)} again to close the pinned tab group`,
    {
      duration: PINNED_GROUP_CLOSE_MS,
      icon: createElement(PushPinIcon, { className: "size-4" }),
      id: "pinned-group-close",
    },
  );
}

/**
 * Whether a Close Tab that would close a pinned tab group goes ahead, as a
 * browser's pinned tab asks: the first press only asks for a second, and a
 * second for the same group within `PINNED_GROUP_CLOSE_MS` closes it.
 */
export function pinnedGroupCloses() {
  let asked: undefined | { at: number; group: string };
  return (group: string, now = Date.now()): boolean => {
    const isSecond =
      asked?.group === group && now - asked.at <= PINNED_GROUP_CLOSE_MS;
    asked = isSecond ? undefined : { at: now, group };
    return isSecond;
  };
}
