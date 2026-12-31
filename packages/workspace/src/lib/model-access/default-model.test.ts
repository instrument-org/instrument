import { AIGatewayModel, AIGatewayModelURI } from "@instrument-org/ai-gateway";
import {
  AIProviderConfigIdSchema,
  OUR_MODELS,
  WORKSPACE_MACHINE_ENTRIES,
} from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type ActionInput } from "../actions/schema";
import { loadModelPicks, modelPicks } from "../settings/model-picks";
import {
  modelPickIn,
  modelPickKey,
  settingsStore,
} from "../settings/settings-store";
import { closeHeldStores } from "../synced-store/held-stores";
import { workspacePlaces } from "../workspace-places";
import {
  effectiveDefaultModelURI,
  endDefaultModelStandIn,
  isDefaultModelChosen,
  saveDefaultModelAsPerson,
  setAccountDefaultModel,
  setDefaultModel,
  storedDefaultModelURI,
} from "./default-model";
import { usePlaces } from "../../test/helpers/use-places";
import { NO_MODELS } from "../../test/helpers/no-models";
import { type ModelAccess } from "./model-access";

const state = vi.hoisted(() => ({
  connected: [] as string[],
  disabled: [] as string[],
  failing: [] as string[],
  /** The account as the last billing status read gave it. */
  lastRead: undefined as { state: string; tier: string } | undefined,
  log: [] as object[],
  /** What a billing status read answers now: "offline" for no answer. */
  reads: undefined as string | undefined,
  token: undefined as string | undefined,
}));

vi.mock(import("../actions/log"), async (importOriginal) => ({
  ...(await importOriginal()),
  recordAction: (action: ActionInput) => {
    state.log.push(action);
    return true;
  },
}));
vi.mock(import("../actions/model-words"), () => ({
  modelWords: (uri: string) => uri,
}));
vi.mock(
  import("@instrument-org/ai-gateway/electron"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    fetchModelResultsForProviders: ((configs: { type: string }[]) =>
      Promise.resolve(
        configs.map((config) =>
          state.failing.includes(config.type)
            ? { error: { config, message: "unreachable" }, ok: false }
            : {
                ok: true,
                value: [auto, gpt, keyModel].filter(
                  ({ params }) => params.provider === config.type,
                ),
              },
        ),
      )) as never,
  }),
);

function model(
  provider: "chatgpt-account" | "instrument" | "openrouter",
  canonicalId: string,
) {
  const author = provider === "instrument" ? OUR_MODELS.author : "openai";
  const params = {
    provider,
    providerConfigId: AIProviderConfigIdSchema.parse(provider),
  };
  return AIGatewayModel.Schema.parse({
    author,
    canonicalId,
    features: [],
    name: canonicalId,
    params,
    providerId: `${author}/${canonicalId}`,
    providerName: provider,
    tags: ["default"],
    uri: AIGatewayModelURI.fromModel({
      author,
      canonicalId: AIGatewayModel.CanonicalIdSchema.parse(canonicalId),
      params,
    }),
  });
}

const auto = model("instrument", "auto");
const gpt = model("chatgpt-account", "gpt-5.5-sol");
const keyModel = model("openrouter", "gpt-5.5");

/** Signs in to Instrument on an account in `accountState`, or one whose state can't be read. */
function signIn(accountState: string | undefined) {
  state.token = "token";
  state.reads = accountState ?? "offline";
}

/** A billing status read for this sign-in that found the account in `accountState`. */
function recordHostedFeatures(_features: object, account: { state: string }) {
  state.lastRead = { tier: "free", ...account };
}

/** A default as it stands, chosen by the app or the person. */
async function defaultSetBy(by: "app" | "person", uri: string = auto.uri) {
  await (by === "app"
    ? modelPicks().change("chat-model", () => ({ app: { model: uri } }))
    : modelPicks().pick("chat-model", { by, model: uri }));
}

/** The model kept as the default. */
const defaultURI = () => modelPicks().inUse("chat-model")?.model;

/** What the workspace says somebody chose on this computer. */
const inWorkspace = async () =>
  modelPickIn(
    await settingsStore(),
    modelPickKey("chat-model", workspacePlaces().deviceId),
  );

