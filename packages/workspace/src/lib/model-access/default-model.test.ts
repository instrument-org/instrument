import { AIGatewayModel, AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { AIProviderConfigIdSchema, OUR_MODELS } from "@instrument-org/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type ActionInput, type LoggedAction } from "../actions/schema";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import {
  effectiveDefaultModelURI,
  endDefaultModelStandIn,
  isDefaultModelChosen,
  saveDefaultModelAsPerson,
  setAccountDefaultModel,
  setDefaultModel,
  storedDefaultModelURI,
} from "./default-model";

const state = vi.hoisted(() => ({
  connected: [] as string[],
  defaultURI: undefined as string | undefined,
  disabled: [] as string[],
  failing: [] as string[],
  /** The account's state as the last billing status read gave it. */
  lastRead: undefined as string | undefined,
  log: [] as object[],
  /** What a billing status read answers now: "offline" for no answer. */
  reads: undefined as string | undefined,
  /** How a save of the default ends. */
  saves: () => Promise.resolve(),
  standsInFor: undefined as string | undefined,
  token: undefined as string | undefined,
}));

vi.mock(import("../actions/log"), async (importOriginal) => ({
  ...(await importOriginal()),
  newestActionIn: (_dir: string, which: (action: LoggedAction) => boolean) =>
    Promise.resolve(
      // `as`: the log above holds actions without their times, which nothing here reads.
      (state.log as LoggedAction[]).findLast(which),
    ),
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
  state.lastRead = account.state;
}

/** A default as it stands, and the log's line for whoever set it. */
function defaultSetBy(by: "app" | "person", uri: string = auto.uri) {
  state.defaultURI = uri;
  state.log.push({
    ...(by === "app" && { by }),
    kind: "setting",
    name: "Default model",
    value: uri,
  } satisfies ActionInput);
}

/**
 * ChatGPT signed in and checked, which makes its model the default where
 * nothing is chosen (`connectAccount` in main).
 */
async function connectChatGPT() {
  state.connected.push("chatgpt-account");
  if (!(await isDefaultModelChosen("connecting"))) {
    await setAccountDefaultModel({ provider: "chatgpt" });
  }
}

beforeEach(() => {
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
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
    storedDefaultModel: {
      read: () => ({
        ...(state.defaultURI && { modelURI: state.defaultURI as never }),
        ...(state.standsInFor && { standsInFor: state.standsInFor as never }),
      }),
      save: (uri, { standsInFor }) => {
        state.defaultURI = uri;
        state.standsInFor = standsInFor;
        return state.saves();
      },
    },
  });
  state.connected = [];
  state.defaultURI = undefined;
  state.disabled = [];
  state.failing = [];
  state.lastRead = undefined;
  state.log = [];
  state.reads = undefined;
  state.saves = () => Promise.resolve();
  state.standsInFor = undefined;
  state.token = undefined;
});

describe("a default the app sets that isn't saved", () => {
  beforeEach(() => {
    state.connected = ["chatgpt-account"];
    state.saves = () => Promise.reject(new Error("disk full"));
  });

  it("is neither named to the sign-in nor put in the history", async () => {
    await expect(
      setAccountDefaultModel({ provider: "chatgpt" }),
    ).resolves.toBeUndefined();
    expect(state.log).toEqual([]);
  });

  it("is not over before its save is", async () => {
    let failSave = () => {};
    state.saves = () =>
      new Promise((_resolve, reject) => {
        failSave = () => {
          reject(new Error("disk full"));
        };
      });
    let isOver = false;
    const set = setDefaultModel({ replacing: "nothing" }).then(() => {
      isOver = true;
    });
    await vi.waitFor(() => {
      expect(state.defaultURI).toBe(gpt.uri);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isOver).toBe(false);
    failSave();
    await set;
  });
});

describe("setDefaultModel after an Instrument sign-in", () => {
  it.each(["active", "limit-reached"])(
    "makes Auto the default for an account whose state is %s",
    async (accountState) => {
      signIn(accountState);
      await setDefaultModel({ replacing: "nothing" });
      expect(state.defaultURI).toBe(auto.uri);
    },
  );

  it("sets nothing for an account with no plan, so ChatGPT's model becomes the default once connected", async () => {
    signIn("plan-required");
    await setDefaultModel({ replacing: "nothing" });
    expect(state.defaultURI).toBeUndefined();

    await connectChatGPT();
    expect(state.defaultURI).toBe(gpt.uri);
  });

  it("sets nothing while the account's state can't be read", async () => {
    signIn(undefined);
    await setDefaultModel({ replacing: "nothing" });
    expect(state.defaultURI).toBeUndefined();
  });
});

describe("a default on Instrument's models when another connection is there", () => {
  const ways = [
    { connect: connectChatGPT, to: gpt.uri, way: "ChatGPT connecting" },
    {
      connect: async () => {
        state.connected.push("openrouter");
        await setDefaultModel({ replacing: "nothing" });
      },
      to: keyModel.uri,
      way: "a key added, or a launch",
    },
  ];

  it.each(ways)(
    "gives way to $way when the app set it and the account can't run it",
    async ({ connect, to }) => {
      signIn("plan-required");
      defaultSetBy("app");
      await connect();
      expect(state.defaultURI).toBe(to);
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
      defaultSetBy("app", gpt.uri);
      defaultSetBy("person");
      await connect();
      expect(state.defaultURI).toBe(auto.uri);
    },
  );

  it.each(ways)(
    "stays through $way while the account's state can't be read",
    async ({ connect }) => {
      signIn(undefined);
      defaultSetBy("app");
      await connect();
      expect(state.defaultURI).toBe(auto.uri);
    },
  );

  it("stays when the app set it and the account runs it", async () => {
    signIn("active");
    defaultSetBy("app");
    await connectChatGPT();
    expect(state.defaultURI).toBe(auto.uri);
  });

  it("stays when the log doesn't say who set it", async () => {
    signIn("plan-required");
    state.defaultURI = auto.uri;
    await connectChatGPT();
    expect(state.defaultURI).toBe(auto.uri);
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
      state.defaultURI = gpt.uri;
      state.disabled = ["chatgpt-account"];
      expect(await effectiveDefaultModelURI()).toBe(to.uri);
    },
  );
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
    defaultSetBy("app");
    state.connected.push("chatgpt-account");
    await setDefaultModel({ atLaunch: true, replacing: "nothing" });
    expect(state.defaultURI).toBe(launch.uri);

    state.defaultURI = undefined;
    state.connected = [];
    defaultSetBy("app");
    await connectChatGPT();
    expect(state.defaultURI).toBe(connecting.uri);
  });
});

