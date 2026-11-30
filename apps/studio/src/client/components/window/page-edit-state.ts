import { atom, useAtom } from "jotai";
import { omit } from "radashi";

/**
 * Which page tabs are in Edit; see `page-edit.tsx`. ⌘E reaches the page up
 * on the side with the keyboard through `commandTarget`.
 */

/** The page tabs in Edit, by tab id. Not kept across launches: every page opens as a page. */
export const pageEditTabsAtom = atom<Record<string, true>>({});

/** The tabs in Edit, with `tabId` switched in or out. */
export function withPageEditToggled(
  current: Record<string, true>,
  tabId: string,
): Record<string, true> {
  const rest = omit(current, [tabId]);
  return current[tabId] ? rest : { ...rest, [tabId]: true };
}

/** Whether a tab is in Edit, and the switch for it. */
export function usePageEdit(tabId: string) {
  const [tabs, setTabs] = useAtom(pageEditTabsAtom);
  const isEditing = tabs[tabId] === true;
  const setEditing = (next: boolean) => {
    setTabs((current) => {
      const rest = omit(current, [tabId]);
      return next ? { ...rest, [tabId]: true } : rest;
    });
  };
  return { isEditing, setEditing };
}
