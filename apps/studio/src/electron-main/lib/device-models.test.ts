import {
  AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway/electron";
import {
  newDeviceId,
  readDeviceModels,
  writeDeviceFile,
} from "@instrument-org/workspace/electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kept = vi.hoisted(() => ({
  cacheWritten: [] as (() => void)[],
  defaultURI: undefined as string | undefined,
  models: [] as unknown[],
  // How many writes have read the default, which each does before it
  // decides whether the file changes.
  defaultReads: 0,
  writes: 0,
}));

vi.mock("electron", () => ({}));
vi.mock("@instrument-org/workspace/electron", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@instrument-org/workspace/electron")>();
  return {
    ...original,
    writeDeviceModelsFile: (
      ...args: Parameters<typeof original.writeDeviceModelsFile>
    ) => {
      kept.writes++;
      return original.writeDeviceModelsFile(...args);
    },
  };
});
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ warn: () => undefined }),
}));
vi.mock("../rpc/publisher", () => ({
  publisher: { subscribe: () => () => undefined },
}));
vi.mock("../stores/machine/model-cache", () => ({
  diskModelCache: { read: () => kept.models },
  onModelCacheWritten: (listener: () => void) => {
    kept.cacheWritten.push(listener);
    return () => undefined;
  },
}));
vi.mock("./get-ai-provider-configs", () => ({
  getAIProviderConfigs: () => [{ cacheIdentifier: "key-a", id: "key-a" }],
  unavailableProviderConfigIds: () => new Set(),
}));
vi.mock("./set-default-model", () => ({
  effectiveDefaultModelURI: async () => {
    kept.defaultReads++;
    return kept.defaultURI;
  },
}));

const { startDeviceModels } = await import("./device-models");

const HERE = newDeviceId();
const THERE = newDeviceId();

const uriOf = (canonicalId: string) =>
  AIGatewayModelURI.Schema.parse(
    `anthropic/${canonicalId}?provider=anthropic&providerConfigId=key-a`,
  );

const model = (canonicalId: string) =>
  AIGatewayModel.Schema.parse({
    author: "anthropic",
    canonicalId,
    features: ["inputText", "outputText", "tools"],
    name: `${canonicalId} name`,
    params: { provider: "anthropic", providerConfigId: "key-a" },
    providerId: `anthropic/${canonicalId}`,
    providerName: "anthropic",
    tags: [],
    uri: uriOf(canonicalId),
  });

let devicesDir: string;
const file = () => path.join(devicesDir, HERE, "models.json");

beforeEach(() => {
  devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "device-models-"));
  kept.cacheWritten = [];
  kept.defaultReads = 0;
  kept.writes = 0;
  kept.defaultURI = uriOf("sonnet");
  kept.models = [model("sonnet"), model("haiku")];
});

afterEach(() => {
  fs.rmSync(devicesDir, { force: true, recursive: true });
});

const describeComputer = (device: typeof HERE, name: string) =>
  writeDeviceFile({
    device,
    devicesDir,
    file: { name, platform: "darwin" },
  });

describe("this computer's models.json", () => {
  it("lists the models once another computer uses the workspace, and writes again only when the list changes", async () => {
    await describeComputer(HERE, "Studio");
    await describeComputer(THERE, "Laptop");

    startDeviceModels({ deviceId: HERE, devicesDir, settleMs: 0 });

    await vi.waitFor(() => {
      expect(fs.existsSync(file())).toBe(true);
    });
    expect(await readDeviceModels({ device: HERE, devicesDir })).toMatchObject([
      {
        default: true,
        id: "sonnet",
        name: "sonnet name",
        provider: "anthropic",
      },
      { id: "haiku", name: "haiku name", provider: "anthropic" },
    ]);

    // The same list written to the cache again leaves the file alone, and a
    // changed one, queued behind it, is written.
    for (const listener of kept.cacheWritten) listener();
    await vi.waitFor(() => {
      expect(kept.defaultReads).toBe(2);
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(kept.writes).toBe(1);
    kept.models = [model("sonnet")];
    for (const listener of kept.cacheWritten) listener();

    await vi.waitFor(async () => {
      expect(
        await readDeviceModels({ device: HERE, devicesDir }),
      ).toMatchObject([
        {
          default: true,
          id: "sonnet",
          name: "sonnet name",
          provider: "anthropic",
        },
      ]);
    });
    expect(kept.writes).toBe(2);
  });

  it("writes nothing while this computer is alone in the workspace", async () => {
    await describeComputer(HERE, "Studio");

    startDeviceModels({ deviceId: HERE, devicesDir, settleMs: 0 });
    for (const listener of kept.cacheWritten) listener();
    // oxlint-disable-next-line studio/no-real-wait -- a change heard while alone queues nothing to wait for; with settleMs 0 a wrong write lands within this, and a slow machine can only let a break pass, never fail a correct build
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fs.existsSync(file())).toBe(false);

    // A second computer arriving is what starts the writes.
    await describeComputer(THERE, "Laptop");
    // macOS can deliver the folder's event a second or more late.
    await vi.waitFor(
      () => {
        expect(fs.existsSync(file())).toBe(true);
      },
      { timeout: 10_000 },
    );
  }, 15_000);
});
