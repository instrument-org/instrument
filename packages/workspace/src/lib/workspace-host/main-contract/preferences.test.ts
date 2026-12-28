import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { type AppSetting } from "../../app-settings";
import { createSnapshot } from "../../snapshot";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { preferencesStateOf } from "../main-state/preferences";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import {
  mainServicesOf,
  standInMain,
} from "../../../test/helpers/stand-in-main";
import { mainClientOver, mainLinkOver, servicesFromMain } from ".";
import { serveMain } from "./serve-main";
import { type HostServices, type MainState } from "../protocol";
import { NOOP_MODEL_CACHES } from "../../../test/helpers/noop-model-caches";
import { PERSON_NOT_READ } from "../../../test/helpers/person-allows";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/**
 * The services the host builds from `main`'s, served over a node
 * MessageChannel, with the host's copy of main's state.
 */
function hostServicesOf(main: HostServices) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveMain(mainServicesOf(main)),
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
  state.set(mainStateOf(main));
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
    state,
  };
}

describe("the person's settings and flags the host reaches through main", () => {
  it("answers the flags and may reads from main's state, following each change main pushes", () => {
    const flags = new Set<string>(["guides"]);
    let keepsHistory = false;
    let withoutSandbox = false;
    let country: string | undefined = "DE";
    const main = standInMain({
      preferences: {
        ...PERSON_NOT_READ,
        acceptLanguage: () => "de-DE,de;q=0.9",
        systemCountry: () => country,
        isFeatureOn: (feature) => flags.has(feature),
        mayKeepHistory: () => keepsHistory,
        programsWithoutSandbox: () => withoutSandbox,
      },
    });
    const { host, state } = hostServicesOf(main);

    expect(host.preferences.isFeatureOn?.("guides")).toBe(true);
    expect(host.preferences.isFeatureOn?.("other_computers")).toBe(false);
    expect(host.preferences.mayKeepHistory()).toBe(false);
    expect(host.preferences.programsWithoutSandbox?.()).toBe(false);
    expect(host.preferences.systemCountry?.()).toBe("DE");
    expect(host.preferences.acceptLanguage?.()).toBe("de-DE,de;q=0.9");

    flags.add("other_computers");
    keepsHistory = true;
    withoutSandbox = true;
    country = undefined;
    state.update(preferencesStateOf(main.preferences));

    expect(host.preferences.isFeatureOn?.("other_computers")).toBe(true);
    expect(host.preferences.mayKeepHistory()).toBe(true);
    expect(host.preferences.programsWithoutSandbox?.()).toBe(true);
    expect(host.preferences.systemCountry?.()).toBeUndefined();
  });

  it("answers a choice main leaves out as not read", () => {
    const { host } = hostServicesOf(standInMain());

    expect(host.preferences.isFeatureOn?.("guides")).toBe(false);
    expect(host.preferences.mayOfferFeedback()).toBe("not read");
    expect(host.preferences.mayShareActions()).toBe("not read");
    expect(host.preferences.mayKeepHistory()).toBe("not read");
    expect(host.preferences.programsWithoutSandbox?.()).toBe("not read");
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
      standInMain({
        preferences: {
          ...PERSON_NOT_READ,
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
