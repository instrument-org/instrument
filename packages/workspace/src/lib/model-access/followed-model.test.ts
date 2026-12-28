import {
  AIGatewayModel,
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
  ModelChoiceSchema,
} from "@instrument-org/ai-gateway";
import { AIProviderConfigIdSchema, OUR_MODELS } from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { withTempDir } from "../../test/helpers/temp-dir";
import { localRecordsLayout } from "../local-records/local-layout";
import { DEVICE_IN_USE_MS, writeDeviceFile } from "../records/device-file";
import { DEVICE_A, DEVICE_B, DEVICE_C } from "../records/test-records";
import { loadModelPicks, modelPicks } from "../settings/model-picks";
import {
  type ModelKind,
  type ModelPick,
  modelPickKey,
  saveModelPick,
} from "../settings/settings-store";
import { closeHeldStores, heldStore } from "../synced-store/held-stores";
import { SyncedStoreBehindError } from "../synced-store/synced-store";
import { workspacePlaces } from "../workspace-places";
import { connectionFacts } from "./connection-facts";
import {
  defaultModelChoice,
  effectiveDefaultModelURI,
  endDefaultModelStandIn,
  isDefaultModelChosen,
  saveDefaultModelAsPerson,
  setAccountDefaultModel,
  setDefaultModel,
  storedDefaultModelURI,
} from "./default-model";
import {
  effectiveMediaModelURI,
  forgetMediaModelsOf,
  mediaModelURIForUse,
} from "./media-model";
import { usePlaces } from "../../test/helpers/use-places";
import { NO_MODELS } from "../../test/helpers/no-models";
import { type ModelAccess } from "./model-access";

type Provider =
  | "chatgpt-account"
  | "claude-account"
  | "grok-account"
  | "instrument"
  | "openai"
  | "openai-compatible"
  | "openrouter";

const here = vi.hoisted(() => ({
  /** The Instrument account's state, as the platform says it. */
  accountState: "signed-out",
  connected: [] as { id: string; type: string }[],
  /** The connections kept here that can't run anything now: accounts signed out, connections turned off. */
  idle: [] as { id: string; type: string }[],
  /** What the ChatGPT account's token names, and what xAI says of Grok's. */
  plans: {} as Record<string, string | undefined>,
  /** The connections turned off or signed out here. */
  unavailable: [] as string[],
}));

vi.mock(import("./chatgpt-account"), async (importOriginal) => ({
  ...(await importOriginal()),
  chatGPTAccountPlan: (id) => here.plans[id],
  chatGPTAccountsStatus: () => ({
    accounts: here.idle
      .filter(({ type }) => type === "chatgpt-account")
      .map(({ id }) => ({ id, label: id, state: "signed-out" as const })),
    signingIn: false,
  }),
}));
vi.mock(import("./grok-account"), async (importOriginal) => ({
  ...(await importOriginal()),
  grokAccountsStatus: () => ({
    accounts: [
      ...here.connected.map((each) => ({
        ...each,
        state: "signed-in" as const,
      })),
      ...here.idle.map((each) => ({ ...each, state: "signed-out" as const })),
    ]
      .filter(({ type }) => type === "grok-account")
      .map(({ id, state }) => ({
        email: undefined,
        id,
        label: id,
        plan: here.plans[id],
        state,
      })),
  }),
}));
vi.mock(
  import("@instrument-org/ai-gateway/electron"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    fetchModelResultsForProviders: ((
      configs: { id: string; type: Provider }[],
    ) =>
      Promise.resolve(
        configs.map(({ id, type }) => ({
          ok: true,
          value: LISTS[type].map((listed) => model(type, listed, id)),
        })),
      )) as never,
  }),
);

/** A model Instrument lists and the account's plan leaves out. */
const LOCKED = "gpt-6-astra-pro";

