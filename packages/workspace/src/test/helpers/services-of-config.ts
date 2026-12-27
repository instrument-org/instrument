import { pick } from "radashi";

import { modelsStateOf } from "../../lib/workspace-host/main-state/models";
import { notServedYetGroup } from "../../lib/workspace-host/not-served-yet";
import {
  type MainServices,
  type StartValues,
} from "../../lib/workspace-host/protocol";
import { type WorkspaceInput } from "../../lib/workspace";

/**
 * A workspace config of what main answers, as a test stands in for main
 * with one: all of it but the start values, which main hands the host as
 * it starts it, and the web search, which the host makes itself.
 */
export type MainAsConfig = Omit<
  WorkspaceInput,
  keyof StartValues | "webSearch"
>;

/**
 * Main's services as `config` answers them: each function of the config
 * main serves, under the service the host reaches it through, and the
 * services beyond the config from `services`. A function `config` leaves
 * out answers that main has none, and a service beyond the config that
 * `services` leaves out answers that it is not served (`notServedYetGroup`).
 * Main's connections are read from `config`'s where it gives no
 * `mainConnections`.
 */
export function servicesOfConfig(
  config: Omit<MainAsConfig, "apps"> & Partial<Pick<MainAsConfig, "apps">>,
  services: Partial<MainServices> = {},
): MainServices {
  return {
    browser: config.browser,
    copier: notServedYetGroup("services.copier"),
    drafts: pick(config, ["draftReleased", "draftSent"]),
    files: pick(config, [
      "driveNames",
      "ensureOutputFolderIcon",
      "macAppAccess",
    ]),
    hosted: pick(config, ["hostedLimiter", "noteHostedRefusal"]),
    hostSetup: notServedYetGroup("services.hostSetup"),
    layoutMarks: notServedYetGroup("services.layoutMarks"),
    logs: notServedYetGroup("services.logs"),
    models: {
      // Read from the config's own connections where it gives none, as
      // main reads its own.
      mainConnections: () => Promise.resolve(modelsStateOf(config)),
      ...pick(config, [
        "accountState",
        "claudeAccount",
        "forgetMediaModelsOf",
        "getUser",
        "imageModelURI",
        "keyFiles",
        "mainConnections",
        "noteConnections",
        "noteSignedOut",
        "planSignIns",
        "platformSearchRequest",
        "storedDefaultModel",
        "storedModelRoutes",
        "videoModelURI",
      ]),
    },
    personData: pick(config, [
      "approximateLocation",
      "browserHasSiteData",
      "lookUpSentLinkTitles",
      "readBrowserSites",
      "readPersonHistory",
    ]),
    preferences: pick(config, ["appSettings"]),
    printing: config.printing ?? notServedYetGroup("services.printing"),
    processes: notServedYetGroup("services.processes"),
    shell: notServedYetGroup("services.shell"),
    signInPages:
      config.apps?.oauth?.pages ?? notServedYetGroup("services.signInPages"),
    tabHost: pick(config, [
      "answerTabAsk",
      "guideStepOf",
      "tablessPages",
      "windowCamera",
    ]),
    telemetry: pick(config, [
      "captureException",
      "reportPlatformRefusal",
      "reportUnseenError",
    ]),
    trash: pick(config, ["putBackFromTrash", "trashItem", "trashItemUndoably"]),
    ...services,
  };
}
