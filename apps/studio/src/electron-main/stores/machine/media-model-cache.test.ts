import { AIGatewayImageModel } from "@instrument-org/ai-gateway/electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { dir } = vi.hoisted(() => ({ dir: { path: "" } }));

vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { error: vi.fn() },
}));
// The store as the app makes it, in a folder of the test's own.
vi.mock("@/electron-main/stores/store", async (original) => {
  const { default: Store } =
    await original<typeof import("@/electron-main/stores/store")>();
  return {
    default: class extends Store<Record<string, unknown>> {
      constructor(options: ConstructorParameters<typeof Store>[0]) {
        super({ ...options, cwd: dir.path });
      }
    },
  };
});

beforeEach(() => {
  dir.path = fs.mkdtempSync(path.join(os.tmpdir(), "media-model-cache-"));
});
afterEach(() => {
  fs.rmSync(dir.path, { force: true, recursive: true });
});

// Only the cache's keys matter here.
const models = (id: string) =>
  [{ id }] as unknown as AIGatewayImageModel.Type[];

it("tells its listeners of each list written, but not of one written again unchanged", async () => {
  const { mediaModelCache } = await import("./media-model-cache");
  const cache = mediaModelCache({
    model: AIGatewayImageModel.Schema,
    name: "image-model-cache",
  });
  const heard = vi.fn();
  const stop = cache.onWritten(heard);

  cache.write("openrouter-home", models("a"));
  cache.write("openrouter-home", models("a"));
  cache.write("openrouter-home", models("b"));
  stop();
  cache.write("openrouter-home", models("c"));

  expect(heard).toHaveBeenCalledTimes(2);
});
