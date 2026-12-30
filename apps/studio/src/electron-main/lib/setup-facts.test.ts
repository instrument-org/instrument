import { type LostFolder, type SetupFacts } from "@/shared/setup";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  billingStatus: (): Promise<unknown> => Promise.reject(new Error("offline")),
  configs: [] as { id: string; type: string }[],
  listeners: new Map<string, () => void>(),
  network: "online",
  token: undefined as string | undefined,
  getResolvedWorkspace: vi.fn(() => ({
    id: "default",
    machineDir: "/data/machine/default",
    path: "/home/casey/Documents/Instrument",
    pinned: false,
  })),
  lost: undefined as LostFolder | undefined,
  placed: false,
  testedBefore: true,
  read: undefined as (() => SetupFacts) | undefined,
  settle: undefined as (() => Promise<void>) | undefined,
}));

vi.mock("@/electron-main/lib/claude-account", () => ({
  claudeAccountStatusKnown: () => Promise.resolve(),
}));
vi.mock("@/electron-main/lib/get-ai-provider-configs", () => ({
  getAllAIProviderConfigs: () => mocks.configs,
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getUserDataDir: () => "/data",
  workspaceInAppData: () => false,
}));
vi.mock("@/electron-main/lib/mac-native", () => ({
  notificationStatus: () => Promise.resolve({ status: "not-asked" }),
}));
vi.mock("@/electron-main/lib/workspace-folder-check", () => ({
  cloudServiceHere: () => "dropbox",
}));
vi.mock("@/electron-main/lib/workspace-run", () => ({
  getWorkspaceRun: () =>
    mocks.placed
      ? { kind: "started", workspace: mocks.getResolvedWorkspace() }
      : {
          id: "default",
          kind: "unplaced",
          lost: mocks.lost,
          machineDir: "/data/machine/default",
        },
}));
vi.mock("@instrument-org/workspace/launch", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/workspace/launch")
  >()),
  readRegistry: () => ({ workspaces: [] }),
  chatsOnThisComputer: () => 1,
}));
vi.mock("@/electron-main/lib/tested-before", () => ({
  workspaceTestedBefore: () => mocks.testedBefore,
}));
vi.mock("@/electron-main/lib/setup-state", () => ({
  provideSetupFacts: (source: {
    read: () => SetupFacts;
    settle: () => Promise<void>;
  }) => {
    mocks.read = source.read;
    mocks.settle = source.settle;
  },
  setupStillAsks: () => false,
}));
vi.mock("@/electron-main/platform-api/client", () => ({
  platformApiRpcClient: {
    billing: { status: { call: () => mocks.billingStatus() } },
  },
}));
vi.mock("@/electron-main/platform-api/utils", () => ({
  getToken: () => mocks.token,
  hasToken: () => mocks.token !== undefined,
}));
vi.mock("@/electron-main/lib/network-status", () => ({
  getNetworkStatus: () => mocks.network,
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    publish: vi.fn(),
    subscribe: (event: string, listener: () => void) => {
      mocks.listeners.set(event, listener);
    },
  },
}));

const { noteRecordsLookedOnce, refreshSetupFacts, startSetupFacts } =
  await import("./setup-facts");

function read() {
  if (!mocks.read) {
    throw new Error("startSetupFacts provides the facts");
  }
  return mocks.read();
}

