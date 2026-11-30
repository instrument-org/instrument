import { type OpenDestination } from "@/client/hooks/use-open-target";
import { type LinkMenuRowId, type MenuLinkRow } from "@/shared/link-menu";

/**
 * The rows of the link a right click inside text being edited was over,
 * offered by the surface it was drawn in, for the window's native menu to
 * run once one is picked. The menu is the OS's, so the pick arrives from the
 * main process after the click has long returned.
 */
let menuLink: OpenDestination[] | null = null;

// Every right click forgets the last one's link on its way down, before the
// surface under the pointer names its own, so a menu raised over anything
// else never opens a link from an earlier menu that was dismissed.
if (typeof window !== "undefined") {
  window.addEventListener(
    "contextmenu",
    () => {
      menuLink = null;
    },
    { capture: true },
  );
}

/** Runs the row the window's native menu picked, as the link's surface offered it. */
export function openMenuLink({ id }: { id: LinkMenuRowId }) {
  menuLink?.find((row) => row.id === id)?.run();
  menuLink = null;
}

/**
 * Offers the rows of the link a native menu is being raised over:
 * remembered here to run, and sent ahead of the menu for main to draw.
 */
export function setMenuLink(rows: OpenDestination[]) {
  menuLink = rows;
  window.api.menuLinkRows?.(
    rows.flatMap((row, index): MenuLinkRow[] => [
      ...(row.startsGroup && index > 0 ? [{ separator: true as const }] : []),
      {
        id: row.id,
        label: row.label,
        ...(row.opensInDefaultBrowser
          ? { opensInDefaultBrowser: true as const }
          : {}),
      },
    ]),
  );
}
