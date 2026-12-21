import { type WindowTab } from "@/shared/window/window-tab";
import { draftsAtom } from "@/client/drafts/store";
import { type ChatId } from "@instrument-org/workspace/client";
import { useAtomValue } from "jotai";

import { useAppsBySlug } from "./apps-by-slug";
import { draftTitle } from "./chats";
import { useComputerVolumes, useKnownICloudApps } from "./computer-volumes";
import { useFileTabTitles } from "./file-tab-titles";
import { leadTabOf, type RowSides, rowSidesOf } from "./group-leads";
import { sidebarRowOrderAtom } from "./held-chord-hints";
import { useProjectsById } from "./projects-by-id";
import { inSidebarOrder, type TabGroup, useOpenGroups } from "./tab-groups";
import { chatOfTab, draftOfTab, isHomeTab } from "@/shared/window/tab-model";
import { tabTitle } from "./tab-title";
import { useTaskTitles } from "./task-titles";
import { useWindowTabs } from "./window-tabs";

/** One of this window's tab groups as a list of them shows it. */
export interface OpenGroupRow {
  /** The chat it goes by, where it holds one. */
  chat: ChatId | undefined;
  entry: TabGroup;
  /** Whether it is new tabs nobody has written in and nothing else. */
  isBlank: boolean;
  /** Whether another open window has it, not this one (`elsewhere`). */
  isElsewhere: boolean;
  /** The tab it goes by (`leadTabOf`). */
  lead: WindowTab;
  /** What it is found by: its row's title, or the words of a new chat not sent yet, which its row says in place of "New Tab" (a project's page, under the project's name). */
  name: string;
  sides: RowSides;
  /** Its row's title. */
  title: string;
}

/**
 * This window's tab groups as the sidebar's rows have them: the ones the
 * sidebar shows, in its order (pinned ones first while no sidebar shows
 * any), then the ones folded away in a well. A group whose tabs are not in
 * yet is left out. With `elsewhere`, the groups the other open windows have
 * come after them, in the order main lists them.
 */
export function useOpenGroupRows({
  chatTitles,
  elsewhere: withElsewhere = false,
  enabled,
}: {
  chatTitles: Map<ChatId, string>;
  elsewhere?: boolean;
  /** Whether the titles pages give themselves are read off the disk. */
  enabled: boolean;
}): OpenGroupRow[] {
  const { elsewhere, open } = useOpenGroups();
  const { groupOwn, layoutOf } = useWindowTabs();
  const drafts = useAtomValue(draftsAtom);
  const appsBySlug = useAppsBySlug();
  const taskTitles = useTaskTitles();
  const volumes = useComputerVolumes();
  const iCloudApps = useKnownICloudApps();
  const projects = useProjectsById();
  const rows = useAtomValue(sidebarRowOrderAtom);
  const shown =
    rows === undefined
      ? inSidebarOrder(open)
      : rows.flatMap(
          (group) => open.find((entry) => entry.group === group) ?? [],
        );
  const otherWindows = new Set(withElsewhere ? elsewhere : []);
  const listed = [
    ...shown,
    ...inSidebarOrder(open.filter((entry) => !shown.includes(entry))),
    ...otherWindows,
  ].flatMap((entry) => {
    const sides = rowSidesOf(layoutOf(entry.group));
    return sides
      ? [
          {
            entry,
            isElsewhere: otherWindows.has(entry),
            lead: leadTabOf(sides, groupOwn[entry.group]?.lead),
            sides,
          },
        ]
      : [];
  });
  const fileTitles = useFileTabTitles(
    enabled
      ? listed.map(({ lead }) => (lead.kind === "page" ? undefined : lead.href))
      : [],
  );
  return listed.map((row) => {
    const draft = draftOfTab(row.lead);
    const words = drafts.find((each) => each.id === draft)?.words.trim() ?? "";
    const title = tabTitle(row.lead, {
      appsBySlug,
      chatTitles,
      ...(fileTitles ? { fileTitles } : {}),
      projects,
      taskTitles,
      iCloudApps,
      ...(volumes ? { volumes } : {}),
    });
    return {
      ...row,
      chat: chatOfTab(row.lead),
      isBlank: row.sides.every((side) => side.tabs.every(isHomeTab)),
      name: words === "" ? title : draftTitle(words),
      title,
    };
  });
}