/**
 * ChatGPT signed in and checked, which makes its model the default where
 * nothing is chosen (`connectAccount`).
 */
async function connectChatGPT() {
  state.connected.push("chatgpt-account");
  if (!(await isDefaultModelChosen(access, "connecting"))) {
    await setAccountDefaultModel(access, { provider: "chatgpt" });
  }
}

const access: ModelAccess = {
  ...NO_MODELS,
  accountState: {
    lastRead: () => (state.token ? state.lastRead : undefined),
    read: () =>
      Promise.resolve(
        state.token
          ? state.reads === "offline"
            ? undefined
            : state.reads
          : "signed-out",
      ),
  },
  disabledProviderConfigIds: () => new Set(state.disabled),
  // Instrument's models are listed for any account signed in, as the API
  // lists them, whether or not it can run them.
  getAIProviderConfigs: () =>
    [...(state.token ? ["instrument"] : []), ...state.connected]
      .filter((type) => !state.disabled.includes(type))
      .map((type) => ({ cacheIdentifier: type, id: type, type })) as never,
};

const dir = withTempDir("default-model");
beforeEach(async () => {
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(path.join(dir.path, "workspace")),
    userDataDir: AbsolutePathSchema.parse(path.join(dir.path, "user-data")),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(dir.path, "machine"),
    ),
  });
  state.connected = [];
  state.disabled = [];
  state.failing = [];
  state.lastRead = undefined;
  state.log = [];
  state.reads = undefined;
  state.token = undefined;
  await loadModelPicks(workspacePlaces());
});
afterEach(async () => {
  modelPicks().stop();
  await closeHeldStores();
});

describe("a default the app sets that isn't saved", () => {
  it("is neither the default, nor named to the sign-in, nor in the history", async () => {
    state.connected = ["chatgpt-account"];
    // Nothing can be written in either folder: a file is where each is.
    fs.writeFileSync(workspacePlaces().rootDir, "");
    fs.writeFileSync(workspacePlaces().workspaceMachineDir, "");
    for (const isFound of [true, false]) {
      await expect(
        setAccountDefaultModel(access, { isFound, provider: "chatgpt" }),
      ).resolves.toBeUndefined();
    }
    expect(defaultURI()).toBeUndefined();
    expect(state.log).toEqual([]);
  });
});

describe("setDefaultModel after an Instrument sign-in", () => {
  it.each(["active", "limit-reached"])(
    "makes Auto the default for an account whose state is %s",
    async (accountState) => {
      signIn(accountState);
      await setDefaultModel(access, { replacing: "nothing" });
      expect(defaultURI()).toBe(auto.uri);
    },
  );

  it("sets nothing for an account with no plan, so ChatGPT's model becomes the default once connected", async () => {
    signIn("plan-required");
    await setDefaultModel(access, { replacing: "nothing" });
    expect(defaultURI()).toBeUndefined();

    await connectChatGPT();
    expect(defaultURI()).toBe(gpt.uri);
  });

  it("sets nothing while the account's state can't be read", async () => {
    signIn(undefined);
    await setDefaultModel(access, { replacing: "nothing" });
    expect(defaultURI()).toBeUndefined();
  });
});

describe("a default on Instrument's models when another connection is there", () => {
  const ways = [
    { connect: connectChatGPT, to: gpt.uri, way: "ChatGPT connecting" },
    {
      connect: async () => {
        state.connected.push("openrouter");
        await setDefaultModel(access, { replacing: "nothing" });
      },
      to: keyModel.uri,
      way: "a key added, or a launch",
    },
  ];

  it.each(ways)(
    "gives way to $way when the app set it and the account can't run it",
    async ({ connect, to }) => {
      signIn("plan-required");
      await defaultSetBy("app");
      await connect();
      expect(defaultURI()).toBe(to);
      expect(state.log.at(-1)).toEqual({
        by: "app",
        kind: "setting",
        name: "Default model",
        value: to,
      });
    },
  );

  it.each(ways)(
    "stays through $way when the person picked it",
    async ({ connect }) => {
      signIn("plan-required");
      await defaultSetBy("app", gpt.uri);
      await defaultSetBy("person");
      await connect();
      expect(defaultURI()).toBe(auto.uri);
    },
  );

  it.each(ways)(
    "stays through $way while the account's state can't be read",
    async ({ connect }) => {
      signIn(undefined);
      await defaultSetBy("app");
      await connect();
      expect(defaultURI()).toBe(auto.uri);
    },
  );

  it("stays when the app set it and the account runs it", async () => {
    signIn("active");
    await defaultSetBy("app");
    await connectChatGPT();
    expect(defaultURI()).toBe(auto.uri);
  });

  it("stays when nobody can say who set it", async () => {
    signIn("plan-required");
    await modelPicks().pick("chat-model", { by: "unknown", model: auto.uri });
    await connectChatGPT();
    expect(defaultURI()).toBe(auto.uri);
  });
});

