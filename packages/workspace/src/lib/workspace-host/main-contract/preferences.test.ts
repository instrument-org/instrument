import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { type WorkspaceConfig } from "../../../types";
import { type AppSetting } from "../../app-settings";
import { createMemoryAppsConfig } from "../../apps/memory-config";
import { createSnapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { preferencesStateOf } from "../main-state/preferences";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import { servicesOfConfig } from "../../../test/helpers/services-of-config";
import {
  mainClientOver,
  mainLinkOver,
  processWideFromMain,
  serveMain,
  servicesFromMain,
} from ".";
import { type MainState } from "../protocol";
import { NOOP_MODEL_CACHES } from "../../../test/helpers/noop-model-caches";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/**
 * The services the host builds from main's `config`, served over a
 * node MessageChannel, with the host's copy of main's state.
 */
function hostServicesOf(config: WorkspaceConfig) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveMain(servicesOfConfig(config)),
    channel.port2,
    {},
    {
      interceptors: [throwWireErrors],
    },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const state = createSnapshot<MainState>("Main's state");
  state.set(mainStateOf(config));
  const parts = {
    main: mainClientOver(mainLinkOver(client, () => undefined)),
    start: {
      canAnswerTabAsks: false,
      hasCamera: false,
      hasPersonHistory: false,
      hasWindow: false,
    },
    state,
  };
  return {
    host: servicesFromMain({ ...parts, modelCaches: NOOP_MODEL_CACHES }),
    processWide: processWideFromMain(parts),
    state,
  };
}

/** Main's config, as much of it as these tests reach. */
function mainConfig(preferences: Partial<WorkspaceConfig>) {
  // Only what main's state is read from, the settings and
  // `captureException` are reached.
  return {
    apps: createMemoryAppsConfig(),
    browser: getWorkspaceConfig().browser,
    captureException: () => undefined,
    ...preferences,
  } satisfies Partial<WorkspaceConfig> as WorkspaceConfig;
}

describe("the person's settings and flags the host reaches through main", () => {
  it("answers the flags and may reads from main's state, following each change main pushes", () => {
    const flags = new Set<string>(["guides"]);
    let keepsHistory = false;
    let withoutSandbox = false;
    const main = mainConfig({
      isFeatureOn: (feature) => flags.has(feature),
      mayKeepHistory: () => keepsHistory,
      programsWithoutSandbox: () => withoutSandbox,
    });
    const { host, processWide, state } = hostServicesOf(main);

    expect(host.preferences.isFeatureOn?.("guides")).toBe(true);
    expect(host.preferences.isFeatureOn?.("other_computers")).toBe(false);
    expect(host.preferences.mayKeepHistory?.()).toBe(false);
    expect(processWide.programsWithoutSandbox?.()).toBe(false);

    flags.add("other_computers");
    keepsHistory = true;
    withoutSandbox = true;
    state.update(preferencesStateOf(main));

    expect(host.preferences.isFeatureOn?.("other_computers")).toBe(true);
    expect(host.preferences.mayKeepHistory?.()).toBe(true);
    expect(processWide.programsWithoutSandbox?.()).toBe(true);
  });

  it("answers a choice main's config leaves out as not read", () => {
    const { host, processWide } = hostServicesOf(mainConfig({}));

    expect(host.preferences.isFeatureOn?.("guides")).toBe(false);
    expect(host.preferences.mayOfferFeedback?.()).toBe("not read");
    expect(host.preferences.mayShareActions?.()).toBe("not read");
    expect(host.preferences.mayKeepHistory?.()).toBe("not read");
    expect(processWide.programsWithoutSandbox?.()).toBe("not read");
    expect(host.preferences.appSettings).toBeUndefined();
  });

  it("lists and sets the app's settings in main, and a refusal reaches the host in its words", async () => {
    const zoom: AppSetting = {
      changeable: true,
      detail: "How large pages show.",
      id: "zoom",
      title: "Zoom",
      value: { label: "100%", value: "1" },
    };
    const set: [string, string][] = [];
    const { host } = hostServicesOf(
      mainConfig({
        appSettings: {
          list: () => Promise.resolve([zoom]),
          set: (id, value) => {
            if (id !== "zoom") {
              return Promise.reject(new Error(`There is no setting ${id}.`));
            }
            set.push([id, value]);
            return Promise.resolve();
          },
        },
      }),
    );

    expect(await host.preferences.appSettings?.list()).toEqual([zoom]);
    await host.preferences.appSettings?.set("zoom", "1.5");
    expect(set).toEqual([["zoom", "1.5"]]);
    await expect(
      host.preferences.appSettings?.set("theme", "dark"),
    ).rejects.toThrow("There is no setting theme.");
  });
});