/** What each kind of connection lists; the first is the one its sign-in makes the default. */
const LISTS: Record<Provider, string[]> = {
  "chatgpt-account": ["gpt-6-sol", "gpt-6-astra"],
  "claude-account": ["claude-sonnet-5", "claude-opus-5"],
  "grok-account": ["grok-5"],
  instrument: ["auto", "gpt-6-astra", LOCKED],
  openai: ["gpt-6-sol"],
  "openai-compatible": ["gpt-6-astra"],
  openrouter: ["gpt-6-sol", "gpt-6-astra"],
};

function model(
  provider: Provider,
  canonicalId: string,
  id: string,
): AIGatewayModel.Type {
  const author = canonicalId === "auto" ? OUR_MODELS.author : "openai";
  const params = {
    provider,
    providerConfigId: AIProviderConfigIdSchema.parse(id),
  };
  return AIGatewayModel.Schema.parse({
    author,
    canonicalId,
    features: [],
    name: canonicalId,
    params,
    providerId: `${author}/${canonicalId}`,
    providerName: provider,
    ...(canonicalId === LOCKED && {
      restricted: { message: "Not in your plan", reason: "plan" },
    }),
    tags: canonicalId === LISTS[provider][0] ? ["default"] : [],
    uri: AIGatewayModelURI.fromModel({
      author,
      canonicalId: AIGatewayModel.CanonicalIdSchema.parse(canonicalId),
      params,
    }),
  });
}

const uri = (provider: Provider, canonicalId: string, id: string) =>
  model(provider, canonicalId, id).uri;

/** The ChatGPT model picked on another computer, on its account there, and as an account here runs it. */
const ASTRA_THERE = uri("chatgpt-account", "gpt-6-astra", "chatgpt-there");
const ASTRA_HERE = uri("chatgpt-account", "gpt-6-astra", "chatgpt-here");

const CHOICE = ModelChoiceSchema.parse({
  effort: "high",
  model: "gpt-6-astra",
  provider: "chatgpt-account",
});

const dir = withTempDir("followed-model");
const machineDir = () => workspacePlaces().workspaceMachineDir;

/** A computer's pick in its own file, as of `at`, in ms. */
async function pickedOn(
  device: typeof DEVICE_B,
  pick: Partial<ModelPick> & Pick<ModelPick, "model">,
  { at, kind = "chat-model" }: { at?: number; kind?: ModelKind } = {},
) {
  const store = await heldStore("settings", {
    device,
    rootDir: workspacePlaces().rootDir,
  });
  await saveModelPick(
    store,
    modelPickKey(kind, device),
    { by: "person", ...pick },
    { at },
  );
}

const access: ModelAccess = {
  ...NO_MODELS,
  accountState: {
    lastRead: () => ({ state: here.accountState, tier: "free" }),
    read: () => Promise.resolve(here.accountState),
  },
  // As the workspace's model access has them: an account signed out is in neither.
  allAIProviderConfigs: () =>
    [
      ...here.connected,
      ...here.idle.filter(({ type }) => !type.endsWith("-account")),
    ].map((each) => ({
      ...each,
      apiKey: "key",
      cacheIdentifier: each.id,
    })) as AIGatewayProviderConfig.Type[],
  getAIProviderConfigs: () =>
    here.connected.map((each) => ({
      ...each,
      apiKey: "key",
      cacheIdentifier: each.id,
    })) as AIGatewayProviderConfig.Type[],
  modelRoutes: {
    read: () => ({}),
    remember: () => undefined,
    unavailable: () => new Set(here.unavailable),
  },
};

/** Connects an account or a key; an account's sign-in makes its model the default where nothing is chosen (`connectAccount`). */
async function connect(type: Provider, id = `${type}-here`) {
  here.connected.push({ id, type });
  if (type === "chatgpt-account" || type === "claude-account") {
    return (await isDefaultModelChosen(access, "connecting"))
      ? undefined
      : setAccountDefaultModel(access, {
          accountId: id,
          provider: type === "claude-account" ? "claude" : "chatgpt",
        });
  }
  await setDefaultModel(access, { replacing: "nothing" });
  return undefined;
}

