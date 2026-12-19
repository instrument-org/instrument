import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  effectiveImageModelURI,
  forgetImageModelOf,
  imageModelURIForUse,
  saveImageModelAsPerson,
} from "./image-model";

const state = vi.hoisted(() => ({
  connected: [] as { displayName?: string; id: string; type: string }[],
  log: [] as object[],
  published: [] as [string, unknown][],
  stored: undefined as string | undefined,
}));

vi.mock("@/electron-main/stores/workspace/image-model", () => ({
  clearImageModelURI: () => {
    state.stored = undefined;
  },
  getImageModelURI: () => state.stored,
  setImageModelURI: (uri: string) => {
    state.stored = uri;
  },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    publish: (event: string, payload: unknown) => {
      state.published.push([event, payload]);
    },
  },
}));
vi.mock("./actions", () => ({
  recordPersonAction: (action: object) => {
    state.log.push(action);
  },
}));
vi.mock("./get-ai-provider-configs", () => ({
  getAIProviderConfigs: () =>
    state.connected.map((config) => ({
      apiKey: "key",
      cacheIdentifier: config.id,
      ...config,
    })),
}));

const GROK_A = {
  displayName: "a@example.com",
  id: "grok-a",
  type: "grok-account",
} as const;
/** The first Grok account as the removal hands it over. */
const grokA = { ...GROK_A, id: AIProviderConfigIdSchema.parse(GROK_A.id) };
const GROK_B = {
  displayName: "b@example.com",
  id: "grok-b",
  type: "grok-account",
};
const OURS = { id: "instrument", type: "instrument" };

beforeEach(() => {
  state.connected = [];
  state.log = [];
  state.published = [];
  state.stored = undefined;
});

describe("imageModelURIForUse", () => {
  it("stores the app's first pick as the app's change, once", async () => {
    state.connected = [OURS, GROK_A];

    const first = await imageModelURIForUse();
    state.connected = [OURS];
    const second = await imageModelURIForUse();

    expect(first).toBe(
      "x-ai/grok-imagine-image-2.0?provider=grok-account&providerConfigId=grok-a",
    );
    expect(second).toBe(first);
    expect(state.log).toEqual([
      {
        by: "app",
        kind: "setting",
        name: "Image model",
        value: "x-ai/grok-imagine-image-2.0 via Grok",
      },
    ]);
  });

  it("stores nothing while nothing connected makes images", async () => {
    expect(await imageModelURIForUse()).toBeUndefined();
    expect(state.stored).toBeUndefined();
  });
});

describe("effectiveImageModelURI", () => {
  it("shows the pick the next image would store, left unstored", () => {
    state.connected = [OURS];

    expect(effectiveImageModelURI()).toBe(
      "instrument/auto-image?provider=instrument&providerConfigId=instrument",
    );
    expect(state.stored).toBeUndefined();
  });
});

describe("saveImageModelAsPerson", () => {
  it("answers whether the pick changed the image model", () => {
    const uri =
      "x-ai/grok-imagine-image-2.0?provider=grok-account&providerConfigId=grok-b";

    expect(saveImageModelAsPerson(AIGatewayModelURI.Schema.parse(uri))).toBe(
      true,
    );
    expect(saveImageModelAsPerson(AIGatewayModelURI.Schema.parse(uri))).toBe(
      false,
    );
  });
});

describe("forgetImageModelOf", () => {
  it("clears the image model with its connection and names what the next image uses", () => {
    state.stored =
      "x-ai/grok-imagine-image-2.0?provider=grok-account&providerConfigId=grok-a";
    state.connected = [OURS, GROK_B];

    forgetImageModelOf(grokA);

    expect(state.stored).toBeUndefined();
    expect(state.published).toEqual([
      [
        "image-model.reset",
        {
          fallback: {
            connection: "b@example.com",
            model: "Grok Imagine 2.0",
            uri: "x-ai/grok-imagine-image-2.0?provider=grok-account&providerConfigId=grok-b",
          },
          removed: { connection: "a@example.com", model: "Grok Imagine 2.0" },
        },
      ],
    ]);
  });

  it("keeps a model on another connection", () => {
    state.stored =
      "x-ai/grok-imagine-image-2.0?provider=grok-account&providerConfigId=grok-b";

    forgetImageModelOf(grokA);

    expect(state.stored).toBe(
      "x-ai/grok-imagine-image-2.0?provider=grok-account&providerConfigId=grok-b",
    );
    expect(state.published).toEqual([]);
  });
});
