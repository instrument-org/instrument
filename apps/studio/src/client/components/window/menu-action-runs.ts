import { type MenuActionId } from "@/shared/menu-actions";

/** What each of the menu bar's actions runs in this window now, for the ones it offers (`MenuBarActions`). */
let runs = new Map<MenuActionId, () => void>();

/** Notes what each offered action runs, as the window draws it. */
export function setMenuActionRuns(next: Map<MenuActionId, () => void>) {
  runs = next;
}

/** Runs a menu bar row's action (`MENU_ACTIONS`), as the command menu's pick of it would. */
export function runMenuAction(id: MenuActionId) {
  runs.get(id)?.();
}
