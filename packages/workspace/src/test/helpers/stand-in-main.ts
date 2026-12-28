import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { notServedYetGroup } from "../../lib/workspace-host/not-served-yet";
import {
  type HostServices,
  type MainServices,
} from "../../lib/workspace-host/protocol";
import { servicesOf } from "../../lib/workspace-services";
import { unavailableWebSearchClient } from "../../schemas/web-search";
import { NO_MODELS } from "./no-models";
import { PERSON_NOT_READ } from "./person-allows";
import { createStubBrowserConfig } from "./stub-browser-config";
import { STUB_TRASH } from "./stub-trash";

/**
 * What a test has main's side of the host answer with: the services of a
 * main with no window, account or person behind it, each area in `given` in
 * place of its own.
 */
export function standInMain({
  telemetry,
  ...given
}: Partial<HostServices> = {}): HostServices {
  return {
    ...servicesOf({
      apps: createMemoryAppsConfig(),
      browser: createStubBrowserConfig(),
      hosted: { webSearch: unavailableWebSearchClient },
      models: NO_MODELS,
      preferences: PERSON_NOT_READ,
      trash: STUB_TRASH,
      ...given,
    }),
    telemetry: telemetry ?? { captureException: () => undefined },
  };
}

/**
 * Main's services with `main`'s functions behind their rows, each one it
 * leaves out served by none. The services beyond what the workspace runs on
 * are `services`, each not given answering that main does not serve it.
 */
export function mainServicesOf(
  main: HostServices,
  services: Partial<MainServices> = {},
): MainServices {
  const { apps, printing, ...areas } = main;
  return {
    ...areas,
    copier: notServedYetGroup("services.copier"),
    hostSetup: notServedYetGroup("services.hostSetup"),
    layoutMarks: notServedYetGroup("services.layoutMarks"),
    logs: notServedYetGroup("services.logs"),
    printing: printing ?? notServedYetGroup("services.printing"),
    processes: notServedYetGroup("services.processes"),
    shell: notServedYetGroup("services.shell"),
    signInPages: apps.oauth?.pages ?? notServedYetGroup("services.signInPages"),
    ...services,
  };
}
