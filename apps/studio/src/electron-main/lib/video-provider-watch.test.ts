import { type InitialRPCContext } from "@/electron-main/rpc/context";
import { publisher } from "@/electron-main/rpc/publisher";
import { gateway } from "@/electron-main/rpc/routes/gateway";
import { videoProviderConnected } from "@instrument-org/workspace/electron";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";
import { type RouterClient } from "@orpc/server";
import { RPCHandler } from "@orpc/server/message-port";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { holdVideoWake, startVideoProviderWatch } from "./video-provider-watch";

const connected = vi.hoisted(() => ({ types: [] as string[] }));

vi.mock("@/electron-main/rpc/base", async () => ({
  base: (await import("@orpc/server")).os,
}));
vi.mock("@/electron-main/lib/claude-account", () => ({
  claudeAccountStatusKnown: vi.fn(),
}));
vi.mock("@/electron-main/lib/chatgpt-account", () => ({
  refreshExpiredTokens: vi.fn(),
}));
vi.mock("@/electron-main/lib/grok-account", () => ({
  refreshExpiredGrokTokens: vi.fn(),
}));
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

const wakes = () => vi.mocked(videoProviderConnected).mock.calls.length;
/** Leaves these connected, and answers how many times the chats were woken so far. */
const connect = (...types: string[]) => {
  connected.types = types;
  publisher.publish("provider-config.updated", null);
  return wakes();
};

startVideoProviderWatch();

beforeEach(() => {
  connect();
  vi.mocked(videoProviderConnected).mockClear();
});

it("wakes the chats waiting on a video when the first connection that makes one is there, and again after the last is gone", () => {
  expect(connect("anthropic")).toBe(0);
  expect(connect("anthropic", "openrouter")).toBe(1);
  expect(connect("openrouter", "google")).toBe(1);
  expect(connect()).toBe(1);
  expect(connect("grok-account")).toBe(2);
});

describe("while a window asks which video model to use", () => {
  it("wakes the chats once, when the last window asking has its answer", () => {
    const release = holdVideoWake();
    const releaseOther = holdVideoWake();
    expect(connect("openrouter")).toBe(0);
    release();
    release();
    expect(wakes()).toBe(0);
    releaseOther();
    expect(wakes()).toBe(1);
    expect(connect("openrouter", "google")).toBe(1);
  });

  it("wakes nothing for a connection removed before the answer", () => {
    const release = holdVideoWake();
    connect("openrouter");
    connect();
    release();
    expect(wakes()).toBe(0);
    expect(connect("openrouter")).toBe(1);
  });

  it("wakes the chats for a connection replaced before the answer", () => {
    connect("openrouter");
    const release = holdVideoWake();
    connect();
    connect("google");
    expect(wakes()).toBe(1);
    release();
    expect(wakes()).toBe(2);
  });
});

describe("a window's hold", () => {
  const open = async () => {
    const { port1, port2 } = new MessageChannel();
    new RPCHandler({ gateway }).upgrade(port1, {
      // The route reads none of it.
      context: {} as InitialRPCContext,
    });
    port1.start();
    port2.start();
    const client: RouterClient<{ gateway: typeof gateway }> = createORPCClient(
      new RPCLink({ port: port2 }),
    );
    const answered = new AbortController();
    const held = await client.gateway.videoModels.live.choosing(undefined, {
      signal: answered.signal,
    });
    await held.next();
    return { answered, port: port2 };
  };

  it.each([
    [
      "the window has its answer",
      ({ answered }: Awaited<ReturnType<typeof open>>) => {
        answered.abort();
      },
    ],
    [
      "the window is gone without one",
      ({ port }: Awaited<ReturnType<typeof open>>) => {
        port.close();
      },
    ],
  ])("ends once %s", async (_when, end) => {
    const held = await open();
    expect(connect("openrouter")).toBe(0);
    end(held);
    await vi.waitFor(() => {
      expect(wakes()).toBe(1);
    });
  });
});
