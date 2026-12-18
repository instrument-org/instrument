import { Input } from "@/client/components/ui/input";
import { useInlineRename } from "@/client/hooks/use-inline-rename";
import { useWindowDragPress } from "@/client/hooks/use-window-drag-press";
import { plainGroupName } from "@instrument-org/shared";

import { useGroupName, useWindowTabs } from "./window-tabs";

/**
 * A named group's name at the start of its tab strip, just after the sidebar
 * toggle: the same gray chip its sidebar row wears.
 * Pressing it renames the group in place, and an emptied field takes the
 * name off, as Rename Tab Group does in the sidebar. On a Mac a press on it
 * that moves moves the window, as the strip around it does.
 */
export function GroupNameChip({ group }: { group: string }) {
  const name = useGroupName(group);
  const { setGroupOwn } = useWindowTabs();
  const naming = useInlineRename({
    allowsBlank: true,
    onSave: (next) => {
      setGroupOwn(group, { name: plainGroupName(next) });
      return Promise.resolve();
    },
    value: name ?? "",
  });
  const windowDrag = useWindowDragPress();
  if (name === undefined && !naming.isEditing) {
    return null;
  }
  return (
    // The strip moves the window; the field and the chip take presses.
    <div className="flex min-w-0 shrink items-center pr-2 pl-1 [-webkit-app-region:no-drag]">
      {naming.isEditing ? (
        <Input
          aria-label="Tab group name"
          size="xs"
          className="h-6 w-44 px-1.5 text-[11px] focus-visible:-outline-offset-3 md:text-[11px]"
          placeholder="Name"
          {...naming.inputProps}
        />
      ) : (
        <button
          aria-label={`Rename tab group “${name ?? ""}”`}
          className="max-w-44 min-w-0 truncate rounded-[5px] bg-foreground/8 px-1.5 pb-px text-[11px] leading-3.75 font-semibold text-foreground/70 hover:bg-foreground/12"
          onClick={(event) => {
            if (!windowDrag.endedInDrag(event)) {
              naming.start();
            }
          }}
          onPointerDown={windowDrag.onPointerDown}
          onPointerMove={windowDrag.onPointerMove}
          title={name}
          type="button"
        >
          {name}
        </button>
      )}
    </div>
  );
}
