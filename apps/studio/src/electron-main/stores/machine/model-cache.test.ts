import { AIGatewayModel } from "@instrument-org/ai-gateway/schemas";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { dir } = vi.hoisted(() => ({ dir: { path: "" } }));

vi.mock("electron", () => ({ app: { getPath: () => dir.path } }));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { error: vi.fn() },
}));

const { cachedModelsOf } = await import("./model-cache");

beforeEach(() => {
  dir.path = fs.mkdtempSync(path.join(os.tmpdir(), "model-cache-"));
});
afterEach(() => {
  fs.rmSync(dir.path, { force: true, recursive: true });
});

const sonnet = AIGatewayModel.Schema.parse({
  author: "anthropic",
  canonicalId: "claude-sonnet-4.6",
  features: [],
  name: "Claude Sonnet 4.6",
  params: { provider: "openrouter", providerConfigId: "openrouter-home" },
  providerId: "anthropic/claude-sonnet-4.6",
  providerName: "Anthropic",
  tags: [],
  uri: "anthropic/claude-sonnet-4.6?provider=openrouter&providerConfigId=openrouter-home",
});

it("reads the lists the host keeps for the connections asked about, a list it can't read as cold", async () => {
  fs.writeFileSync(
    path.join(dir.path, "model-cache.json"),
    JSON.stringify({
      models: {
        broken: [{ name: "no uri" }],
        elsewhere: [sonnet],
        "openrouter-home": [sonnet],
      },
      written: { "openrouter-home": 1 },
    }),
  );

  expect(await cachedModelsOf(["openrouter-home", "broken", "gone"])).toEqual([
    sonnet,
  ]);
});

it("reads no lists where the host never kept any", async () => {
  expect(await cachedModelsOf(["openrouter-home"])).toEqual([]);
});
