import { publisher } from "@/electron-main/rpc/publisher";
import { videoProviderConnected } from "@instrument-org/workspace/electron";
import { expect, it, vi } from "vitest";

import { startVideoProviderWatch } from "./video-provider-watch";

const connected = vi.hoisted(() => ({ types: [] as string[] }));

vi.mock("./get-ai-provider-configs", () => ({
  getAIProviderConfigs: () => connected.types.map((type) => ({ type })),
}));
vi.mock(
  import("@instrument-org/workspace/electron"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    videoProviderConnected: vi.fn(),
  }),
);

it("wakes the chats waiting on a video when the first connection that makes one is there, and again after the last is gone", () => {
  const connect = (...types: string[]) => {
    connected.types = types;
    publisher.publish("provider-config.updated", null);
    return vi.mocked(videoProviderConnected).mock.calls.length;
  };
  startVideoProviderWatch();
  expect(connect("anthropic")).toBe(0);
  expect(connect("anthropic", "openrouter")).toBe(1);
  expect(connect("openrouter", "google")).toBe(1);
  expect(connect()).toBe(1);
  expect(connect("grok-account")).toBe(2);
});
