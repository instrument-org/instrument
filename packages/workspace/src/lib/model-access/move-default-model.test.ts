import { AIGatewayModel, AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { AIProviderConfigIdSchema, OUR_MODELS } from "@instrument-org/shared";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type WorkspaceConfig } from "../../types";
import { withTempDir } from "../../test/helpers/temp-dir";
import { loadModelPicks, modelPicks } from "../settings/model-picks";
import { DEVICE_B } from "../records/test-records";
import { modelPickKey, saveModelPick } from "../settings/settings-store";
import { closeHeldStores, heldStore } from "../synced-store/held-stores";
import { workspacePlaces } from "../workspace-places";
import { type HostedState } from "../workspace-host/main-state/hosted";
import { connectAccount } from "./account-check";
import { loadChatGPTAccounts } from "./chatgpt-account";
import { effectiveDefaultModelURI } from "./default-model";
import { loadGrokAccounts } from "./grok-account";
import { setFirstMediaModels } from "./media-model";
import { startMovingDefaultModel } from "./move-default-model";
import {
  accountConnections,
  keyConnections,
  loadProviderConnections,
} from "./provider-connections";
import { usePlaces } from "../../test/helpers/use-places";
import { NO_MODELS } from "../../test/helpers/no-models";
import { type ModelAccess } from "./model-access";

type Provider = "claude-account" | "instrument" | "openrouter";

const state = vi.hoisted(() => ({
  connected: [] as string[],
  failing: [] as string[],
  isClaudeRead: true,
  isMarkUnreadable: false,
  isMarkUnwritable: false,
  isPlatformSilent: false,
  /** The connections whose list was asked for and failed. */
  refused: [] as string[],
  reported: [] as unknown[],
  /** Runs as a list is made of the connections there were as it began. */
  whileListing: () => {},
}));

vi.mock(import("../reporter"), async (importOriginal) => ({
  ...(await importOriginal()),
  report: (error: unknown) => {
    state.reported.push(error);
  },
}));
vi.mock(import("../json-record-file"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    readJsonRecord: (file) =>
      state.isMarkUnreadable
        ? Promise.resolve({ cause: new Error("Held"), kind: "unreadable" })
        : original.readJsonRecord(file),
    updateJsonRecord: (file, change) =>
      state.isMarkUnwritable && "defaultModelSignInChange" in (change({}) ?? {})
        ? Promise.reject(new Error("Held"))
        : original.updateJsonRecord(file, change),
  };
});
vi.mock(import("../check-account"), async (importOriginal) => ({
  ...(await importOriginal()),
  checkAccountWithRequest: () => Promise.resolve({ state: "ready" as const }),
}));
vi.mock(
  import("@instrument-org/ai-gateway/electron"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    fetchModelResultsForProviders: ((configs: { type: string }[]) => {
      state.whileListing();
      return Promise.resolve(
        configs.map((config) => {
          if (state.failing.includes(config.type)) {
            state.refused.push(config.type);
            return { error: { config, message: "unreachable" }, ok: false };
          }
          return {
            ok: true,
            value: [auto, sonnet, keyModel].filter(
              ({ params }) => params.provider === config.type,
            ),
          };
        }),
      );
    }) as never,
  }),
);

