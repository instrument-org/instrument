import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { type WorkspaceRPCContext } from "../base";
import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { type ModelAccess } from "../../lib/model-access/model-access";
import { createMockServices } from "../../test/helpers/mock-services";
import { NOOP_MODEL_CACHES } from "../../test/helpers/noop-model-caches";
import { spyOnReports } from "../../test/helpers/report-spy";
import { chatgptAccount, grokAccount } from "./plan-accounts";

const mocks = vi.hoisted(() => ({
  appChanged: vi.fn(() => Promise.resolve()),
  forgetMediaModelsOf: vi.fn(),
  grokPlanSignedInHere: vi.fn(() => Promise.resolve(undefined)),
  recordAction: vi.fn(() => true),
  setConnectionEnabled: vi.fn(() => Promise.resolve(true)),
  signInWithChatGPT: vi.fn(),
  signInWithGrok: vi.fn(),
  videoProviderConnected: vi.fn(),
  waitInChat: vi.fn(() => Promise.resolve()),
}));

vi.mock("../../lib/model-access/media-model", () => ({
  forgetMediaModelsOf: mocks.forgetMediaModelsOf,
}));
vi.mock("../../lib/model-access/grok-account", () => ({
  cancelGrokSignIn: vi.fn(),
  checkGrokSubscriptions: vi.fn(),
  grokAccountsStatus: () => ({
    accounts: [{ id: "g1", label: "sam@example.com", state: "signed-out" }],
  }),
  signInWithGrok: mocks.signInWithGrok,
  signOutOfGrok: vi.fn(),
}));
vi.mock(
  import("../../lib/model-access/chatgpt-account"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    signInWithChatGPT: mocks.signInWithChatGPT,
  }),
);
vi.mock(
  import("../../lib/model-access/provider-connections"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    setConnectionEnabled: mocks.setConnectionEnabled,
  }),
);
vi.mock(import("../../lib/actions/log"), async (importOriginal) => ({
  ...(await importOriginal()),
  recordAction: mocks.recordAction,
}));
vi.mock(import("../../lib/apps/x-app"), async (importOriginal) => ({
  ...(await importOriginal()),
  grokPlanSignedInHere: mocks.grokPlanSignedInHere,
}));
vi.mock(import("../../lib/apps/changed"), async (importOriginal) => ({
  ...(await importOriginal()),
  appChanged: mocks.appChanged,
}));
vi.mock(import("../../lib/chat/asks"), async (importOriginal) => ({
  ...(await importOriginal()),
  waitInChat: mocks.waitInChat,
}));
vi.mock(import("../../lib/chat/sign-in-wake"), async (importOriginal) => ({
  ...(await importOriginal()),
  videoProviderConnected: mocks.videoProviderConnected,
}));

const apps = createMemoryAppsConfig();
const models: ModelAccess = {
  getAIProviderConfigs: () => [],
  planSignIns: {
    chatGPTRedirectURI: () => Promise.resolve("http://127.0.0.1/callback"),
    focusApp: vi.fn(),
    openPage: () => Promise.resolve(),
    setup: () => Promise.resolve(undefined),
  },
  ...NOOP_MODEL_CACHES,
};

const options = {
  context: {
    services: createMockServices({ apps, models }),
  } as WorkspaceRPCContext,
};

