import { type WindowTab } from "@/shared/window/window-tab";
import { type ChatId } from "@instrument-org/workspace/client";

import { useAppsBySlug } from "./apps-by-slug";
import { useComputerVolumes, useKnownICloudApps } from "./computer-volumes";
import { pageTabTitle } from "@/shared/window/file-tabs";
import { useProjectsById } from "./projects-by-id";
import { type ScreenNames, screenIdentity } from "./screen-presentation";
import { useTaskTitles } from "./task-titles";

/**
 * What a tab is called, in the strip, the sidebar, the chips, History and the
 * agent's window list alike: a page's title (`pageTabTitle`), or what a
 * screen's address stands on.
 */
export function tabTitle(tab: WindowTab, names: ScreenNames): string {
  return tab.kind === "page"
    ? pageTabTitle(tab)
    : screenIdentity(tab.href, names).title;
}

/** The names a tab's address alone can't say, but the titles files give themselves (`useFileTabTitles`). */
export function useTabNames(chatTitles: Map<ChatId, string>) {
  const appsBySlug = useAppsBySlug();
  const taskTitles = useTaskTitles();
  const volumes = useComputerVolumes();
  const iCloudApps = useKnownICloudApps();
  const projects = useProjectsById();
  return {
    appsBySlug,
    chatTitles,
    iCloudApps,
    projects,
    taskTitles,
    ...(volumes ? { volumes } : {}),
  } satisfies ScreenNames;
}

/** A tab's title as its group's row would show it. */
export function useTabTitle(chatTitles: Map<ChatId, string>) {
  const names = useTabNames(chatTitles);
  return (tab: WindowTab) => tabTitle(tab, names);
}