function model(provider: Provider, author: string, canonicalId: string) {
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

const auto = model("instrument", OUR_MODELS.author, "auto");
const sonnet = model("claude-account", "anthropic", "claude-sonnet-5");
const keyModel = model("openrouter", "openai", "gpt-5.5");

const PAID = { state: "active", tier: "paid" };
const NO_PLAN = { state: "plan-required", tier: "free" };
const TRIAL_ENDED = { state: "trial-ended", tier: "free" };

let hosted: HostedState["hosted"];
/** Settles main's first read of Claude Code's status, as the test says it does. */
let readClaude: () => void;
let running: ReturnType<typeof startMovingDefaultModel> | undefined;

let access: ModelAccess;

/** Main tells the host the account, or a sign-in, as it is now. */
function mainTells(changed: Partial<HostedState["hosted"]>) {
  hosted = { ...hosted, ...changed };
  publisher.publish("defaultModel.changed", null);
}

function start({ setupAsks = false } = {}) {
  running = startMovingDefaultModel(access, {
    setupAsks,
    state: { current: () => ({ hosted }) },
  });
}

/** Once each move under way is made. */
async function moved() {
  await new Promise(setImmediate);
  await running?.stop();
}

/** The default as it is stored, of whom it is. */
async function defaultIs(by: "app" | "person", uri: string) {
  await (by === "app"
    ? modelPicks().change("chat-model", () => ({ app: { model: uri } }))
    : modelPicks().pick("chat-model", { by, model: uri }));
}

const defaultURI = () => modelPicks().inUse("chat-model")?.model;

const dir = withTempDir("move-default-model");
beforeEach(async () => {
  state.connected = [];
  state.failing = [];
  state.isClaudeRead = true;
  state.isMarkUnreadable = false;
  state.isMarkUnwritable = false;
  state.isPlatformSilent = false;
  state.refused = [];
  state.reported = [];
  state.whileListing = () => {};
  hosted = { available: {}, searchForEveryModel: false };
  const claudeRead = new Promise<void>((resolve) => {
    readClaude = resolve;
  });
  // Its own `claudeAccount`, whose first read is kept by the object.
  access = {
    ...NO_MODELS,
    accountState: {
      lastRead: () => hosted.account,
      read: () =>
        Promise.resolve(
          state.isPlatformSilent
            ? undefined
            : state.connected.includes("instrument")
              ? hosted.account?.state
              : "signed-out",
        ),
    },
    claudeAccount: {
      isRead: () => state.isClaudeRead,
      status: () =>
        Promise.resolve({
          accounts: [{ id: "claude-account", kind: "signed-in" }],
          kind: "signed-in",
        }),
      statusKnown: () => claudeRead,
      usage: () => Promise.resolve(null),
      // `as never`: only what a check reads of an account.
    } as never,
    getAIProviderConfigs: () =>
      [
        ...state.connected.map((type) => ({
          cacheIdentifier: type,
          id: type,
          type,
        })),
        ...accountConnections(),
        ...keyConnections(),
      ] as never,
  };
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(path.join(dir.path, "workspace")),
    userDataDir: AbsolutePathSchema.parse(path.join(dir.path, "user-data")),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(dir.path, "machine"),
    ),
  });
  await loadModelPicks(workspacePlaces());
});
afterEach(async () => {
  await running?.stop();
  running = undefined;
  modelPicks().stop();
  await closeHeldStores();
  vi.useRealTimers();
  await Promise.all([
    loadProviderConnections(undefined),
    loadChatGPTAccounts({}),
    loadGrokAccounts({}),
  ]);
});

