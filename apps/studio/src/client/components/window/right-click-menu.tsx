import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@/client/components/ui/dropdown-menu";
import { LINK_ROW_ICONS } from "@/client/components/window/link-row-icons";
import { useCloseOnWindowBlur } from "@/client/hooks/use-close-on-window-blur";
import { type LinkMenuRowId } from "@/shared/link-menu";
import { atom, useAtom, useSetAtom } from "jotai";

import { TabMenuAtPoint } from "./tab-menu-items";

/**
 * One row of a right-click menu, with the keys or click beside it that do the
 * same, or the line between two groups of them. A row of the shared link list
 * says which (`id`), and is drawn as a ⋯ menu draws it (`LinkRowItems`): with
 * its icon, and Move to Trash in red.
 */
export type RightClickMenuRow =
  | { id?: LinkMenuRowId; keys?: string; label: string; run: () => void }
  | { separator: true };

/** The right-click menu up in this window: where it was asked for, on screen, and its rows. */
export const rightClickMenuAtom = atom<null | {
  at: { x: number; y: number };
  rows: RightClickMenuRow[];
}>(null);

/**
 * Raises a menu of rows where a right click was, for a surface that has a
 * list of rows rather than a menu of its own: a link, a path, a file row.
 * The caller refuses the event, which keeps the system's menu from answering
 * as well.
 */
export function useShowRightClickMenu() {
  const setMenu = useSetAtom(rightClickMenuAtom);
  return (
    event: Pick<React.MouseEvent, "clientX" | "clientY">,
    rows: RightClickMenuRow[],
  ) => {
    setMenu({
      at: { x: event.clientX, y: event.clientY },
      rows,
    });
  };
}

/**
 * The window's one right-click menu for rows, drawn with the app's menu parts
 * as every other right-click menu in the window is. Mounted once per window.
 */
export function RightClickMenu() {
  const [menu, setMenu] = useAtom(rightClickMenuAtom);
  const close = () => {
    setMenu(null);
  };
  useCloseOnWindowBlur(menu !== null, close);
  return (
    <TabMenuAtPoint at={menu?.at} onDismiss={close}>
      {/* Keyed by place: the rows never change while the menu is up. */}
      {menu?.rows.map((row, index) =>
        "separator" in row ? (
          <DropdownMenuSeparator key={index} />
        ) : (
          <DropdownMenuItem
            key={index}
            onSelect={() => {
              row.run();
            }}
            {...(row.id === "trash" ? { variant: "destructive" as const } : {})}
          >
            <RowIcon id={row.id} />
            <span>{row.label}</span>
            {row.keys && (
              <DropdownMenuShortcut>{row.keys}</DropdownMenuShortcut>
            )}
          </DropdownMenuItem>
        ),
      )}
    </TabMenuAtPoint>
  );
}

/** The icon of a row of the shared link list; nothing for a row that is not one. */
function RowIcon({ id }: { id: LinkMenuRowId | undefined }) {
  if (id === undefined) {
    return null;
  }
  const Icon = LINK_ROW_ICONS[id];
  return <Icon className="size-4" />;
}
