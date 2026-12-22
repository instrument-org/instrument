import { beforeEach, describe, expect, it, vi } from "vitest";

/** A cache of model lists by connection, telling its listeners of each write. */
function memoryCache() {
  const lists = new Map<string, { id: string }[]>();
  const listeners = new Set<() => void>();
  return {
    lists,
    onWritten: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read: (cacheIdentifier: string) => lists.get(cacheIdentifier),
    write: (cacheIdentifier: string, models: { id: string }[]) => {
      lists.set(cacheIdentifier, models);
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

const state = vi.hoisted(() => ({
  apiKey: "key-a",
  events: new Map<string, Set<() => void>>(),
  routes: {} as Record<string, string>,
  unavailable: [] as string[],
}));
const caches = vi.hoisted(() => ({
  image: undefined as unknown as ReturnType<typeof memoryCache>,
  model: undefined as unknown as ReturnType<typeof memoryCache>,
  video: undefined as unknown as ReturnType<typeof memoryCache>,
}));

vi.mock("@/electron-main/lib/get-ai-provider-configs", () => ({
  getAIProviderConfigs: () => [
    {
      apiKey: state.apiKey,
      cacheIdentifier: "openrouter-home",
      id: "openrouter-home",
      type: "openrouter",
    },
  ],
  unavailableProviderConfigIds: () => new Set(state.unavailable),
}));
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
vi.mock("@/electron-main/stores/machine/image-model-cache", () => ({
  get diskImageModelCache() {
    return caches.image;
  },
}));
vi.mock("@/electron-main/stores/machine/model-cache", () => ({
  get diskModelCache() {
    return caches.model;
  },
  onModelCacheWritten: (listener: () => void) =>
    caches.model.onWritten(listener),
}));
vi.mock("@/electron-main/stores/machine/video-model-cache", () => ({
  get diskVideoModelCache() {
    return caches.video;
  },
}));
vi.mock("@/electron-main/stores/workspace/state", () => ({
  workspaceModelRoutes: {
    read: () => ({ ...state.routes }),
    remember: (key: string, providerConfigId: string) => {
      state.routes[key] = providerConfigId;
      publish("model-routes.updated");
    },
  },
}));

caches.image = memoryCache();
caches.model = memoryCache();
caches.video = memoryCache();

const { modelsState, modelsWrittenByWorkspace } = await import("./models");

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

describe("main's state of the model connections, routes and caches", () => {
  beforeEach(() => {
    state.apiKey = "key-a";
    state.routes = {};
    state.unavailable = [];
    for (const cache of Object.values(caches)) {
      cache.lists.clear();
    }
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

  it("pushes the routes after main remembers one", async () => {
    const { pushed, stop } = subscribed();

    state.routes["openrouter:claude"] = "openrouter-home";
    publish("model-routes.updated");
    await nextTick();

    expect(pushed).toEqual([
      { modelRoutes: { "openrouter:claude": "openrouter-home" } },
    ]);
    stop();
  });

  it.each([
    { cache: "image", field: "imageModelCache" },
    { cache: "model", field: "modelCache" },
    { cache: "video", field: "videoModelCache" },
  ] as const)(
    "pushes the $field after main writes a list to it",
    async ({ cache, field }) => {
      const { pushed, stop } = subscribed();

      caches[cache].write("openrouter-home", [{ id: "claude" }]);
      await nextTick();

      expect(pushed).toEqual([
        { [field]: { "openrouter-home": [{ id: "claude" }] } },
      ]);
      stop();
    },
  );

  it("pushes nothing back that the workspace wrote to its own copy first", async () => {
    const { pushed, stop } = subscribed();

    modelsWrittenByWorkspace.modelCache.write("openrouter-home", [
      // Only the cache's keys matter here.
      { id: "claude" } as never,
    ]);
    modelsWrittenByWorkspace.modelRoutes.remember(
      "openrouter:claude",
      "openrouter-home",
    );
    await nextTick();

    expect(caches.model.lists.get("openrouter-home")).toEqual([
      { id: "claude" },
    ]);
    expect(state.routes).toEqual({ "openrouter:claude": "openrouter-home" });
    expect(pushed).toEqual([]);

    // A list main writes over it afterwards is pushed.
    caches.model.write("openrouter-home", [{ id: "gpt" }]);
    await nextTick();
    expect(pushed).toEqual([
      { modelCache: { "openrouter-home": [{ id: "gpt" }] } },
    ]);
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
