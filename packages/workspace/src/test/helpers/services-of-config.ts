import { pick } from "radashi";

import { notServedYetGroup } from "../../lib/workspace-host/not-served-yet";
import { type MainServices } from "../../lib/workspace-host/protocol";
import { type WorkspacePlaces } from "../../lib/workspace-places";
import { type WorkspaceConfig } from "../../types";

/**
 * A workspace config of what main answers, as a test stands in for main
 * with one: all of it but the start values, which main hands the host as
 * it starts it, and the web search, which the host makes itself.
 */
export type MainAsConfig = Omit<
  WorkspaceConfig,
  keyof WorkspacePlaces | "webSearch"
>;

/**
 * Main's services as `config` answers them: each function of the config
 * main serves, under the service the host reaches it through, and the
 * services beyond the config from `services`. A function `config` leaves
 * out answers that main has none, and a service beyond the config that
 * `services` leaves out answers that it is not served (`notServedYetGroup`).
 */
export function servicesOfConfig(
  config: Omit<MainAsConfig, "apps"> & Partial<Pick<MainAsConfig, "apps">>,
  services: Partial<MainServices> = {},
): MainServices {
  return {
    browser: config.browser,
    copier: notServedYetGroup("services.copier"),
    files: pick(config, [
      "driveNames",
      "ensureOutputFolderIcon",
      "macAppAccess",
    ]),
    hosted: pick(config, ["hostedLimiter"]),
    hostSetup: notServedYetGroup("services.hostSetup"),
    layoutMarks: notServedYetGroup("services.layoutMarks"),
    logs: notServedYetGroup("services.logs"),
    models: {
      ...pick(config, [
        "accountState",
        "claudeAccount",
        "getUser",
        "keyFiles",
        "planSignIns",
        "platformSearchRequest",
        "storedModelRoutes",
      ]),
    },
    personData: pick(config, [
      "approximateLocation",
      "bookmarks",
      "browserHasSiteData",
      "readBrowserSites",
      "readPersonHistory",
    ]),
    preferences: pick(config, ["appSettings"]),
    printing: config.printing ?? notServedYetGroup("services.printing"),
    processes: notServedYetGroup("services.processes"),
    shell: notServedYetGroup("services.shell"),
    signInPages:
      config.apps?.oauth?.pages ?? notServedYetGroup("services.signInPages"),
    tabHost: pick(config, ["guideStepOf", "pages", "tabs", "windowCamera"]),
    telemetry: pick(config, ["captureException", "reportUnseenError"]),
    trash: pick(config, ["putBackFromTrash", "trashItem", "trashItemUndoably"]),
    ...services,
  };
}
