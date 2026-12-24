import { GlyphLead } from "@/client/components/toast-leads";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { toast } from "@/client/lib/toast";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";

/** How long a second Close Tab has to close a pinned tab group, as long as its toast shows. */
export const PINNED_GROUP_CLOSE_MS = 4000;

/** Says that Close Tab pressed again closes the pinned tab group called `name`, for as long as it would. */
export function askForSecondClose(name: string | undefined) {
  toast(
    <>
      Press{" "}
      <kbd className="mx-0.5 inline-flex h-5 items-center rounded-[5px] bg-(--toast-fill-hover) px-1.5 align-middle font-sans text-xs">
        {formatAcceleratorText(WINDOW_SHORTCUTS.closeTab.accelerator)}
      </kbd>{" "}
      again to close
    </>,
    {
      duration: PINNED_GROUP_CLOSE_MS,
      id: "pinned-group-close",
      lead: <GlyphLead icon={PushPinIcon} />,
      line: name ?? "Pinned tab group",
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
