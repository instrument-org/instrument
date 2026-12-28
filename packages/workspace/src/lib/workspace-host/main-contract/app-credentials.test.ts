import { type OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { MessageChannel } from "node:worker_threads";
import { afterEach, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { servicesOfConfig } from "../../../test/helpers/services-of-config";
import {
  type KeyFileName,
  type WorkspaceAppsConfig,
  type WorkspaceConfig,
} from "../../../types";
import { type AppConnection } from "../../apps/connection";
import { createMemoryAppsConfig } from "../../apps/memory-config";
import { memoryOAuth } from "../../../test/helpers/memory-sign-in-pages";
import { type McpOAuthStore } from "../../apps/mcp/oauth-provider";
import { type OriginBound } from "../../apps/origin-bound";
import { storedConnections } from "../../apps/stored-connections";
import { loadAppKeys } from "../../apps/stored-keys";
import { loadAppSignIns } from "../../apps/stored-sign-ins";
import { createSnapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { type MainState } from "../protocol";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import { mainClientOver, mainLinkOver, serveMain, servicesFromMain } from ".";
import { createMockServices } from "../../../test/helpers/mock-services";
import { NOOP_MODEL_CACHES } from "../../../test/helpers/noop-model-caches";

const channels: MessageChannel[] = [];
afterEach(async () => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
  await loadAppKeys(undefined);
  await loadAppSignIns(undefined);
});

const ORIGIN = "https://notes.example";
const CONNECTED: AppConnection = { status: "connected", updatedAt: 1 };
const signedIn = {
  tokens: {
    origin: ORIGIN,
    value: {
      access_token: "at-1",
      refresh_token: "rt-1",
      token_type: "Bearer",
    },
  },
};

/**
 * The apps as the host has them, over a node MessageChannel from a main that
 * reads and writes the key files in `files`, as the host's launch reads them.
 */
async function launch({
  canSave = () => true,
  files,
  main = createMemoryAppsConfig(),
  mayWrite = Promise.resolve(),
  read = (name) => {
    const json = files[name];
    return json === undefined ? { kind: "none" } : { json, kind: "read" };
  },
}: {
  canSave?: () => boolean;
  files: Partial<Record<KeyFileName, string>>;
  main?: WorkspaceAppsConfig;
  /** What main waits for before each write. */
  mayWrite?: Promise<void>;
  read?: (
    name: KeyFileName,
  ) => { json: string; kind: "read" } | { kind: "none" };
}): Promise<WorkspaceAppsConfig> {
  // Only what main's state is read from, `apps`, `keyFiles` and
  // `captureException` are reached.
  const config = {
    apps: main,
    browser: getWorkspaceConfig().browser,
    captureException: () => undefined,
    keyFiles: {
      canSave: () => Promise.resolve(canSave()),
      read: async (name) => read(name),
      write: async (name, json) => {
        await mayWrite;
        if (canSave()) {
          files[name] = json;
        }
        return { saved: canSave() };
      },
    },
  } satisfies Partial<WorkspaceConfig> as unknown as WorkspaceConfig;
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveMain(servicesOfConfig(config)),
    channel.port2,
    {},
    { interceptors: [throwWireErrors] },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const state = createSnapshot<MainState>("Main's state");
  state.set(mainStateOf(config));
  const host = servicesFromMain({
    main: mainClientOver(mainLinkOver(client, () => undefined)),
    modelCaches: NOOP_MODEL_CACHES,
    start: {
      canAnswerTabAsks: false,
      hasCamera: false,
      hasPersonHistory: false,
      hasWindow: false,
      ...(main.oauth && { signInRelay: "https://api.example" }),
    },
    state,
  });
  await Promise.all([
    loadAppKeys(host.models.keyFiles),
    loadAppSignIns(host.models.keyFiles),
  ]);
  return host.apps;
}

const jsonOf = (json: string | undefined): unknown => JSON.parse(json ?? "{}");

it("keeps an app's keys apart from its others and from another app's, and those an earlier build saved", async () => {
  const files = {
    "app-credentials": JSON.stringify({
      credentials: {
        // Saved before dates were kept.
        notes: { origin: ORIGIN, value: "old" },
      },
    }),
  };
  const apps = await launch({ files });
  expect(await apps.getCredentials("notes")).toEqual([
    { origin: ORIGIN, value: "old" },
  ]);

  await apps.saveCredentials("notes-2", () => [
    { label: "API key", origin: ORIGIN, savedAt: 1, value: "one" },
    { label: "Key/secret", origin: ORIGIN, savedAt: 1, value: "two" },
  ]);
  await apps.saveCredentials("notes-2", () => [
    { label: "API key", origin: ORIGIN, savedAt: 2, value: "new" },
  ]);
  await apps.forget("notes");

  expect(jsonOf(files["app-credentials"])).toEqual({
    credentials: {
      "notes-2/API key": { origin: ORIGIN, savedAt: 2, value: "new" },
      "notes-2/Key/secret": { origin: ORIGIN, savedAt: 1, value: "two" },
    },
  });
  const [apiKey] = await apps.getCredentials("notes-2");
  expect(apiKey).toMatchObject({ label: "API key", value: "new" });
  expect(await apps.storedFor()).toEqual(["notes-2"]);
});

it("keeps a key and a sign-in it can't read until their app is disconnected", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  // As a later build might write them.
  const files: Partial<Record<KeyFileName, string>> = {
    "app-credentials": JSON.stringify({
      credentials: { notes: { origins: [ORIGIN], value: "k" } },
    }),
    "app-oauth": JSON.stringify({
      flows: { mail: "sealed-elsewhere", tasks: { ...signedIn, later: 1 } },
    }),
  };
  const apps = await launch({
    files,
    main: { ...createMemoryAppsConfig(), oauth: memoryOAuth() },
  });
  expect(await apps.getCredentials("notes")).toEqual([]);
  expect((await apps.storedFor()).toSorted()).toEqual([
    "mail",
    "notes",
    "tasks",
  ]);

  await apps.saveCredentials("other", () => [{ origin: ORIGIN, value: "o" }]);
  await apps.oauth?.store.saveTokens("tasks", signedIn.tokens);
  expect(jsonOf(files["app-credentials"])).toMatchObject({
    credentials: { notes: { origins: [ORIGIN], value: "k" } },
  });
  expect(jsonOf(files["app-oauth"])).toEqual({
    flows: {
      mail: "sealed-elsewhere",
      tasks: { ...signedIn, later: 1 },
    },
  });

  await apps.forget("notes");
  await apps.forget("mail");
  expect(await apps.storedFor()).toEqual(["other", "tasks"]);
  expect(files["app-credentials"]).not.toContain("origins");
  expect(files["app-oauth"]).not.toContain("sealed-elsewhere");
});

it("has every app signed in at the launch after one that couldn't read the file", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  const files = {
    "app-oauth": JSON.stringify({
      flows: { notes: signedIn, tasks: signedIn },
    }),
  };
  const before = files["app-oauth"];
  const main = { ...createMemoryAppsConfig(), oauth: memoryOAuth() };
  const busy = await launch({
    files,
    main,
    read: () => {
      throw new Error("EBUSY");
    },
  });
  // No answer, which reads as nobody's sign-in lost, and nothing is written.
  await expect(busy.oauth?.store.getTokens("notes")).rejects.toThrow(
    "Couldn’t read",
  );
  await expect(
    busy.oauth?.store.saveTokens("notes", signedIn.tokens),
  ).rejects.toThrow("Couldn’t read");
  // Nor is a removed app's key taken as gone (`forgetRemovedApps`).
  await expect(busy.storedFor()).rejects.toThrow("Couldn’t read");
  expect(files["app-oauth"]).toBe(before);

  const next = await launch({ files, main });
  expect(await next.oauth?.store.getTokens("notes")).toEqual(signedIn.tokens);
  expect(await next.oauth?.store.getTokens("tasks")).toEqual(signedIn.tokens);
});

