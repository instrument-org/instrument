import { type WindowTab } from "@/shared/window/window-tab";
import { type FileGroup } from "@/shared/tab-groups-file";

import { type RowSides } from "./group-leads";

/**
 * Another computer's tab group as tabs of this window's, in a group of this
 * window's: the right side's tabs stand on side 1, each tab gets an id of
 * this window's, and `ups` names the tab up on each side by its place among
 * them, for `restoreGroup`.
 */
export function windowTabsOfFileGroup(
  file: FileGroup,
  { group, newId, now }: { group: string; newId: () => string; now: number },
): { tabs: WindowTab[]; ups: { active: number; beside?: number } } {
  const tabs: WindowTab[] = [];
  const ups: number[] = [];
  file.sides.slice(0, 2).forEach((side, index) => {
    const onSide = index === 1 ? { side: 1 as const } : {};
    ups.push(tabs.length + Math.min(side.up, side.tabs.length - 1));
    for (const tab of side.tabs) {
      tabs.push(
        tab.kind === "page"
          ? {
              group,
              id: newId(),
              kind: "page",
              openedAt: now,
              url: tab.url,
              ...(tab.title === undefined ? {} : { title: tab.title }),
              ...onSide,
            }
          : { group, href: tab.href, id: newId(), kind: "screen", ...onSide },
      );
    }
  });
  const [active = 0, beside] = ups;
  return { tabs, ups: beside === undefined ? { active } : { active, beside } };
}

/** Another computer's tab group as a row draws it, its tabs named by their places. */
export function rowSidesOfFileGroup(file: FileGroup): RowSides | undefined {
  let place = 0;
  const { tabs, ups } = windowTabsOfFileGroup(file, {
    group: file.id,
    newId: () => `${file.id}/${(place++).toString()}`,
    now: 0,
  });
  const sideTabs = [0, 1].map((side) =>
    tabs.filter((tab) => (tab.side ?? 0) === side),
  );
  const [left, right] = sideTabs;
  const leftUp = tabs[ups.active];
  if (!left?.length || !leftUp) {
    return undefined;
  }
  const rightUp = ups.beside === undefined ? undefined : tabs[ups.beside];
  return right?.length && rightUp
    ? [
        { tabs: left, up: leftUp },
        { tabs: right, up: rightUp },
      ]
    : [{ tabs: left, up: leftUp }];
}
