import { type RouterClient } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

import { router as workspaceRouter } from "../../rpc";
import { publisher } from "../../rpc/publisher";
import { ChatIdSchema } from "../../schemas/chat-id";
import { type WorkspaceConfig } from "../../types";
import { setWorkspaceConfig } from "../workspace-config";
import { overPort } from "./link";
import { serveWindowPort } from "./window-ports";

type WindowClient = RouterClient<{ workspace: typeof workspaceRouter }>;

const chatId = ChatIdSchema.parse("2026-09-26-garden-plan");

const channels: MessageChannel[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** A window's port as main grants it: the host serving one end, the page calling over the other. */
function windowPort(webContentsId: number) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveWindowPort(channel.port2, webContentsId);
  return {
    client: overPort<WindowClient>(channel.port1).client,
    port: channel.port1,
  };
}

/** Tells the window `window` to close a tab, as the agent's ask of a window's tabs does. */
function askWindow(window: number, tabId: string) {
  publisher.publish("window.tab", {
    action: { kind: "close", tabId },
    chatId,
    id: chatId,
    requestId: `close-${tabId}`,
    window,
  });
}

/** Settles once the workspace's events have been followed `count` times since `follows` began counting. */
async function followed(
  follows: { mock: { calls: unknown[] } },
  count: number,
): Promise<void> {
  await vi.waitFor(() => {
    expect(follows.mock.calls).toHaveLength(count);
  });
}

describe("serveWindowPort", () => {
  it("answers a window's calls to the workspace with the window the port was granted for", async () => {
    const seven = windowPort(7);
    const eight = windowPort(8);
    const follows = vi.spyOn(publisher, "subscribe");
    const sevenAsks = await seven.client.workspace.window.events.tab();
    const eightAsks = await eight.client.workspace.window.events.tab();
    const sevenNext = sevenAsks.next();
    const eightNext = eightAsks.next();
    await followed(follows, 2);

    askWindow(7, "for-seven");
    askWindow(8, "for-eight");

    await expect(sevenNext).resolves.toMatchObject({
      value: { requestId: "close-for-seven" },
    });
    await expect(eightNext).resolves.toMatchObject({
      value: { requestId: "close-for-eight" },
    });
  });

  it("aborts the calls a window was making once its port closes", async () => {
    const window = windowPort(7);
    const follows = vi.spyOn(publisher, "subscribe");
    const asks = await window.client.workspace.window.events.tab();
    const ending = asks.next().catch(() => undefined);
    await followed(follows, 1);

    window.port.close();

    // The window's stream stopped following, as its call's signal aborted.
    await vi.waitFor(() => {
      expect(publisher.size).toBe(0);
    });
    await ending;
  });

  it("sends main a window call's fault, named by its path", async () => {
    const captured: { error: unknown; rpcPath: unknown }[] = [];
    setWorkspaceConfig({
      captureException: (error: unknown, context?: { rpcPath?: unknown }) => {
        captured.push({ error, rpcPath: context?.rpcPath });
      },
    } as unknown as WorkspaceConfig);
    const window = windowPort(7);

    await expect(
      // Input oRPC's own schema check refuses: a fault on the window's side.
      window.client.workspace.window.tabDone({} as never),
    ).rejects.toThrow();

    expect(captured).toEqual([
      { error: expect.any(Error), rpcPath: "workspace.window.tabDone" },
    ]);
  });
});
