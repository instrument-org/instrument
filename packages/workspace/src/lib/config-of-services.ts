import { type WorkspaceConfig } from "../types";
import { type WorkspacePlaces } from "./workspace-places";
import { type WorkspaceAreas } from "./workspace-services";

/** What a config has besides the places and the services: what the whole process does alike. */
export type ProcessWide = Pick<
  WorkspaceConfig,
  "captureException" | "programsWithoutSandbox" | "reportUnseenError"
>;

/** The config of a process on `places`, each member the services' own. */
export function workspaceConfigOf({
  places,
  ...given
}: {
  places: WorkspacePlaces;
  processWide: ProcessWide;
  services: WorkspaceAreas;
}): WorkspaceConfig {
  return { ...places, ...servicesAsConfig(given) };
}

/** Each member of the services, and what the whole process does alike, as a config has them. */
export function servicesAsConfig({
  processWide,
  services: { apps, browser, printing, ...groups },
}: {
  processWide: ProcessWide;
  services: WorkspaceAreas;
}): Omit<WorkspaceConfig, keyof WorkspacePlaces> {
  return {
    ...processWide,
    ...groups.files,
    ...groups.hosted,
    ...groups.models,
    ...groups.personData,
    ...groups.preferences,
    ...groups.tabHost,
    ...groups.trash,
    apps,
    appUse: apps.appUse,
    browser,
    macIconStyle: apps.macIconStyle,
    printing,
  };
}
