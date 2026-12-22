import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { type WorkspaceConfig } from "../../../types";
import { type AppSetting } from "../../app-settings";
import { createMemoryAppsConfig } from "../../apps/memory-config";
import { createSnapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { overPort, serveOnPort } from "../link";
import { type MainState, mainStateOf } from "../main-state";
import { preferencesStateOf } from "../main-state/preferences";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import { configFromMain, mainLinkOver, serveConfigAsMain } from ".";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/**
 * The workspace config the host builds from main's `config`, served over a
 * node MessageChannel, with the host's copy of main's state.
 */
function hostConfigOf(config: WorkspaceConfig) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveConfigAsMain(config),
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
  const host = configFromMain({
    main: mainLinkOver(client, () => undefined),
    start: {
      canAnswerTabAsks: false,
      hasCamera: false,
      hasPersonHistory: false,
      hasWindow: false,
    },
    state,
  });
  return { host, state };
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
    const flags = new Set<string>(["run_cards"]);
    let keepsHistory = false;
    const main = mainConfig({
      isFeatureOn: (feature) => flags.has(feature),
      mayKeepHistory: () => keepsHistory,
      mayScheduleChats: () => flags.has("scheduled_chats"),
      programsWithoutSandbox: true,
    });
    const { host, state } = hostConfigOf(main);

    expect(host.isFeatureOn?.("run_cards")).toBe(true);
    expect(host.isFeatureOn?.("other_computers")).toBe(false);
    expect(host.mayKeepHistory?.()).toBe(false);
    expect(host.mayScheduleChats?.()).toBe(false);
    expect(host.programsWithoutSandbox).toBe(true);

    flags.add("other_computers");
    flags.add("scheduled_chats");
    keepsHistory = true;
    state.update(preferencesStateOf(main));

    expect(host.isFeatureOn?.("other_computers")).toBe(true);
    expect(host.mayKeepHistory?.()).toBe(true);
    expect(host.mayScheduleChats?.()).toBe(true);
  });

  it("answers what main's config leaves out as the workspace reads it absent", () => {
    const { host } = hostConfigOf(mainConfig({}));

    expect(host.isFeatureOn?.("guides")).toBe(false);
    expect(host.mayOfferFeedback?.()).toBe(true);
    expect(host.mayScheduleChats?.()).toBe(false);
    expect(host.mayShareActions?.()).toBe(true);
    expect(host.maySuggestNextMessage?.()).toBe(true);
    expect(host.mayKeepHistory?.()).toBe(true);
    expect(host.programsWithoutSandbox).toBe(false);
    expect(host.appSettings).toBeUndefined();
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
    const { host } = hostConfigOf(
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

    expect(await host.appSettings?.list()).toEqual([zoom]);
    await host.appSettings?.set("zoom", "1.5");
    expect(set).toEqual([["zoom", "1.5"]]);
    await expect(host.appSettings?.set("theme", "dark")).rejects.toThrow(
      "There is no setting theme.",
    );
  });
});