const kept = (kind: ModelKind = "chat-model") => modelPicks().inUse(kind);

beforeEach(async () => {
  here.accountState = "signed-out";
  here.connected = [];
  here.idle = [];
  here.unavailable = [];
  here.plans = { "chatgpt-here": "plus", "grok-here": "SuperGrok" };
  usePlaces({
    deviceId: DEVICE_A,
    rootDir: WorkspaceDirSchema.parse(path.join(dir.path, "workspace")),
    userDataDir: AbsolutePathSchema.parse(path.join(dir.path, "user-data")),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(dir.path, "machine"),
    ),
  });
  await loadModelPicks(workspacePlaces());
});
afterEach(async () => {
  modelPicks().stop();
  await closeHeldStores();
});

describe("a new computer, with a ChatGPT model picked on another", () => {
  beforeEach(async () => {
    await pickedOn(DEVICE_B, { choice: CHOICE, model: ASTRA_THERE });
  });

  it("starts on it once ChatGPT connects, named to the sign-in and not made its own, and stays as Claude connects", async () => {
    expect(await connect("chatgpt-account", "chatgpt-here")).toBe(
      "gpt-6-astra",
    );
    expect(kept()?.from).toBe("followed");
    expect(await effectiveDefaultModelURI(access)).toBe(ASTRA_HERE);
    expect(await storedDefaultModelURI(access)).toBe(ASTRA_HERE);
    expect(await defaultModelChoice(access)).toEqual(CHOICE);

    expect(await connect("claude-account")).toBeUndefined();
    expect(await effectiveDefaultModelURI(access)).toBe(ASTRA_HERE);
  });

  it("stays on it, with its effort, as a second ChatGPT account connects", async () => {
    await connect("chatgpt-account", "chatgpt-here");
    here.plans["chatgpt-two"] = "plus";
    expect(await connect("chatgpt-account", "chatgpt-two")).toBeUndefined();
    expect(await effectiveDefaultModelURI(access)).toBe(ASTRA_HERE);
    expect(await defaultModelChoice(access)).toEqual(CHOICE);
  });

  it("stays on it, and says new chats run there, once its account is signed out", async () => {
    await connect("chatgpt-account", "chatgpt-here");
    here.idle = here.connected.splice(0);
    here.unavailable = ["chatgpt-here"];
    expect(await effectiveDefaultModelURI(access)).toBe(ASTRA_HERE);
    expect(connectionFacts().newChatsRunOn).toMatchObject({
      id: "chatgpt-here",
    });
  });

  it("starts on the model of an account connected once the plan it follows on has ended", async () => {
    here.accountState = "active";
    here.connected = [{ id: "instrument", type: "instrument" }];
    const auto = uri("instrument", "auto", "instrument");
    await pickedOn(DEVICE_B, { model: auto });
    await setDefaultModel(access, { replacing: "unset" });
    expect(await effectiveDefaultModelURI(access)).toBe(auto);

    here.accountState = "trial-ended";
    here.plans["chatgpt-free"] = "free";
    expect(await connect("chatgpt-account", "chatgpt-free")).toBe("gpt-6-sol");
    expect(kept()?.from).toBe("standIn");

    here.accountState = "active";
    await endDefaultModelStandIn({ state: "active", tier: "paid" });
    expect(await effectiveDefaultModelURI(access)).toBe(auto);
  });

  it("goes back to following there once a plan ends the model picked from the note over an ended trial", async () => {
    here.accountState = "active";
    here.connected = [
      { id: "instrument", type: "instrument" },
      { id: "key-here", type: "openrouter" },
    ];
    const auto = uri("instrument", "auto", "instrument");
    await pickedOn(DEVICE_B, { model: auto });
    await setDefaultModel(access, { replacing: "unset" });

    // A window saves the pick, and then the note says what it stands in for.
    here.accountState = "trial-ended";
    const sol = uri("openrouter", "gpt-6-sol", "key-here");
    await saveDefaultModelAsPerson(access, sol);
    await saveDefaultModelAsPerson(access, sol, { standsInFor: auto });
    expect(kept()).toMatchObject({ from: "standIn", model: sol });

    await endDefaultModelStandIn({ state: "active", tier: "paid" });
    expect(kept()).toMatchObject({ from: "followed", model: auto });
  });

  it("becomes the model of an account connected once the account it follows on has no plan", async () => {
    here.accountState = "active";
    here.connected = [{ id: "instrument", type: "instrument" }];
    await pickedOn(DEVICE_B, {
      model: uri("instrument", "auto", "instrument"),
    });
    await setDefaultModel(access, { replacing: "unset" });
    expect(kept()?.from).toBe("followed");

    here.accountState = "plan-required";
    here.plans["chatgpt-free"] = "free";
    expect(await connect("chatgpt-account", "chatgpt-free")).toBe("gpt-6-sol");
    expect(kept()?.from).toBe("own");
  });

  it("starts on Claude's where Claude connects first, and stays as ChatGPT connects", async () => {
    expect(await connect("claude-account")).toBe("claude-sonnet-5");
    expect(kept()).toMatchObject({ from: "own" });

    expect(await connect("chatgpt-account", "chatgpt-here")).toBeUndefined();
    expect(await effectiveDefaultModelURI(access)).toContain("claude-sonnet-5");
  });

  it("starts on it in place of an Auto the app set for an account that never had a plan", async () => {
    here.accountState = "plan-required";
    const auto = uri("instrument", "auto", "instrument");
    await modelPicks().change("chat-model", () => ({ app: { model: auto } }));
    expect(await connect("chatgpt-account", "chatgpt-here")).toBe(
      "gpt-6-astra",
    );
    expect(kept()?.from).toBe("followed");
    expect(await effectiveDefaultModelURI(access)).toBe(ASTRA_HERE);
  });

  it("has the account's own model stand in after a trial, which a plan ends", async () => {
    here.accountState = "trial-ended";
    const auto = uri("instrument", "auto", "instrument");
    await modelPicks().change("chat-model", () => ({ app: { model: auto } }));
    expect(await connect("chatgpt-account", "chatgpt-here")).toBe("gpt-6-sol");
    expect(kept()?.from).toBe("standIn");
  });

  it("has one of its own from the first chat sent on it, which later picks there leave", async () => {
    await connect("chatgpt-account", "chatgpt-here");
    await saveDefaultModelAsPerson(access, ASTRA_HERE);
    expect(kept()).toMatchObject({ from: "own", model: ASTRA_HERE });

    await pickedOn(DEVICE_B, {
      model: uri("chatgpt-account", "gpt-6-sol", "chatgpt-there"),
    });
    await modelPicks().readElsewhere();
    expect(await effectiveDefaultModelURI(access)).toBe(ASTRA_HERE);
  });

  it("has one of Instrument's of its own from the first chat sent on it too", async () => {
    here.accountState = "active";
    here.connected = [{ id: "instrument", type: "instrument" }];
    const astra = uri("instrument", "gpt-6-astra", "instrument");
    await pickedOn(DEVICE_B, { model: astra });
    await setDefaultModel(access, { replacing: "unset" });
    expect(kept()?.from).toBe("followed");
    expect(await saveDefaultModelAsPerson(access, astra)).toBe(true);
    expect(kept()).toMatchObject({ from: "own", model: astra });
  });

  it("follows a later pick there while it has none of its own, saying so", async () => {
    await connect("chatgpt-account", "chatgpt-here");
    const said = vi.fn();
    const stop = publisher.subscribe("defaultModel.changed", said);
    const sol = uri("chatgpt-account", "gpt-6-sol", "chatgpt-there");
    await pickedOn(DEVICE_B, { model: sol });
    await (
      await heldStore("settings", {
        device: DEVICE_A,
        rootDir: workspacePlaces().rootDir,
      })
    ).look();
    stop();
    expect(said).toHaveBeenCalled();
    expect(await effectiveDefaultModelURI(access)).toBe(
      uri("chatgpt-account", "gpt-6-sol", "chatgpt-here"),
    );
  });
});