describe("effectiveDefaultModelURI with the chosen model's connection turned off", () => {
  it.each([
    { accountState: "plan-required", connected: ["openrouter"], to: keyModel },
    { accountState: "active", connected: ["openrouter"], to: auto },
    { accountState: undefined, connected: ["openrouter"], to: auto },
    { accountState: "plan-required", connected: [], to: auto },
  ])(
    "falls back to $to.name for an account last read as $accountState beside $connected",
    async ({ accountState, connected, to }) => {
      state.token = `token-${String(accountState)}`;
      if (accountState) {
        recordHostedFeatures({}, { state: accountState });
      }
      state.connected = connected;
      await defaultSetBy("person", gpt.uri);
      state.disabled = ["chatgpt-account"];
      expect(await effectiveDefaultModelURI(access)).toBe(to.uri);
    },
  );

  it("comes back once its connection is on again, though a chat was sent on the fallback", async () => {
    state.token = "token-stand-in";
    recordHostedFeatures({}, { state: "plan-required" });
    state.connected = ["openrouter"];
    await defaultSetBy("person", gpt.uri);
    state.disabled = ["chatgpt-account"];
    const fallback = await effectiveDefaultModelURI(access);
    expect(fallback).toBe(keyModel.uri);
    await saveDefaultModelAsPerson(access, keyModel.uri, { onlyChoice: true });
    state.disabled = [];
    expect(await effectiveDefaultModelURI(access)).toBe(gpt.uri);

    state.disabled = ["chatgpt-account"];
    await saveDefaultModelAsPerson(access, keyModel.uri);
    state.disabled = [];
    expect(await effectiveDefaultModelURI(access)).toBe(keyModel.uri);
  });
});

describe("an app-set Auto beside ChatGPT, by what the account's state is", () => {
  const gives = { uri: gpt.uri };
  const stays = { uri: auto.uri };
  it.each([
    { connecting: gives, launch: gives, state: "plan-required" },
    { connecting: gives, launch: gives, state: "trials-unavailable" },
    { connecting: gives, launch: stays, state: "trial-ended" },
    { connecting: gives, launch: stays, state: "signed-out" },
    { connecting: stays, launch: stays, state: "payment-failed" },
    { connecting: stays, launch: stays, state: "access-revoked" },
    { connecting: stays, launch: stays, state: "limit-reached" },
    { connecting: stays, launch: stays, state: "active" },
    { connecting: stays, launch: stays, state: "a-state-from-a-newer-api" },
  ])("$state", async ({ connecting, launch, state: accountState }) => {
    if (accountState !== "signed-out") {
      signIn(accountState);
    }
    await defaultSetBy("app");
    state.connected.push("chatgpt-account");
    await setDefaultModel(access, { atLaunch: true, replacing: "nothing" });
    expect(defaultURI()).toBe(launch.uri);

    state.connected = [];
    await defaultSetBy("app");
    await connectChatGPT();
    expect(defaultURI()).toBe(connecting.uri);
  });
});

