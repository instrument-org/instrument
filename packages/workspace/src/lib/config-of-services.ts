import { type WorkspaceConfig } from "../types";
import { type TelemetryService } from "./workspace-host/protocol";
import { type WorkspacePlaces } from "./workspace-places";
import { type WorkspaceAreas } from "./workspace-services";

/** Each member of the services, and where errors go, as a config has them. */
export function servicesAsConfig({
  telemetry,
  services: { apps, browser, printing, ...groups },
}: {
  telemetry: TelemetryService;
  services: WorkspaceAreas;
}): Omit<WorkspaceConfig, keyof WorkspacePlaces> {
  return {
    ...telemetry,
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
