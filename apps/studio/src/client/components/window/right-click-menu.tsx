import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@/client/components/ui/dropdown-menu";
import { useCloseOnWindowBlur } from "@/client/hooks/use-close-on-window-blur";
import { atom, useAtom, useSetAtom } from "jotai";

import { TabMenuAtPoint } from "./tab-menu-items";

/** One row of a right-click menu, with the keys or click beside it that do the same, or the line between two groups of them. */
export type RightClickMenuRow =
  | { keys?: string; label: string; run: () => void }
  | { separator: true };

/** The right-click menu up in this window: where it was asked for, on screen, its rows, and what had the keyboard then. */
export const rightClickMenuAtom = atom<null | {
  at: { x: number; y: number };
  focused: Element | null;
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
      focused: document.activeElement,
      rows,
    });
  };
}

/**
 * The window's one right-click menu for rows, drawn with the app's menu parts
 * as every other right-click menu in the window is. Mounted once per window.
 *
 * The keyboard goes back to whatever had it when the menu came up, as it does
 * after the system's menu: the anchor the menu hangs from takes no focus.
 */
export function RightClickMenu() {
  const [menu, setMenu] = useAtom(rightClickMenuAtom);
  const focused = menu?.focused;
  const close = () => {
    setMenu(null);
  };
  useCloseOnWindowBlur(menu !== null, close);
  return (
    <TabMenuAtPoint
      at={menu?.at}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (focused instanceof HTMLElement && focused.isConnected) {
          focused.focus({ preventScroll: true });
        }
      }}
      onDismiss={close}
    >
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
          >
            {row.label}
            {row.keys && (
              <DropdownMenuShortcut>{row.keys}</DropdownMenuShortcut>
            )}
          </DropdownMenuItem>
        ),
      )}
    </TabMenuAtPoint>
  );
}