describe("which picks made elsewhere are followed", () => {
  const openRouterThere = uri("openrouter", "gpt-6-astra", "key-there");
  const LATER = Date.now();
  const EARLIER = LATER - 1000;

  it.each([
    {
      because: "a sign-in made there chose it",
      connected: { "chatgpt-here": "chatgpt-account" },
      follows: ASTRA_HERE,
      pick: { by: "sign-in", model: ASTRA_THERE },
    },
    {
      because: "nobody can say who chose it",
      connected: { "chatgpt-here": "chatgpt-account" },
      follows: undefined,
      pick: { by: "unknown", model: ASTRA_THERE },
    },
    {
      because: "a newer release of it is listed here",
      connected: { "chatgpt-here": "chatgpt-account" },
      follows: uri("chatgpt-account", "gpt-6-sol", "chatgpt-here"),
      pick: { model: uri("chatgpt-account", "gpt-5.6-sol", "chatgpt-there") },
    },
    {
      because: "it is not listed here",
      connected: { "key-here": "openai" },
      follows: undefined,
      pick: { model: uri("openai", "gpt-6-astra", "key-there") },
    },
    {
      because: "another kind of connection lists it",
      connected: { "key-here": "openrouter" },
      follows: undefined,
      pick: { model: ASTRA_THERE },
    },
    {
      because: "the ChatGPT account here is on the free plan",
      connected: { "chatgpt-free": "chatgpt-account" },
      follows: undefined,
      pick: { model: ASTRA_THERE },
      plan: "free",
    },
    {
      because: "the ChatGPT account here names no plan",
      connected: { "chatgpt-free": "chatgpt-account" },
      follows: undefined,
      pick: { model: ASTRA_THERE },
    },
    {
      because: "xAI has not said which plan the Grok account has",
      connected: { "grok-new": "grok-account" },
      follows: undefined,
      pick: { model: uri("grok-account", "grok-5", "grok-there") },
    },
    {
      because: "xAI says the Grok account has a plan",
      connected: { "grok-here": "grok-account" },
      follows: uri("grok-account", "grok-5", "grok-here"),
      pick: { model: uri("grok-account", "grok-5", "grok-there") },
    },
    {
      because: "one key of its kind is here",
      connected: { "key-here": "openrouter" },
      follows: uri("openrouter", "gpt-6-astra", "key-here"),
      pick: { model: openRouterThere },
    },
    {
      because: "two keys of its kind are here",
      connected: { "key-a": "openrouter", "key-b": "openrouter" },
      follows: undefined,
      pick: { model: openRouterThere },
    },
    {
      because: "one of two keys of its kind here is the very one",
      connected: { "key-a": "openrouter", "key-there": "openrouter" },
      follows: openRouterThere,
      pick: { model: openRouterThere },
    },
    {
      because: "the very one is turned off here, beside another of its kind",
      connected: { "key-here": "openrouter" },
      follows: undefined,
      pick: { model: openRouterThere },
      unavailable: ["key-there"],
    },
    {
      because: "another key of its kind here is turned off",
      connected: { "key-a": "openrouter" },
      follows: undefined,
      idle: { "key-b": "openrouter" },
      pick: { model: openRouterThere },
    },
    {
      because: "another ChatGPT account here is signed out",
      connected: { "chatgpt-here": "chatgpt-account" },
      follows: undefined,
      idle: { "chatgpt-work": "chatgpt-account" },
      pick: { model: ASTRA_THERE },
    },
    {
      because: "another Grok account here is signed out",
      connected: { "grok-here": "grok-account" },
      follows: undefined,
      idle: { "grok-work": "grok-account" },
      pick: { model: uri("grok-account", "grok-5", "grok-there") },
    },
    {
      because: "the Claude account here has the same id, whoever it is",
      connected: { "claude-account": "claude-account" },
      follows: undefined,
      pick: {
        model: uri("claude-account", "claude-opus-5", "claude-account"),
      },
    },
    {
      because: "another server that speaks OpenAI's API is here",
      connected: { "server-here": "openai-compatible" },
      follows: undefined,
      pick: { model: uri("openai-compatible", "gpt-6-astra", "server-there") },
    },
    {
      accountState: "active",
      because: "the Instrument account here has a plan",
      connected: { instrument: "instrument" },
      follows: uri("instrument", "gpt-6-astra", "instrument"),
      pick: { model: uri("instrument", "gpt-6-astra", "instrument") },
    },
    {
      accountState: "active",
      because: "the Instrument account's plan leaves it out",
      connected: { instrument: "instrument" },
      follows: undefined,
      pick: { model: uri("instrument", LOCKED, "instrument") },
    },
    {
      accountState: "plan-required",
      because: "the Instrument account here has no plan",
      connected: { instrument: "instrument" },
      follows: undefined,
      pick: { model: uri("instrument", "gpt-6-astra", "instrument") },
    },
  ] as {
    accountState?: string;
    because: string;
    connected: Record<string, Provider>;
    follows: string | undefined;
    idle?: Record<string, Provider>;
    pick: Pick<ModelPick, "model">;
    plan?: string;
    unavailable?: string[];
  }[])(
    "$follows, where $because",
    async ({
      accountState,
      connected,
      follows,
      idle,
      pick,
      plan,
      unavailable,
    }) => {
      here.unavailable = unavailable ?? [];
      here.accountState = accountState ?? "signed-out";
      const connections = (of: Record<string, Provider>) =>
        Object.entries(of).map(([id, type]) => ({ id, type }));
      here.connected = connections(connected);
      here.idle = connections(idle ?? {});
      here.plans["chatgpt-free"] = plan;
      await pickedOn(DEVICE_B, pick);
      await modelPicks().readElsewhere();
      expect(await storedDefaultModelURI(access)).toBe(follows);
    },
  );

  it("is the newest that can run here", async () => {
    here.connected = [{ id: "chatgpt-here", type: "chatgpt-account" }];
    await pickedOn(DEVICE_B, { model: ASTRA_THERE }, { at: EARLIER });
    await pickedOn(DEVICE_C, { model: openRouterThere }, { at: LATER });
    await modelPicks().readElsewhere();
    expect(await effectiveDefaultModelURI(access)).toBe(ASTRA_HERE);
    here.connected.push({ id: "key-here", type: "openrouter" });
    expect(await effectiveDefaultModelURI(access)).toBe(
      uri("openrouter", "gpt-6-astra", "key-here"),
    );
    // It is kept, so an earlier one doesn't take its place as a second key makes it unclear.
    here.connected.push({ id: "key-two", type: "openrouter" });
    expect(await effectiveDefaultModelURI(access)).toBe(
      uri("openrouter", "gpt-6-astra", "key-here"),
    );
  });

  it("is none of a computer not used for a month", async () => {
    here.connected = [{ id: "chatgpt-here", type: "chatgpt-account" }];
    await pickedOn(DEVICE_B, { model: ASTRA_THERE });
    await modelPicks().readElsewhere();
    const seen = async (at: number) => {
      const { devicesDir } = localRecordsLayout(machineDir());
      fs.rmSync(devicesDir, { force: true, recursive: true });
      await writeDeviceFile({
        device: DEVICE_B,
        devicesDir,
        file: { name: "Desktop", platform: "darwin" },
        now: new Date(at),
      });
    };
    await seen(Date.now() - DEVICE_IN_USE_MS - 60_000);
    expect(await storedDefaultModelURI(access)).toBeUndefined();
    await seen(Date.now() - DEVICE_IN_USE_MS / 2);
    expect(await storedDefaultModelURI(access)).toBe(ASTRA_HERE);
  });
});

