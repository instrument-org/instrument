import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  AIGatewayImageModel,
  AIGatewayModel,
} from "@instrument-org/ai-gateway";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { loadModelCaches, MODEL_CACHE_FILES } from "./model-caches";

const DAY_MS = 24 * 60 * 60 * 1000;

let dir = "";
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "model-caches-"));
  vi.useFakeTimers({ now: Date.UTC(2026, 10, 1), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(dir, { force: true, recursive: true });
});

function model(name: string): AIGatewayModel.Type {
  return AIGatewayModel.Schema.parse({
    author: "anthropic",
    canonicalId: name,
    features: [],
    name,
    params: { provider: "openrouter", providerConfigId: "openrouter-home" },
    providerId: `anthropic/${name}`,
    providerName: "Anthropic",
    tags: [],
    uri: `anthropic/${name}?provider=openrouter&providerConfigId=openrouter-home`,
  });
}

const flare = AIGatewayImageModel.Schema.parse({
  id: "openai/gpt-image-2.6-flare",
  maker: "openai",
  name: "GPT Image 2.6 Flare",
  params: {},
  uri: "openai/gpt-image-2.6-flare?provider=openrouter&providerConfigId=o",
});

const fileOf = (name: keyof typeof MODEL_CACHE_FILES) =>
  path.join(dir, MODEL_CACHE_FILES[name]);

const stored = (name: keyof typeof MODEL_CACHE_FILES = "models") =>
  JSON.parse(fs.readFileSync(fileOf(name), "utf8")) as {
    models: Record<string, unknown[]>;
    written?: Record<string, number>;
  } & Record<string, unknown>;

const log = { error: vi.fn() };
const load = () => loadModelCaches({ log, userDataDir: dir });

it("reads the lists main kept, and writes each new one beside them, every field this build doesn't know kept", async () => {
  fs.writeFileSync(
    fileOf("models"),
    JSON.stringify({
      fromNewerBuild: true,
      models: { "openrouter-home": [model("claude-sonnet")] },
      written: { "openrouter-home": Date.now() },
    }),
  );
  fs.writeFileSync(
    fileOf("image"),
    JSON.stringify({ fromNewerBuild: true, models: {} }),
  );
  const listed = vi.fn();
  const stop = publisher.subscribe("models.listed", listed);
  const caches = await load();

  expect(caches.modelCache.read("openrouter-home")).toEqual([
    model("claude-sonnet"),
  ]);
  caches.modelCache.write("openrouter-work", [model("claude-opus")]);
  caches.imageModelCache.write("o", [flare]);
  // An empty list is a cold cache.
  caches.modelCache.write("openrouter-empty", []);

  expect(caches.modelCache.read("openrouter-work")).toEqual([
    model("claude-opus"),
  ]);
  expect(caches.modelCache.read("openrouter-empty")).toBeUndefined();
  expect(listed).toHaveBeenCalledTimes(2);
  stop();
  await vi.waitFor(() => {
    expect(Object.keys(stored().models).toSorted()).toEqual([
      "openrouter-empty",
      "openrouter-home",
      "openrouter-work",
    ]);
    expect(stored("image").models).toEqual({ o: [flare] });
  });
  expect(stored().fromNewerBuild).toBe(true);
  expect(stored("image").fromNewerBuild).toBe(true);

  const again = await load();
  expect(again.modelCache.read("openrouter-work")).toEqual([
    model("claude-opus"),
  ]);
  expect(again.imageModelCache.read("o")).toEqual([flare]);
});

it("drops lists not written in 30 days, and lists written before writes were dated", async () => {
  fs.writeFileSync(
    fileOf("models"),
    JSON.stringify({ models: { undated: [model("old")] } }),
  );
  const { modelCache } = await load();

  modelCache.write("old", [model("old")]);
  vi.setSystemTime(Date.now() + 20 * DAY_MS);
  modelCache.write("recent", [model("recent")]);
  vi.setSystemTime(Date.now() + 11 * DAY_MS);
  modelCache.write("new", [model("new")]);

  expect(modelCache.read("old")).toBeUndefined();
  await vi.waitFor(() => {
    expect(Object.keys(stored().models).toSorted()).toEqual(["new", "recent"]);
  });
  expect(Object.keys(stored().written ?? {}).toSorted()).toEqual([
    "new",
    "recent",
  ]);
});

it("keeps a list written unchanged all along, restamping it once a day", async () => {
  const { modelCache } = await load();
  const listed = vi.fn();
  const stop = publisher.subscribe("models.listed", listed);

  modelCache.write("active", [model("active")]);
  modelCache.write("active", [model("active")]);
  expect(listed).toHaveBeenCalledOnce();

  let lastDay = 0;
  for (let day = 0; day < 31; day += 1) {
    vi.setSystemTime(Date.now() + DAY_MS);
    lastDay = Date.now();
    modelCache.write("active", [model("active")]);
  }
  modelCache.write("other", [model("other")]);
  stop();

  expect(listed).toHaveBeenCalledTimes(33);
  await vi.waitFor(() => {
    expect(Object.keys(stored().models).toSorted()).toEqual([
      "active",
      "other",
    ]);
  });
  expect(stored().written?.active).toBeGreaterThanOrEqual(lastDay);
});

it("never writes over a file it can't read, answering it as cold", async () => {
  fs.writeFileSync(fileOf("video"), "{ truncated");
  const { videoModelCache } = await load();

  expect(videoModelCache.read("o")).toBeUndefined();
  videoModelCache.write("o", []);

  await vi.waitFor(() => {
    expect(log.error).toHaveBeenCalledWith(
      "Couldn't write video-model-cache.json",
      expect.anything(),
    );
  });
  expect(fs.readFileSync(fileOf("video"), "utf8")).toBe("{ truncated");
});