describe("with no default stored", () => {
  beforeEach(() => {
    signIn("plan-required");
  });

  it("starts new chats on Auto while Instrument's models are all there is, and on ChatGPT's once it connects", async () => {
    expect(await effectiveDefaultModelURI(access)).toBe(auto.uri);
    expect(await storedDefaultModelURI(access)).toBeUndefined();

    await connectChatGPT();
    expect(await effectiveDefaultModelURI(access)).toBe(gpt.uri);
    expect(await storedDefaultModelURI(access)).toBe(gpt.uri);
  });

  it("keeps none stored when a message goes out on that Auto, so ChatGPT's still takes over", async () => {
    expect(await saveDefaultModelAsPerson(access, auto.uri)).toBe(false);
    expect(defaultURI()).toBeUndefined();

    await connectChatGPT();
    expect(defaultURI()).toBe(gpt.uri);
  });

  it.each([[[]], [["openrouter"]]])(
    "has no model for new chats beside a key, its list failing: %s",
    async (failing) => {
      state.connected = ["openrouter"];
      state.failing = failing;
      expect(await effectiveDefaultModelURI(access)).toBeUndefined();
    },
  );

  it("stores Auto picked over another connection's models", async () => {
    state.connected = ["openrouter"];
    expect(await saveDefaultModelAsPerson(access, auto.uri)).toBe(true);
    expect(defaultURI()).toBe(auto.uri);
  });
});

describe("a default that took Auto's place, when a plan starts", () => {
  const PAID = { state: "active", tier: "paid" };
  /** ChatGPT connected to an account in `accountState`, whose default was an app-set Auto. */
  const connectedIn = async (accountState: string) => {
    signIn(accountState);
    recordHostedFeatures({}, { state: accountState });
    await defaultSetBy("app");
    await connectChatGPT();
    expect(defaultURI()).toBe(gpt.uri);
  };

  it("goes back to Auto, as the app's change, where the trial had ended", async () => {
    await connectedIn("trial-ended");

    await endDefaultModelStandIn(PAID);
    expect(defaultURI()).toBe(auto.uri);
    expect(state.log.at(-1)).toMatchObject({ by: "app", value: auto.uri });

    // Put back once: ChatGPT picked on the plan is the person's.
    await saveDefaultModelAsPerson(access, gpt.uri);
    await endDefaultModelStandIn(PAID);
    expect(defaultURI()).toBe(gpt.uri);
  });

  it.each([
    { state: "trial-ended", tier: "free" },
    { state: "active", tier: "trial" },
    { state: "payment-failed", tier: "paid" },
  ])("stays while the account is $tier and $state", async (account) => {
    await connectedIn("trial-ended");
    await endDefaultModelStandIn(account);
    expect(defaultURI()).toBe(gpt.uri);
  });

  it("stays where the account never had a trial", async () => {
    await connectedIn("plan-required");
    await endDefaultModelStandIn(PAID);
    expect(defaultURI()).toBe(gpt.uri);
  });

  it.each(["app", "person"] as const)(
    "goes back to the Auto the %s set from a model picked in the note over an ended trial, and sent with since",
    async (by) => {
      await defaultSetBy(by);
      const before = await inWorkspace();
      expect(
        await saveDefaultModelAsPerson(access, gpt.uri, {
          standsInFor: auto.uri,
        }),
      ).toBe(true);
      expect(await saveDefaultModelAsPerson(access, gpt.uri)).toBe(false);
      expect(defaultURI()).toBe(gpt.uri);
      // Used for now, and no pick of theirs.
      expect(await inWorkspace()).toEqual(before);

      await endDefaultModelStandIn(PAID);
      expect(modelPicks().inUse("chat-model")).toMatchObject({
        from: by === "app" ? "app" : "own",
        model: auto.uri,
      });
    },
  );

  // The chat's picker and the Add a provider sheet each save the pick
  // before the note that asked for it does.
  it.each(["app", "person"] as const)(
    "goes back to the Auto the %s set from a model saved as the default just before the note's pick",
    async (by) => {
      await defaultSetBy(by);
      const before = await inWorkspace();
      await saveDefaultModelAsPerson(access, gpt.uri);
      expect(
        await saveDefaultModelAsPerson(access, gpt.uri, {
          standsInFor: auto.uri,
        }),
      ).toBe(false);
      expect(defaultURI()).toBe(gpt.uri);
      expect(await inWorkspace()).toEqual(before);

      await endDefaultModelStandIn(PAID);
      expect(modelPicks().inUse("chat-model")).toMatchObject({
        from: by === "app" ? "app" : "own",
        model: auto.uri,
      });
    },
  );

  it("goes to Auto where none was stored under the note's pick", async () => {
    await saveDefaultModelAsPerson(access, gpt.uri, { standsInFor: auto.uri });
    await endDefaultModelStandIn(PAID);
    expect(modelPicks().inUse("chat-model")).toMatchObject({
      from: "app",
      model: auto.uri,
    });
  });

  it("stays on a model the person chose since", async () => {
    await connectedIn("trial-ended");
    await saveDefaultModelAsPerson(access, keyModel.uri);
    await endDefaultModelStandIn(PAID);
    expect(defaultURI()).toBe(keyModel.uri);
  });
});