describe("a fill of the default while another computer's picks are on their way", () => {
  it("waits for them, and no longer than the store does", async () => {
    here.connected = [{ id: "chatgpt-here", type: "chatgpt-account" }];
    const store = await heldStore("settings");
    vi.spyOn(store, "caughtUp").mockRejectedValueOnce(
      new SyncedStoreBehindError(),
    );
    await setDefaultModel(access, { replacing: "unset" });
    expect(kept()).toMatchObject({
      from: "app",
      model: uri("chatgpt-account", "gpt-6-sol", "chatgpt-here"),
    });

    await modelPicks().change("chat-model", () => ({}));
    vi.spyOn(store, "caughtUp").mockImplementationOnce(async () => {
      await pickedOn(DEVICE_B, { model: ASTRA_THERE });
      await store.look();
    });
    await setDefaultModel(access, { replacing: "unset" });
    expect(kept()?.from).toBe("followed");
    expect(await effectiveDefaultModelURI(access)).toBe(ASTRA_HERE);
  });
});

describe("the image model of a new computer", () => {
  const KIND = "image-model";
  const image = (canonicalId: string, id: string) =>
    AIGatewayModelURI.Schema.parse(
      `openai/${canonicalId}?provider=openai&providerConfigId=${id}`,
    );
  const SUNBURST_HERE = image("gpt-image-2.6-sunburst", "key-here");

  beforeEach(async () => {
    here.connected = [{ id: "key-here", type: "openai" }];
    await pickedOn(
      DEVICE_B,
      { model: image("gpt-image-2.6-sunburst", "key-there") },
      { kind: KIND },
    );
  });

  it("is the one picked on another, on this one's key, and is not set as it is used", async () => {
    expect(await mediaModelURIForUse(access, KIND)).toBe(SUNBURST_HERE);
    expect(await effectiveMediaModelURI(access, KIND)).toBe(SUNBURST_HERE);
    expect(kept(KIND)?.from).toBe("followed");
  });

  it("stays the one picked on another as a second key of its kind is added", async () => {
    await mediaModelURIForUse(access, KIND);
    here.connected.push({ id: "key-two", type: "openai" });
    expect(await mediaModelURIForUse(access, KIND)).toBe(SUNBURST_HERE);
    expect(await effectiveMediaModelURI(access, KIND)).toBe(SUNBURST_HERE);
  });

  it("is the app's own pick where that one is no longer listed", async () => {
    await pickedOn(
      DEVICE_B,
      { model: image("gpt-image-1", "key-there") },
      { kind: KIND },
    );
    expect(await mediaModelURIForUse(access, KIND)).toBe(
      image("gpt-image-2.6-flare", "key-here"),
    );
    expect(kept(KIND)?.from).toBe("app");
  });

  it("is named as what the next image uses once the connection of its own is removed", async () => {
    await modelPicks().readElsewhere();
    await modelPicks().pick(KIND, {
      by: "person",
      model: image("gpt-image-2.6-flare", "key-gone"),
    });
    const said = vi.fn();
    const stop = publisher.subscribe("imageModel.reset", said);
    await forgetMediaModelsOf(access, {
      id: AIProviderConfigIdSchema.parse("key-gone"),
      type: "openai",
    });
    stop();
    expect(said.mock.calls).toMatchObject([
      [{ fallback: { uri: SUNBURST_HERE } }],
    ]);
  });
});
