import { ChatIdSchema, StoreId } from "@instrument-org/workspace/electron";
import { call, os } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";
import { grokAccount } from "./grok-account";

const mocks = vi.hoisted(() => ({
  appChanged: vi.fn(() => Promise.resolve()),
  forgetImageModelOf: vi.fn(),
  forgetVideoModelOf: vi.fn(),
  grokPlanSignedInHere: vi.fn(() => Promise.resolve(undefined)),
  signInWithGrok: vi.fn(),
  videoProviderConnected: vi.fn(),
  waitInChat: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/electron-main/rpc/base", () => ({
  base: os.errors({ API_ERROR: {}, NOT_FOUND: {}, UNAUTHORIZED: {} }),
}));
vi.mock("@/electron-main/lib/grok-account", () => ({
  cancelGrokSignIn: vi.fn(),
  checkGrokSubscriptions: vi.fn(),
  grokAccountsStatus: vi.fn(),
  signInWithGrok: mocks.signInWithGrok,
  signOutOfGrok: vi.fn(),
}));
vi.mock("@/electron-main/stores/workspace/provider-configs", () => ({
  setProviderConfigEnabled: vi.fn(),
}));
vi.mock("@/electron-main/lib/get-ai-provider-configs", () => ({
  getAllAIProviderConfigs: () => [
    { displayName: "sam@example.com", id: "g1", type: "grok-account" },
  ],
}));
vi.mock("@/electron-main/lib/image-model", () => ({
  forgetImageModelOf: mocks.forgetImageModelOf,
}));
vi.mock("@/electron-main/lib/video-model", () => ({
  forgetVideoModelOf: mocks.forgetVideoModelOf,
}));
vi.mock(
  import("@instrument-org/workspace/electron"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    videoProviderConnected: mocks.videoProviderConnected,
  }),
);
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  hostClient: () => ({
    internal: {
      appConnections: { grokPlanSignedInHere: mocks.grokPlanSignedInHere },
      appStore: { appChanged: mocks.appChanged },
      chatInfo: { waitInChat: mocks.waitInChat },
    },
  }),
}));

// Nothing of the context is read on these paths.
const options = { context: {} as unknown as InitialRPCContext };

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

    expect(mocks.signInWithGrok).toHaveBeenCalledWith({ opensIn: "app" });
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
    expect(mocks.appChanged).toHaveBeenCalledWith({
      happened: { event: "declined", plan: "grok" },
      slug: "x",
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
      [{ chatId: "2026-11-27-x", plan: "grok", slug: "x" }],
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

describe("grokAccount.signOut", () => {
  // Signing out forgets the account, so a sign-in again is a new connection.
  it("clears an image and a video model on the account", async () => {
    await call(grokAccount.signOut, { accountId: "g1" }, options);

    for (const forget of [mocks.forgetImageModelOf, mocks.forgetVideoModelOf]) {
      expect(forget).toHaveBeenCalledWith(
        expect.objectContaining({ id: "g1" }),
      );
    }
  });
});
