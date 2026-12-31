import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  apiKey: "key-a",
  claudeRead: true,
  events: new Map<string, Set<() => void>>(),
  unavailable: [] as string[],
}));
vi.mock("@/electron-main/lib/claude-account", () => ({
  claudeAccountIdentities: () => ({}),
  claudeAccountsRead: () => state.claudeRead,
}));
vi.mock("@/electron-main/lib/get-ai-provider-configs", () => {
  const configs = () => [
    {
      apiKey: state.apiKey,
      cacheIdentifier: "openrouter-home",
      id: "openrouter-home",
      type: "openrouter",
    },
  ];
  return {
    mainProviderConfigs: configs,
    signedOutProviderConfigIds: () => new Set(state.unavailable),
  };
});
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    subscribe: (event: string, listener: () => void) => {
      const listeners = state.events.get(event) ?? new Set();
      listeners.add(listener);
      state.events.set(event, listeners);
      return () => listeners.delete(listener);
    },
  },
}));

const { modelsState } = await import("./models");

function publish(event: string) {
  for (const listener of state.events.get(event) ?? []) {
    listener();
  }
}

/** Lets the reads queued for this tick run. */
const nextTick = () => new Promise((resolve) => setImmediate(resolve));

function subscribed() {
  const pushed: Record<string, unknown>[] = [];
  const stop = modelsState.changes((changed) => {
    pushed.push(changed);
  });
  return { pushed, stop };
}

describe("main's state of the model connections", () => {
  beforeEach(() => {
    state.apiKey = "key-a";
    state.unavailable = [];
  });

  it.each([
    { event: "provider-config.updated" },
    { event: "session.apiBearerToken.updated" },
    { event: "chatgpt-account.updated" },
    { event: "claude-account.updated" },
    { event: "grok-account.updated" },
  ])(
    "pushes the provider configs read again after $event",
    async ({ event }) => {
      const { pushed, stop } = subscribed();

      state.apiKey = "key-b";
      publish(event);
      await nextTick();

      expect(pushed).toEqual([
        {
          providerConfigs: [
            expect.objectContaining({
              apiKey: "key-b",
              id: "openrouter-home",
            }),
          ],
        },
      ]);
      stop();
    },
  );

  it("pushes the connections off for now after the notices change", async () => {
    const { pushed, stop } = subscribed();

    state.unavailable = ["chatgpt-1"];
    publish("notices.updated");
    await nextTick();

    expect(pushed).toEqual([{ unavailableProviders: ["chatgpt-1"] }]);
    stop();
  });

  it("pushes a change no event told of when checked, at once", () => {
    const { pushed, stop } = subscribed();

    state.apiKey = "key-b";
    modelsState.check();

    expect(pushed).toEqual([
      {
        providerConfigs: [expect.objectContaining({ apiKey: "key-b" })],
      },
    ]);
    modelsState.check();
    expect(pushed).toHaveLength(1);
    stop();
  });

  it("tells each change against what a run was last sent whole", () => {
    const { pushed, stop } = subscribed();

    state.apiKey = "key-b";
    expect(modelsState.full().providerConfigs).toEqual([
      expect.objectContaining({ apiKey: "key-b" }),
    ]);
    modelsState.check();

    expect(pushed).toEqual([]);
    stop();
  });
});