describe("what moves the default model", () => {
  /** Signs in to Instrument, as main then tells it, the account read or not. */
  const signIn = (account?: typeof PAID) => {
    state.connected.push("instrument");
    mainTells({
      ...(account && { account }),
      signInChange: { at: Date.now(), to: "signed-in" },
    });
  };
  const signOut = () => {
    readClaude();
    state.connected = state.connected.filter((each) => each !== "instrument");
    mainTells({
      account: undefined,
      signInChange: { at: Date.now(), to: "signed-out" },
    });
  };

  it.each<{
    after: string | undefined;
    before?: () => Promise<unknown>;
    connected?: Provider[];
    rule: string;
    setupAsks?: boolean;
    what: () => unknown;
  }>([
    {
      after: keyModel.uri,
      connected: ["openrouter"],
      rule: "a sign-in to Instrument fills it where nothing counts as chosen",
      what: () => {
        signIn(NO_PLAN);
      },
    },
    {
      after: keyModel.uri,
      before: () => defaultIs("person", keyModel.uri),
      connected: ["openrouter"],
      rule: "a sign-in to Instrument leaves one the person chose",
      what: () => {
        signIn(PAID);
      },
    },
    {
      after: auto.uri,
      before: () => defaultIs("person", auto.uri),
      connected: ["openrouter"],
      rule: "a sign-in to Instrument leaves one of Instrument's",
      what: () => {
        signIn(PAID);
      },
    },
    {
      after: auto.uri,
      connected: ["instrument"],
      rule: "a plan or trial landing fills it where nothing is stored, with no more asked of the platform",
      what: async () => {
        mainTells({ account: NO_PLAN });
        await new Promise(setImmediate);
        state.isPlatformSilent = true;
        mainTells({ account: { state: "active", tier: "trial" } });
      },
    },
    {
      after: keyModel.uri,
      before: () => defaultIs("app", keyModel.uri),
      connected: ["instrument", "openrouter"],
      rule: "a plan or trial landing leaves one the app chose",
      what: () => {
        mainTells({ account: PAID });
      },
    },
    {
      after: keyModel.uri,
      before: () => defaultIs("person", auto.uri),
      connected: ["instrument", "openrouter"],
      rule: "a sign-out puts another in place of one of Instrument's",
      what: signOut,
    },
    {
      after: sonnet.uri,
      before: () => defaultIs("app", sonnet.uri),
      connected: ["instrument", "openrouter"],
      rule: "a sign-out leaves one that isn't Instrument's",
      what: signOut,
    },
    {
      after: auto.uri,
      before: async () => {
        await defaultIs("person", auto.uri);
        await modelPicks().standIn("chat-model", {
          insteadOf: auto.uri,
          use: keyModel.uri,
        });
        hosted = { ...hosted, account: TRIAL_ENDED };
      },
      connected: ["instrument", "openrouter"],
      rule: "a plan that runs it takes away one that stands in until a plan",
      what: () => {
        mainTells({ account: PAID });
      },
    },
    {
      after: sonnet.uri,
      connected: ["openrouter"],
      rule: "Claude connected fills it where nothing counts as chosen",
      setupAsks: true,
      what: () => {
        state.connected.push("claude-account");
        return connectAccount(access, { provider: "claude" });
      },
    },
    {
      after: keyModel.uri,
      before: () => defaultIs("person", keyModel.uri),
      connected: ["openrouter"],
      rule: "Claude connected leaves one the person chose",
      what: () => {
        state.connected.push("claude-account");
        return connectAccount(access, { provider: "claude" });
      },
    },
    {
      after: sonnet.uri,
      connected: ["openrouter", "claude-account"],
      rule: "a start with Claude Code signed in fills it with Claude's, setup asking or not",
      setupAsks: true,
      what: () => {
        readClaude();
      },
    },
    {
      after: keyModel.uri,
      before: () => defaultIs("person", keyModel.uri),
      connected: ["openrouter", "claude-account"],
      rule: "a start with Claude Code signed in leaves one the person chose",
      what: () => {
        readClaude();
      },
    },
    {
      after: keyModel.uri,
      connected: ["openrouter"],
      rule: "a start fills it where nothing counts as chosen",
      what: () => {
        readClaude();
      },
    },
    {
      after: undefined,
      connected: ["openrouter"],
      rule: "a start leaves it unset while setup still asks",
      setupAsks: true,
      what: () => {
        readClaude();
      },
    },
    {
      after: undefined,
      connected: ["openrouter"],
      rule: "a start leaves it unset until Claude Code's status is known",
      what: () => undefined,
    },
  ])("$rule", async ({ after, before, connected = [], setupAsks, what }) => {
    state.connected = [...connected];
    await before?.();
    start({ setupAsks });
    await new Promise(setImmediate);

    await what();
    await moved();

    expect(defaultURI()).toBe(after);
    expect(state.reported).toEqual([]);
  });

  describe("with a model picked on another computer", () => {
    /** Picks one there, once this computer can read it. */
    const pickedThere = async (uri: string) => {
      const there = await heldStore("settings", {
        device: DEVICE_B,
        rootDir: workspacePlaces().rootDir,
      });
      await saveModelPick(there, modelPickKey("chat-model", DEVICE_B), {
        by: "person",
        model: uri,
      });
      await (await heldStore("settings")).look();
      await modelPicks().readElsewhere();
    };
    /** Starts, and settles once every move that start makes is made. */
    const startAndMove = async () => {
      start();
      readClaude();
      await moved();
    };

    it("starts on it while setup still asks, kept before anything reads the default", async () => {
      state.connected = ["openrouter"];
      await pickedThere(keyModel.uri);
      start({ setupAsks: true });
      await moved();
      expect(modelPicks().inUse("chat-model")).toMatchObject({
        from: "followed",
        model: keyModel.uri,
      });
    });

    it("stays on it through a start with nothing heard from the platform", async () => {
      state.connected = ["instrument", "openrouter"];
      hosted = { ...hosted, account: PAID };
      await pickedThere(auto.uri);
      await startAndMove();
      expect(await effectiveDefaultModelURI(access)).toBe(auto.uri);

      modelPicks().stop();
      await loadModelPicks(workspacePlaces());
      state.isPlatformSilent = true;
      hosted = { ...hosted, account: undefined };
      await startAndMove();
      expect(await effectiveDefaultModelURI(access)).toBe(auto.uri);
    });

    it("stays on it as the trial that ran it ends", async () => {
      state.connected = ["instrument", "openrouter"];
      hosted = { ...hosted, account: { state: "active", tier: "trial" } };
      await pickedThere(auto.uri);
      await startAndMove();
      hosted = { ...hosted, account: TRIAL_ENDED };
      await startAndMove();
      expect(await effectiveDefaultModelURI(access)).toBe(auto.uri);
    });

    it("goes back to it once its connection is turned off and on again", async () => {
      state.connected = ["openrouter", "claude-account"];
      await pickedThere(keyModel.uri);
      await startAndMove();
      state.connected = ["claude-account"];
      await startAndMove();
      expect(await effectiveDefaultModelURI(access)).toBe(sonnet.uri);
      state.connected = ["openrouter", "claude-account"];
      await startAndMove();
      expect(await effectiveDefaultModelURI(access)).toBe(keyModel.uri);
    });

    it("stays on it once one that can't run here is picked there", async () => {
      state.connected = ["openrouter"];
      await pickedThere(keyModel.uri);
      await startAndMove();
      await pickedThere(sonnet.uri);
      await startAndMove();
      expect(await effectiveDefaultModelURI(access)).toBe(keyModel.uri);
      expect(modelPicks().inUse("chat-model")?.from).toBe("followed");
    });
  });

  it("sets an image and a video model at the start where none is stored", async () => {
    state.connected = ["openrouter"];
    expect(modelPicks().inUse("image-model")).toBeUndefined();

    await setFirstMediaModels(access);

    expect(modelPicks().inUse("image-model")?.from).toBe("app");
    expect(modelPicks().inUse("video-model")?.from).toBe("app");
  });

  it("follows a sign-out from before it started, once, whatever is picked after it", async () => {
    await defaultIs("person", auto.uri);
    state.connected = ["openrouter"];
    hosted = { ...hosted, signInChange: { at: 1000, to: "signed-out" } };
    readClaude();
    start();
    await moved();
    expect(defaultURI()).toBe(keyModel.uri);

    // The person goes back to Instrument's, and the process starts again.
    await defaultIs("person", auto.uri);
    start();
    await moved();
    expect(defaultURI()).toBe(auto.uri);

    signOut();
    start();
    await moved();
    expect(defaultURI()).toBe(keyModel.uri);
  });

  it("leaves a sign-out to follow until Claude Code's accounts are known", async () => {
    await defaultIs("person", auto.uri);
    hosted = { ...hosted, signInChange: { at: 1000, to: "signed-out" } };
    start();
    await moved();
    expect(defaultURI()).toBe(auto.uri);

    state.connected = ["claude-account"];
    start();
    readClaude();
    await moved();
    expect(defaultURI()).toBe(sonnet.uri);
  });

  it("follows a sign-out once where that couldn't be written the first time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await defaultIs("person", auto.uri);
    state.connected = ["openrouter"];
    hosted = { ...hosted, signInChange: { at: 1000, to: "signed-out" } };
    state.isMarkUnwritable = true;
    readClaude();
    start();
    await vi.waitFor(() => {
      expect(state.reported).toHaveLength(1);
    });
    expect(defaultURI()).toBe(keyModel.uri);
    await new Promise(setImmediate);

    // The person goes back to Instrument's before the next try.
    state.isMarkUnwritable = false;
    await defaultIs("person", auto.uri);
    await vi.advanceTimersByTimeAsync(60_000);
    await moved();
    expect(defaultURI()).toBe(auto.uri);

    start();
    await moved();
    expect(defaultURI()).toBe(auto.uri);
  });

  it("follows no sign-out again while it can't read which it followed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    state.connected = ["openrouter"];
    hosted = { ...hosted, signInChange: { at: 1000, to: "signed-out" } };
    readClaude();
    start();
    await moved();
    await defaultIs("person", auto.uri);

    state.isMarkUnreadable = true;
    start();
    await vi.waitFor(() => {
      expect(state.reported).toHaveLength(1);
    });
    state.isMarkUnreadable = false;
    await new Promise(setImmediate);
    await vi.advanceTimersByTimeAsync(60_000);
    await moved();
    expect(defaultURI()).toBe(auto.uri);
  });

  it("makes a move it couldn't save once it can, saying so once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    state.connected = ["openrouter"];
    const change = vi
      .spyOn(modelPicks(), "change")
      .mockRejectedValue(new Error("No space left"));
    start();
    readClaude();
    await vi.waitFor(() => {
      expect(state.reported).toHaveLength(1);
    });
    expect(defaultURI()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => {
      expect(change).toHaveBeenCalledTimes(2);
    });
    await new Promise(setImmediate);

    change.mockRestore();
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => {
      expect(defaultURI()).toBe(keyModel.uri);
    });
    expect(state.reported).toHaveLength(1);
  });

  it("fills it for a plan whose models couldn't be listed, once they can", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    state.connected = ["instrument"];
    state.failing = ["instrument"];
    start();
    mainTells({ account: PAID });
    await new Promise(setImmediate);
    expect(defaultURI()).toBeUndefined();

    state.failing = [];
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => {
      expect(defaultURI()).toBe(auto.uri);
    });
  });

  /** A key file main can't read, then one it can, as another program lets go of it. */
  const heldKeyFile = () => {
    let isHeld = true;
    const keyFiles: NonNullable<WorkspaceConfig["keyFiles"]> = {
      canSave: () => Promise.resolve(true),
      read: () =>
        isHeld
          ? Promise.reject(new Error("EBUSY"))
          : Promise.resolve({ kind: "none" }),
      write: () => Promise.resolve({ saved: true }),
    };
    return {
      keyFiles,
      letGo: () => {
        isHeld = false;
      },
    };
  };

  it.each<{ hold: () => Promise<() => void>; what: string }>([
    {
      hold: () => {
        state.isClaudeRead = false;
        return Promise.resolve(() => {
          state.isClaudeRead = true;
        });
      },
      what: "Claude Code",
    },
    {
      hold: async () => {
        const { keyFiles, letGo } = heldKeyFile();
        await loadProviderConnections(keyFiles);
        return letGo;
      },
      what: "the saved keys",
    },
    {
      hold: async () => {
        const { keyFiles, letGo } = heldKeyFile();
        await loadChatGPTAccounts({ keyFiles });
        return letGo;
      },
      what: "the ChatGPT accounts",
    },
    {
      hold: async () => {
        const { keyFiles, letGo } = heldKeyFile();
        await loadGrokAccounts({ keyFiles });
        return letGo;
      },
      what: "the Grok accounts",
    },
  ])(
    "leaves a sign-out to follow while $what couldn't be read",
    async ({ hold }) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await defaultIs("person", auto.uri);
      const letGo = await hold();
      hosted = { ...hosted, signInChange: { at: 1000, to: "signed-out" } };
      readClaude();
      start();
      await new Promise(setImmediate);
      await vi.advanceTimersByTimeAsync(60_000);
      await new Promise(setImmediate);
      expect(defaultURI()).toBe(auto.uri);

      letGo();
      state.connected = ["openrouter"];
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.waitFor(() => {
        expect(defaultURI()).toBe(keyModel.uri);
      });
      expect(state.reported).toEqual([]);
    },
  );

  it("leaves a sign-out to follow where Claude Code is read while the models are listed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await defaultIs("person", auto.uri);
    state.connected = ["instrument"];
    state.isClaudeRead = false;
    state.whileListing = () => {
      state.isClaudeRead = true;
      state.connected = ["claude-account"];
    };
    hosted = { ...hosted, signInChange: { at: 1000, to: "signed-out" } };
    readClaude();
    start();
    await vi.waitFor(() => {
      expect(state.isClaudeRead).toBe(true);
    });
    expect(defaultURI()).toBe(auto.uri);

    // Advanced at each look, since the next try is set only once this one ends.
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
      expect(defaultURI()).toBe(sonnet.uri);
    });
  });

  it("fills it at the start once a connection that couldn't be listed then can", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    state.connected = ["openrouter"];
    state.failing = ["openrouter"];
    readClaude();
    start();
    await vi.waitFor(() => {
      expect(state.refused).toEqual(["openrouter"]);
    });
    await new Promise(setImmediate);
    expect(defaultURI()).toBeUndefined();

    state.failing = [];
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => {
      expect(defaultURI()).toBe(keyModel.uri);
    });
  });

  it("makes a sign-out's move once another connection's models can be listed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await defaultIs("person", auto.uri);
    state.connected = ["instrument", "openrouter"];
    state.failing = ["openrouter"];
    start();
    signOut();
    await vi.waitFor(() => {
      expect(state.refused).toEqual(["openrouter"]);
    });
    await new Promise(setImmediate);
    expect(defaultURI()).toBe(auto.uri);

    state.failing = [];
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => {
      expect(defaultURI()).toBe(keyModel.uri);
    });
  });
});