describe("setup's facts", () => {
  it("say there is no workspace before the folder step places one, reading nothing in one", () => {
    startSetupFacts();
    expect(read()).toMatchInlineSnapshot(`
      {
        "folderSettled": false,
        "hasChats": false,
        "hasInstrumentAccount": false,
        "hasInstrumentPlan": false,
        "hasOwnAI": false,
        "hasUsableAI": false,
        "hasWorkspace": false,
        "isCheckingPlan": false,
        "lostFolder": null,
        "notificationsAskable": false,
        "testedBefore": false,
      }
    `);
    expect(mocks.getResolvedWorkspace).not.toHaveBeenCalled();
  });

  it("say where a lost folder was, and what syncs it", () => {
    mocks.lost = {
      path: "/home/casey/Documents/Instrument",
      reason: "syncing",
    };
    refreshSetupFacts();
    expect(read()).toMatchObject({
      hasWorkspace: false,
      lostFolder: { ...mocks.lost, cloudService: "dropbox" },
    });
  });

  it("read the placed workspace once there is one", () => {
    mocks.placed = true;
    refreshSetupFacts();
    expect(read()).toMatchObject({
      folderSettled: true,
      hasChats: true,
      hasWorkspace: true,
      lostFolder: null,
      testedBefore: true,
    });
  });

  it("ask whether a tester used the workspace again until the copier has brought its chats in", () => {
    mocks.placed = true;
    mocks.getResolvedWorkspace.mockReturnValue({
      id: "other",
      machineDir: "/data/machine/other",
      path: "/home/casey/Documents/Other",
      pinned: false,
    });
    mocks.testedBefore = false;
    refreshSetupFacts();
    expect(read().testedBefore).toBe(false);

    // The first look brings in a chat a beta started.
    mocks.testedBefore = true;
    noteRecordsLookedOnce();
    expect(read().testedBefore).toBe(true);

    mocks.testedBefore = false;
    refreshSetupFacts();
    expect(read().testedBefore).toBe(true);
  });

  it.each([
    [
      "Instrument alone",
      ["instrument"],
      { hasOwnAI: false, hasUsableAI: true },
    ],
    [
      "Instrument and a key",
      ["instrument", "openai-compatible"],
      { hasOwnAI: true, hasUsableAI: true },
    ],
    ["a key alone", ["anthropic"], { hasOwnAI: true, hasUsableAI: true }],
  ])("count %s as AI of the person's own or not", (_, types, expected) => {
    mocks.configs = types.map((type) => ({ id: type, type }));
    refreshSetupFacts();
    expect(read()).toMatchObject(expected);
  });

  // Someone whose only AI is their plan, launching while the API cannot be
  // reached: the read fails, which counts as no plan, and nothing asked again
  // until they quit.
  it("ask for the plan again once the API can be reached", async () => {
    mocks.token = "a sign-in";
    mocks.network = "api-down";
    const signedIn = mocks.listeners.get("session.apiBearerToken.updated");
    const networkChanged = mocks.listeners.get("network.status.updated");
    signedIn?.();
    await vi.waitFor(() => {
      expect(read()).toMatchObject({ isCheckingPlan: false });
    });
    expect(read()).toMatchObject({ hasInstrumentPlan: false });

    // Still down: nothing to ask.
    networkChanged?.();
    mocks.billingStatus = () =>
      Promise.resolve({ subscription: {}, trial: { state: "none" } });
    mocks.network = "online";
    networkChanged?.();

    await vi.waitFor(() => {
      expect(read()).toMatchObject({ hasInstrumentPlan: true });
    });
  });

  // An error the API answered with leaves the network online, so no change
  // of it asks again.
  it("ask for the plan again a little later when the API answered with an error", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      mocks.token = "another sign-in";
      mocks.network = "online";
      mocks.billingStatus = () => Promise.reject(new Error("500"));
      mocks.listeners.get("session.apiBearerToken.updated")?.();
      await vi.waitFor(() => {
        expect(read()).toMatchObject({ isCheckingPlan: false });
      });
      expect(read()).toMatchObject({ hasInstrumentPlan: false });

      mocks.billingStatus = () =>
        Promise.resolve({ subscription: {}, trial: { state: "none" } });
      await vi.advanceTimersByTimeAsync(10_000);

      expect(read()).toMatchObject({ hasInstrumentPlan: true });
    } finally {
      vi.useRealTimers();
    }
  });

  /** A launch's own first read, and whether setup may show on it. */
  async function launch({ placed }: { placed: boolean }) {
    vi.resetModules();
    mocks.configs = [];
    mocks.placed = placed;
    mocks.token = undefined;
    const fresh = await import("./setup-facts");
    const { takeAgentFacts } = await import("./agent-facts");
    fresh.startSetupFacts();
    const state = { settled: false };
    void mocks.settle?.().then(() => {
      state.settled = true;
    });
    // Everything but the host has answered.
    await vi.advanceTimersByTimeAsync(0);
    return { state, takeAgentFacts };
  }

  it("wait for the host to tell the saved keys and accounts before setup shows", async () => {
    vi.useFakeTimers();
    try {
      const { state, takeAgentFacts } = await launch({ placed: true });
      expect(state.settled).toBe(false);

      mocks.configs = [{ id: "a key", type: "anthropic" }];
      takeAgentFacts({
        atWork: { chats: [], pages: [] },
        // Setup reads the configs, which this test stands in for.
        connections: {} as never,
        schedules: { any: false, underWay: [] },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(state.settled).toBe(true);
      expect(read()).toMatchObject({ hasUsableAI: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("don't wait for a host before the folder step, which has none", async () => {
    vi.useFakeTimers();
    try {
      const { state } = await launch({ placed: false });
      expect(state.settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