const account = (state: "no-subscription" | "signed-in") => ({
  id: "g1",
  label: "sam@example.com",
  state,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("grokAccount.signIn", () => {
  it("tells X a plan is in once an account that can search signs in", async () => {
    mocks.signInWithGrok.mockResolvedValue({
      account: account("signed-in"),
      outcome: "signed-in",
    });

    await call(grokAccount.signIn, { opensIn: "app" }, options);

    expect(mocks.signInWithGrok).toHaveBeenCalledWith({
      models,
      opensIn: "app",
    });
    expect(mocks.grokPlanSignedInHere).toHaveBeenCalledOnce();
  });

  it("leaves X be for an account with no plan", async () => {
    mocks.signInWithGrok.mockResolvedValue({
      account: account("no-subscription"),
      outcome: "signed-in",
    });

    await call(grokAccount.signIn, { forApp: "x", opensIn: "app" }, options);

    expect(mocks.grokPlanSignedInHere).not.toHaveBeenCalled();
    expect(mocks.appChanged).not.toHaveBeenCalled();
  });

  it("turns down the plan row that asked when the sign-in is turned down on xAI's page", async () => {
    mocks.signInWithGrok.mockResolvedValue({ outcome: "declined" });

    await call(grokAccount.signIn, { forApp: "x", opensIn: "app" }, options);

    // The plan's, never the site's connection.
    expect(mocks.appChanged).toHaveBeenCalledWith(apps, "x", {
      event: "declined",
      plan: "grok",
    });
  });

  it("has the chat whose card the row is on wait on the plan again", async () => {
    mocks.signInWithGrok.mockResolvedValue({ outcome: "canceled" });

    await call(
      grokAccount.signIn,
      {
        chatId: ChatIdSchema.parse("2026-11-27-x"),
        forApp: "x",
        opensIn: "app",
      },
      options,
    );
    await call(grokAccount.signIn, { opensIn: "app" }, options);

    expect(mocks.waitInChat.mock.calls).toEqual([
      [apps, "x", "2026-11-27-x", { plan: "grok" }],
    ]);
  });

  it("keeps a signed-in account, and one that failed, in the action log", async () => {
    mocks.signInWithGrok.mockResolvedValue({
      account: account("signed-in"),
      outcome: "signed-in",
    });
    await call(grokAccount.signIn, { opensIn: "app" }, options);
    mocks.signInWithGrok.mockRejectedValue(new Error("denied"));
    await call(grokAccount.signIn, { opensIn: "app" }, options);
    mocks.signInWithGrok.mockResolvedValue({ outcome: "canceled" });
    await call(grokAccount.signIn, { opensIn: "app" }, options);

    expect(mocks.recordAction.mock.calls).toEqual([
      [{ did: "signed in", kind: "account", name: "Grok" }],
      [{ did: "sign-in failed", kind: "account", name: "Grok" }],
    ]);
  });

  it("answers what went wrong with a sign-in that failed, and reports it", async () => {
    const reports = spyOnReports();
    const denied = new Error("denied");
    mocks.signInWithGrok.mockRejectedValue(denied);

    expect(await call(grokAccount.signIn, { opensIn: "app" }, options)).toEqual(
      { error: "denied", outcome: "failed" },
    );

    expect(reports.mock.calls).toEqual([
      [
        expect.objectContaining({
          cause: denied,
          message: "Grok sign-in failed",
        }),
        { area: "auth" },
      ],
    ]);
  });

  it("turns down nothing for a sign-in no row asked for, or one canceled", async () => {
    mocks.signInWithGrok.mockResolvedValue({ outcome: "declined" });
    await call(grokAccount.signIn, { opensIn: "external" }, options);
    mocks.signInWithGrok.mockResolvedValue({ outcome: "canceled" });
    await call(grokAccount.signIn, { forApp: "x", opensIn: "app" }, options);

    expect(mocks.appChanged).not.toHaveBeenCalled();
  });
});

describe("grokAccount.signIn from a video's card", () => {
  const forVideo = {
    chatId: ChatIdSchema.parse("2026-11-27-harbor"),
    sessionId: StoreId.newSessionId(),
  };

  it.each([
    { state: "signed-in", woken: [[forVideo]] },
    // An account with no subscription makes no video.
    { state: "no-subscription", woken: [] },
  ] as const)(
    "wakes the chat once the account can be used ($state)",
    async ({ state, woken }) => {
      mocks.signInWithGrok.mockResolvedValue({
        account: account(state),
        outcome: "signed-in",
      });
      await call(grokAccount.signIn, { forVideo, opensIn: "app" }, options);
      expect(mocks.videoProviderConnected.mock.calls).toEqual(woken);
    },
  );
});

describe("signing in to an account turned off", () => {
  it("turns it on again, and leaves it off after a sign-in given up", async () => {
    mocks.signInWithChatGPT.mockResolvedValue({ outcome: "canceled" });
    await call(chatgptAccount.signIn, { opensIn: "app" }, options);
    mocks.signInWithGrok.mockResolvedValue({ outcome: "canceled" });
    await call(grokAccount.signIn, { opensIn: "app" }, options);
    expect(mocks.setConnectionEnabled).not.toHaveBeenCalled();

    mocks.signInWithChatGPT.mockResolvedValue({
      account: { ...account("signed-in"), id: "c1" },
      outcome: "signed-in",
    });
    await call(chatgptAccount.signIn, { opensIn: "app" }, options);
    mocks.signInWithGrok.mockResolvedValue({
      account: account("signed-in"),
      outcome: "signed-in",
    });
    await call(grokAccount.signIn, { opensIn: "app" }, options);
    expect(mocks.setConnectionEnabled.mock.calls).toEqual([
      ["c1", true],
      ["g1", true],
    ]);
  });
});

describe("grokAccount.signOut", () => {
  // Signing out forgets the account, so a sign-in again is a new connection.
  it("clears an image and a video model on the account, its session ended or not", async () => {
    await call(grokAccount.signOut, { accountId: "g1" }, options);

    expect(mocks.forgetMediaModelsOf).toHaveBeenCalledWith(
      models,
      expect.objectContaining({ id: "g1" }),
    );
  });
});
