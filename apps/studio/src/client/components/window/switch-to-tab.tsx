import { SwitchToTabIcon } from "@/client/components/icons/switch-to-tab-icon";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { cn } from "@/client/lib/utils";
import { type MouseEvent } from "react";

import { PICK_PLACE_LABELS } from "./pick-keys";

/**
 * The end of a row whose page or file is open in another tab, as Chrome
 * draws it: a button that goes to that tab, while the row itself opens the
 * page or file in place. Pressed with a key held, it opens it where that key
 * says (`pickPlaceOf`), as the row does. On the lit row it shows Tab, the
 * key that moves the keyboard onto it; `isKeyed` rings it once Tab has, so
 * Return presses it.
 */
export function SwitchToTabButton({
  isKeyed,
  isLit,
  onPress,
}: {
  isKeyed: boolean;
  isLit: boolean;
  onPress: (event: MouseEvent) => void;
}) {
  return (
    <button
      className={cn(
        "flex shrink-0 items-center gap-1 rounded-md bg-foreground/6 px-2 py-0.5 text-xs text-foreground/80 hover:bg-foreground/12",
        isKeyed && "ring-2 ring-ring",
      )}
      data-keyed={isKeyed || undefined}
      onClick={(event) => {
        event.stopPropagation();
        onPress(event);
      }}
      // The caret stays in the field, as for a row.
      onPointerDown={(event) => {
        event.preventDefault();
      }}
      tabIndex={-1}
      type="button"
    >
      <SwitchToTabIcon className="size-3" />
      Switch to tab
      {isLit && !isKeyed ? (
        <ShortcutKeys accelerator="Tab" aria-hidden />
      ) : null}
    </button>
  );
}

/** What a row ends with where its pick goes somewhere other than in place (`PICK_PLACE_LABELS`): the lit row while a key is held, or one a tab is already open for. */
export function PickPlaceLabel({
  place,
}: {
  place: keyof typeof PICK_PLACE_LABELS;
}) {
  return (
    <span className="shrink-0 text-xs text-muted-foreground">
      {PICK_PLACE_LABELS[place]}
    </span>
  );
}