it("leaves an app connected, and says so, where disconnecting it can't be saved", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  let hasKeyring = true;
  const files = {
    "app-credentials": JSON.stringify({
      credentials: { notes: { origin: ORIGIN, value: "k" } },
    }),
  };
  const main = { ...createMemoryAppsConfig(), oauth: memoryOAuth() };
  await storedConnections.change("notes", () => CONNECTED);
  const apps = await launch({ canSave: () => hasKeyring, files, main });
  hasKeyring = false;

  await expect(apps.forget("notes")).rejects.toThrow("keyring");

  expect(await apps.getCredentials("notes")).toHaveLength(1);
  expect(await apps.connections.get("notes")).toEqual(CONNECTED);
  // Nor is a new sign-in kept until quit.
  await expect(
    apps.oauth?.store.saveTokens("tasks", signedIn.tokens),
  ).rejects.toThrow("keyring");
  expect(await apps.oauth?.store.getTokens("tasks")).toBeUndefined();
  // One with nothing in a key file needs no keyring to disconnect.
  await storedConnections.change("site", () => CONNECTED);
  await apps.forget("site");
  expect(await apps.connections.get("site")).toBeUndefined();
});

it("keeps a refresh's tokens only over the ones it spent", async () => {
  const files = {
    "app-oauth": JSON.stringify({ flows: { notes: signedIn } }),
  };
  const apps = await launch({
    files,
    main: { ...createMemoryAppsConfig(), oauth: memoryOAuth() },
  });
  const store = apps.oauth?.store;
  const spent = signedIn.tokens.value;
  const refreshed = {
    origin: ORIGIN,
    value: {
      access_token: "at-2",
      refresh_token: "rt-2",
      token_type: "Bearer",
    },
  };

  expect(await store?.saveRefreshedTokens("notes", refreshed, spent)).toBe(
    true,
  );
  // A refusal of the tokens the refresh replaced leaves the new ones.
  await store?.clearTokens("notes", spent);
  expect(await store?.getTokens("notes")).toEqual(refreshed);

  // Disconnected while the next refresh is out.
  await apps.forget("notes");
  expect(
    await store?.saveRefreshedTokens("notes", signedIn.tokens, refreshed.value),
  ).toBe(false);
  expect(await store?.getTokens("notes")).toBeUndefined();
  expect(jsonOf(files["app-oauth"])).toEqual({ flows: {} });
});

