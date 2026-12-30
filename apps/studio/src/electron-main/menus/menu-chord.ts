import {
  matchesAccelerator,
  shiftedCharacter,
} from "@/electron-main/menus/match-accelerator";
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
 * `disabled` when only one that can't does, and `none` when no item has it. A
 * dimmed item can't run, nor can one in a hidden menu. A hidden item can on a
 * Mac, where the app's second chords are hidden items. A role item (Copy,
 * Hide) answers its role's chord when it sets none, read through an Electron
 * method its typings leave out: `unread` when a role item without a chord of
 * its own lacks that method, since every Copy and Undo would then read as
 * answered by nothing.
 *
 * With Command held a Mac reports the character a key makes without Shift, so
 * ⇧⌘] arrives as `]` where its item's chord is compared as `}`. Such a press is
 * matched as both.
 */
export function menuAnswerFor(
  menu: { items: MenuItemLike[] } | null,
  input: Pick<Input, "alt" | "code" | "control" | "key" | "meta" | "shift">,
  { isMac }: { isMac: boolean },
): "disabled" | "enabled" | "none" | "unread" {
  const shifted =
    isMac && input.meta && input.shift
      ? shiftedCharacter(input.key)
      : undefined;
  const presses = shifted ? [input, { ...input, key: shifted }] : [input];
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
      if (
        accelerator &&
        presses.some((press) =>
          matchesAccelerator(press, accelerator, { isMac }),
        )
      ) {
        if (item.enabled && isShown && (item.visible || isMac)) {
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
