import { SCREEN_RULES } from "@/shared/window/screen-rules";
import { matchScreen } from "@/shared/window/window-href";

/** Whether a tab in a chat's or a draft's group can stand at an address (`standsInGroup`). */
export function isGroupScreenHref(href: string): boolean {
  return SCREEN_RULES[matchScreen(href).kind].standsInGroup;
}