it.each<{
  save: (
    store: McpOAuthStore | undefined,
    tokens: OriginBound<OAuthTokens>,
  ) => unknown;
  what: string;
}>([
  {
    save: (store, tokens) =>
      store?.saveRefreshedTokens("notes", tokens, signedIn.tokens.value),
    what: "a refresh",
  },
  // Saved only once main has said it can be.
  {
    save: (store, tokens) => store?.saveTokens("notes", tokens),
    what: "a sign-in",
  },
])(
  "has $what that finished just before the quit at the next launch",
  async ({ save }) => {
    const files = {
      "app-oauth": JSON.stringify({ flows: { notes: signedIn } }),
    };
    const main = { ...createMemoryAppsConfig(), oauth: memoryOAuth() };
    let letWrite = () => {};
    const mayWrite = new Promise<void>((resolve) => {
      letWrite = resolve;
    });
    const apps = await launch({ files, main, mayWrite });
    const tokens = {
      origin: ORIGIN,
      value: {
        access_token: "at-2",
        refresh_token: "rt-2",
        token_type: "Bearer",
      },
    };

    void save(apps.oauth?.store, tokens);
    const { quit } = hostClientInProcess({
      hasStarted: true,
      services: createMockServices({
        workspace: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
      }),
      workspaceConfig: getWorkspaceConfig(),
      // The quit's last stage reads no actor.
      workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    }).internal.control;
    const quitting = quit.disposeRecords();
    setImmediate(() => {
      letWrite();
    });
    await quitting;

    // Only what is on disk as the process goes is there for the next.
    const next = await launch({ files: { ...files }, main });
    expect(await next.oauth?.store.getTokens("notes")).toEqual(tokens);
  },
);

it("keeps nothing of a sign-in that ended as it was about to be saved", async () => {
  let isStill = true;
  const files = { "app-oauth": JSON.stringify({ flows: {} }) };
  const apps = await launch({
    // Disconnected while main is asked whether it can be saved.
    canSave: () => {
      isStill = false;
      return true;
    },
    files,
    main: { ...createMemoryAppsConfig(), oauth: memoryOAuth() },
  });

  await apps.oauth?.store.saveTokens("notes", signedIn.tokens, () => isStill);

  expect(await apps.oauth?.store.getTokens("notes")).toBeUndefined();
  expect(jsonOf(files["app-oauth"])).toEqual({ flows: {} });
});

it("uses a refresh's tokens where they couldn't be saved", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  let hasKeyring = true;
  const files = {
    "app-oauth": JSON.stringify({ flows: { notes: signedIn } }),
  };
  const apps = await launch({
    canSave: () => hasKeyring,
    files,
    main: { ...createMemoryAppsConfig(), oauth: memoryOAuth() },
  });
  hasKeyring = false;
  const refreshed = {
    origin: ORIGIN,
    value: { access_token: "at-2", token_type: "Bearer" },
  };

  await apps.oauth?.store.saveRefreshedTokens(
    "notes",
    refreshed,
    signedIn.tokens.value,
  );
  expect(await apps.oauth?.store.getTokens("notes")).toEqual(refreshed);
});

it("reads a sign-in an earlier build had under way, and drops what it kept for it once its app is next written", async () => {
  const underWay = { codeVerifier: "verifier", state: "state" };
  const files = {
    "app-oauth": JSON.stringify({
      flows: {
        notes: { ...signedIn, ...underWay },
        tasks: { ...signedIn, ...underWay },
      },
    }),
  };
  const apps = await launch({
    files,
    main: { ...createMemoryAppsConfig(), oauth: memoryOAuth() },
  });
  const store = apps.oauth?.store;
  expect(await store?.getTokens("notes")).toEqual(signedIn.tokens);

  await store?.saveTokens("notes", signedIn.tokens);

  expect(jsonOf(files["app-oauth"])).toEqual({
    flows: { notes: signedIn, tasks: { ...signedIn, ...underWay } },
  });
  await store?.clearTokens("tasks");
  expect(jsonOf(files["app-oauth"])).toEqual({
    flows: { notes: signedIn, tasks: {} },
  });
});

it("sends a sign-in through the relay main names, and has none where main names none", async () => {
  const { oauth } = await launch({
    files: {},
    main: { ...createMemoryAppsConfig(), oauth: memoryOAuth() },
  });
  expect(oauth?.relayRedirectUrl("outlook")).toBe(
    "https://api.example/oauth/outlook/callback",
  );
  expect(oauth?.relayTokenUrl("outlook")).toBe(
    "https://api.example/oauth/outlook/token",
  );

  expect((await launch({ files: {} })).oauth).toBeUndefined();
});
