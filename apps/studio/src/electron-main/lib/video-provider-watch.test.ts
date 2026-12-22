import { publisher } from "@/electron-main/rpc/publisher";
import { expect, it, vi } from "vitest";

import { startVideoProviderWatch } from "./video-provider-watch";
import { postToHost } from "./workspace-host-client";

const connected = vi.hoisted(() => ({ types: [] as string[] }));

vi.mock("./get-ai-provider-configs", () => ({
  getAIProviderConfigs: () => connected.types.map((type) => ({ type })),
}));
vi.mock("./workspace-host-client", () => ({ postToHost: vi.fn() }));

it("wakes the chats waiting on a video when the first connection that makes one is there, and again after the last is gone", () => {
  const connect = (...types: string[]) => {
    connected.types = types;
    publisher.publish("provider-config.updated", null);
    return vi
      .mocked(postToHost)
      .mock.calls.filter(([{ type }]) => type === "videoProviderConnected")
      .length;
  };
  startVideoProviderWatch();
  expect(connect("anthropic")).toBe(0);
  expect(connect("anthropic", "openrouter")).toBe(1);
  expect(connect("openrouter", "google")).toBe(1);
  expect(connect()).toBe(1);
  expect(connect("grok-account")).toBe(2);
});
