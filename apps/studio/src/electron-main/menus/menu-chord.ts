import { matchesAccelerator } from "@/electron-main/menus/match-accelerator";
import { type Input } from "electron";

/** The parts of a native menu item a chord is matched against. */
export interface MenuItemLike {
  accelerator?: string | null;
  enabled: boolean;
  /** Electron's own, not in its typings: the chord a role item answers without one set. */
  getDefaultRoleAccelerator?: () => string | undefined;
  role?: string | null;
  submenu?: { items: MenuItemLike[] } | null;
  visible: boolean;
}

/**
 * Whether a menu answers a chord: `enabled` when an item that can run has it,
 * `disabled` when only a dimmed or hidden item does, and `none` when no item
 * has it. A role item (Copy, Hide) answers its role's chord when it sets none,
 * read through an Electron method its typings leave out: `unread` when a role
 * item without a chord of its own lacks that method, since every Copy and
 * Undo would then read as answered by nothing.
 */
export function menuAnswerFor(
  menu: { items: MenuItemLike[] } | null,
  input: Pick<Input, "alt" | "code" | "control" | "key" | "meta" | "shift">,
  { isMac }: { isMac: boolean },
): "disabled" | "enabled" | "none" | "unread" {
  let answer: "disabled" | "none" = "none";
  const found = { isUnread: false };
  const walk = (items: MenuItemLike[], isShown: boolean): boolean =>
    items.some((item) => {
      if (
        item.role &&
        !item.accelerator &&
        typeof item.getDefaultRoleAccelerator !== "function"
      ) {
        found.isUnread = true;
      }
      const accelerator =
        item.accelerator ?? item.getDefaultRoleAccelerator?.() ?? undefined;
      if (accelerator && matchesAccelerator(input, accelerator, { isMac })) {
        if (item.enabled && isShown && item.visible) {
          return true;
        }
        answer = "disabled";
      }
      return item.submenu
        ? walk(item.submenu.items, isShown && item.visible && item.enabled)
        : false;
    });
  if (menu && walk(menu.items, true)) {
    return "enabled";
  }
  return found.isUnread ? "unread" : answer;
}
