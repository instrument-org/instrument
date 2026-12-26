import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { type WorkspaceAppsConfig, type WorkspaceConfig } from "../../../types";
import { type AppConnection } from "../../apps/connection";
import { createMemoryAppsConfig } from "../../apps/memory-config";
import { type McpOAuthStore } from "../../apps/mcp/oauth-provider";
import { createSnapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import { servicesOfConfig } from "../../../test/helpers/services-of-config";
import { configFromMain, mainClientOver, mainLinkOver, serveMain } from ".";
import { type MainState } from "../protocol";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** The workspace config the host builds from `config`, served by main over a node MessageChannel. */
function hostConfigOf(config: WorkspaceConfig) {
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
  return configFromMain({
    main: mainClientOver(mainLinkOver(client, () => undefined)),
    start: {
      canAnswerTabAsks: false,
      hasCamera: false,
      hasPersonHistory: false,
      hasWindow: false,
    },
    state,
  });
}

/** An OAuth store kept in memory, as main's encrypted one keeps it on disk. */
function memoryOAuthStore(): McpOAuthStore {
  const kept = new Map<string, unknown>();
  const get = <T>(key: string) => Promise.resolve(kept.get(key) as T);
  const set = (key: string, value: unknown) => {
    kept.set(key, value);
    return Promise.resolve();
  };
  const clear = (...keys: string[]) => {
    for (const key of keys) {
      kept.delete(key);
    }
    return Promise.resolve();
  };
  return {
    clearClientInformation: (slug) => clear(`${slug}.client`),
    clearTokens: (slug) => clear(`${slug}.tokens`),
    clearTransient: (slug) => clear(`${slug}.verifier`, `${slug}.state`),
    getClientInformation: (slug) => get(`${slug}.client`),
    getCodeVerifier: (slug) => get(`${slug}.verifier`),
    getState: (slug) => get(`${slug}.state`),
    getTokens: (slug) => get(`${slug}.tokens`),
    saveClientInformation: (slug, info) => set(`${slug}.client`, info),
    saveCodeVerifier: (slug, verifier) => set(`${slug}.verifier`, verifier),
    saveState: (slug, state) => set(`${slug}.state`, state),
    saveTokens: (slug, tokens) => set(`${slug}.tokens`, tokens),
  };
}

/** Main's config, as much of it as these tests reach. */
function mainConfig(apps: WorkspaceAppsConfig) {
  // Only what main's state is read from, `apps` and `captureException`
  // are reached.
  const config: Partial<WorkspaceConfig> = {
    apps,
    browser: getWorkspaceConfig().browser,
    captureException: () => undefined,
  };
  return config as WorkspaceConfig;
}

describe("the apps' credentials the host reaches through main", () => {
  it("keeps a sign-in's tokens, client and flow in main's store, over a port", async () => {
    const store = memoryOAuthStore();
    let port = 49200;
    const { apps } = hostConfigOf(
      mainConfig({
        ...createMemoryAppsConfig(),
        oauth: {
          redirectUrl: () => `http://127.0.0.1:${port}/auth/callback/app`,
          relayRedirectUrl: (service) =>
            `https://api.example/oauth/${service}/callback`,
          relayTokenUrl: (service) =>
            `https://api.example/oauth/${service}/token`,
          store,
        },
      }),
    );
    const oauth = apps.oauth;
    if (!oauth) {
      throw new Error("The host has no OAuth sign-ins");
    }
    const tokens = {
      origin: "https://mcp.example",
      value: { access_token: "secret", token_type: "Bearer" },
    };

    await oauth.store.saveTokens("notes", tokens);
    await oauth.store.saveCodeVerifier("notes", "verifier");
    await oauth.store.saveState("notes", "state");
    await oauth.store.clearTransient("notes");

    expect(await oauth.store.getTokens("notes")).toEqual(tokens);
    expect(await store.getTokens("notes")).toEqual(tokens);
    expect(await oauth.store.getCodeVerifier("notes")).toBeUndefined();
    expect(await oauth.store.getState("notes")).toBeUndefined();
    await oauth.store.clearTokens("notes");
    expect(await store.getTokens("notes")).toBeUndefined();

    // The addresses are read from the host's copy of main's state, which
    // main pushes a new port to; the host never calls main for them.
    port = 49201;
    expect(oauth.redirectUrl()).toBe(
      "http://127.0.0.1:49200/auth/callback/app",
    );
    expect(oauth.relayRedirectUrl("outlook")).toBe(
      "https://api.example/oauth/outlook/callback",
    );
    expect(oauth.relayTokenUrl("$&outlook")).toBe(
      "https://api.example/oauth/$&outlook/token",
    );
  });

  it("keeps connections and keys in main, and leaves out OAuth where main keeps no sign-ins", async () => {
    const main = createMemoryAppsConfig({
      credentials: { notes: { origin: "https://notes.example", value: "k" } },
    });
    const { apps } = hostConfigOf(mainConfig(main));

    const connected: AppConnection = { status: "connected", updatedAt: 1 };
    await apps.connections.set("notes", connected);

    expect(await main.connections.get("notes")).toEqual(connected);
    expect(await apps.connections.list()).toEqual({
      notes: connected,
    });
    expect(await apps.getCredentials("notes")).toEqual([
      { origin: "https://notes.example", value: "k" },
    ]);
    expect(await apps.storedFor()).toEqual(["notes"]);
    await apps.forget("notes");
    expect(await apps.getCredentials("notes")).toEqual([]);
    expect(await apps.connections.get("notes")).toBeUndefined();
    expect(apps.oauth).toBeUndefined();
  });
});