describe("with no default stored", () => {
  beforeEach(() => {
    signIn("plan-required");
  });

  it("starts new chats on Auto while Instrument's models are all there is, and on ChatGPT's once it connects", async () => {
    expect(await effectiveDefaultModelURI()).toBe(auto.uri);
    expect(await storedDefaultModelURI()).toBeUndefined();

    await connectChatGPT();
    expect(await effectiveDefaultModelURI()).toBe(gpt.uri);
    expect(await storedDefaultModelURI()).toBe(gpt.uri);
  });

  it("keeps none stored when a message goes out on that Auto, so ChatGPT's still takes over", async () => {
    expect(await saveDefaultModelAsPerson(auto.uri)).toBe(false);
    expect(state.defaultURI).toBeUndefined();

    await connectChatGPT();
    expect(state.defaultURI).toBe(gpt.uri);
  });

  it.each([[[]], [["openrouter"]]])(
    "has no model for new chats beside a key, its list failing: %s",
    async (failing) => {
      state.connected = ["openrouter"];
      state.failing = failing;
      expect(await effectiveDefaultModelURI()).toBeUndefined();
    },
  );

  it("stores Auto picked over another connection's models", async () => {
    state.connected = ["openrouter"];
    expect(await saveDefaultModelAsPerson(auto.uri)).toBe(true);
    expect(state.defaultURI).toBe(auto.uri);
  });
});

describe("a default that took Auto's place, when a plan starts", () => {
  const PAID = { state: "active", tier: "paid" };
  /** ChatGPT connected to an account in `accountState`, whose default was an app-set Auto. */
  const connectedIn = async (accountState: string) => {
    signIn(accountState);
    recordHostedFeatures({}, { state: accountState });
    defaultSetBy("app");
    await connectChatGPT();
    expect(state.defaultURI).toBe(gpt.uri);
  };

  it("goes back to Auto, as the app's change, where the trial had ended", async () => {
    await connectedIn("trial-ended");

    await endDefaultModelStandIn(PAID);
    expect(state.defaultURI).toBe(auto.uri);
    expect(state.log.at(-1)).toMatchObject({ by: "app", value: auto.uri });

    // Put back once: ChatGPT picked on the plan is the person's.
    await saveDefaultModelAsPerson(gpt.uri);
    await endDefaultModelStandIn(PAID);
    expect(state.defaultURI).toBe(gpt.uri);
  });

  it.each([
    { state: "trial-ended", tier: "free" },
    { state: "active", tier: "trial" },
    { state: "payment-failed", tier: "paid" },
  ])("stays while the account is $tier and $state", async (account) => {
    await connectedIn("trial-ended");
    await endDefaultModelStandIn(account);
    expect(state.defaultURI).toBe(gpt.uri);
  });

  it("stays where the account never had a trial", async () => {
    await connectedIn("plan-required");
    await endDefaultModelStandIn(PAID);
    expect(state.defaultURI).toBe(gpt.uri);
  });

  it("goes back to Auto from a model picked to get past the ended trial, sent with since", async () => {
    defaultSetBy("person");
    await saveDefaultModelAsPerson(gpt.uri, { standsInFor: auto.uri });
    await saveDefaultModelAsPerson(gpt.uri);
    await endDefaultModelStandIn(PAID);
    expect(state.defaultURI).toBe(auto.uri);
  });

  it("goes back to Auto from a model saved as the default just before the note's pick", async () => {
    defaultSetBy("person");
    await saveDefaultModelAsPerson(gpt.uri);
    await saveDefaultModelAsPerson(gpt.uri, { standsInFor: auto.uri });
    await endDefaultModelStandIn(PAID);
    expect(state.defaultURI).toBe(auto.uri);
  });

  it("stays on a model the person chose since", async () => {
    await connectedIn("trial-ended");
    await saveDefaultModelAsPerson(keyModel.uri);
    await endDefaultModelStandIn(PAID);
    expect(state.defaultURI).toBe(keyModel.uri);
  });
});