describe("the default as the workspace has it", () => {
  beforeEach(() => {
    state.connected = ["chatgpt-account"];
  });

  it("is what the person picked and what a sign-in they made chose", async () => {
    await setAccountDefaultModel(access, { provider: "chatgpt" });
    expect(await inWorkspace()).toEqual({ by: "sign-in", model: gpt.uri });
    expect(await isDefaultModelChosen(access, "connecting")).toBe(true);
    expect(state.log).toMatchObject([{ by: "app", value: gpt.uri }]);

    await saveDefaultModelAsPerson(access, keyModel.uri);
    expect(await inWorkspace()).toEqual({ by: "person", model: keyModel.uri });
  });

  it("is none for a model the app chose, of an account it found or of what is connected", async () => {
    await setAccountDefaultModel(access, {
      isFound: true,
      provider: "chatgpt",
    });
    expect(defaultURI()).toBe(gpt.uri);
    expect(await inWorkspace()).toBe("unset");

    await setDefaultModel(access, { replacing: "anything" });
    expect(await inWorkspace()).toBe("unset");
  });

  it("stays the person's under the one the app puts in Auto's place as they sign out", async () => {
    await defaultSetBy("person");
    await setDefaultModel(access, { replacing: "ours" });
    expect(defaultURI()).toBe(gpt.uri);
    expect(await inWorkspace()).toEqual({ by: "person", model: auto.uri });

    // It lasts until they pick one, not until a plan starts.
    await endDefaultModelStandIn({ state: "active", tier: "paid" });
    expect(defaultURI()).toBe(gpt.uri);
    await saveDefaultModelAsPerson(access, auto.uri);
    expect(defaultURI()).toBe(auto.uri);
  });
});

describe("a fill of the default", () => {
  beforeEach(() => {
    state.connected = ["chatgpt-account"];
  });

  it.each([
    { fill: { replacing: "unset" }, stored: undefined, to: gpt.uri },
    { fill: { replacing: "unset" }, stored: auto.uri, to: auto.uri },
    {
      fill: { atLaunch: true, leavesUnset: true, replacing: "nothing" },
      stored: undefined,
      to: undefined,
    },
    {
      fill: { atLaunch: true, leavesUnset: true, replacing: "nothing" },
      stored: auto.uri,
      to: gpt.uri,
    },
  ] as const)("$fill over $stored makes $to", async ({ fill, stored, to }) => {
    // An app-set Auto that gives way, at a launch too.
    signIn("plan-required");
    if (stored) {
      await defaultSetBy("app", stored);
    }
    await setDefaultModel(access, fill);
    expect(defaultURI()).toBe(to);
  });

  it("is dropped where the person picks one while the models are listing", async () => {
    const filled = setDefaultModel(access, { replacing: "nothing" });
    await saveDefaultModelAsPerson(access, keyModel.uri);
    await filled;
    expect(defaultURI()).toBe(keyModel.uri);
    expect(state.log).toEqual([]);
  });

  it("is not made while what this computer keeps can't be read", async () => {
    fs.mkdirSync(workspacePlaces().workspaceMachineDir, { recursive: true });
    const file = path.join(
      workspacePlaces().workspaceMachineDir,
      WORKSPACE_MACHINE_ENTRIES.agentState,
    );
    fs.writeFileSync(file, '{"chatModel":');
    await loadModelPicks(workspacePlaces());
    expect(await isDefaultModelChosen(access, "connecting")).toBe(true);
    await setDefaultModel(access, { replacing: "anything" });
    expect(defaultURI()).toBeUndefined();
    expect(fs.readFileSync(file, "utf8")).toBe('{"chatModel":');
  });
});
