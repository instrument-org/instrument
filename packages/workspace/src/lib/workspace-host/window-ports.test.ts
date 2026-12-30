import { type RouterClient } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { router as workspaceRouter } from "../../rpc";
import { publisher } from "../../rpc/publisher";
import { installReporter } from "../reporter";
import { overPort } from "./link";
import { serveWindowPort } from "./window-ports";

// The workspace's router, with a call that answers the window its context names.
const { askedFrom } = await vi.hoisted(async () => {
  const { base } = await import("../../rpc/base");
  return {
    askedFrom: base.handler(({ context }) => context.webContentsId),
  };
});
vi.mock(import("../../rpc"), async (importOriginal) => {
  const actual = await importOriginal();
  const router = { ...actual.router, askedFrom };
  return { ...actual, router };
});

type WindowClient = RouterClient<{
  workspace: typeof workspaceRouter & { askedFrom: typeof askedFrom };
}>;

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

describe("serveWindowPort", () => {
  it("answers a window's calls to the workspace with the window the port was granted for", async () => {
    const [seven, eight] = [windowPort(7), windowPort(8)];

    await expect(seven.client.workspace.askedFrom()).resolves.toBe(7);
    await expect(eight.client.workspace.askedFrom()).resolves.toBe(8);
  });

  it("aborts the calls a window was making once its port closes", async () => {
    const window = windowPort(7);
    const before = publisher.size;
    const follows = vi.spyOn(publisher, "subscribe");
    const live = await window.client.workspace.browser.live.inUse();
    await live.next();
    const ending = live.next().catch(() => undefined);
    expect(follows).toHaveBeenCalled();

    window.port.close();

    // The window's stream stopped following, as its call's signal aborted.
    await vi.waitFor(() => {
      expect(publisher.size).toBe(before);
    });
    await ending;
  });

  it("warns of a procedure with too many streams open to the window", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const window = windowPort(7);

    for (let row = 0; row < 51; row++) {
      await window.client.workspace.browser.live.inUse();
    }

    expect(warn.mock.calls).toEqual([
      [
        "RPC streams: workspace.browser.live.inUse has 51 streams open to window 7 (51 open in all)",
      ],
    ]);
  });

  it("sends main a window call's fault, named by its path", async () => {
    const captured: { error: unknown; rpcPath: unknown }[] = [];
    onTestFinished(
      installReporter((error, context) => {
        captured.push({ error, rpcPath: context?.rpcPath });
      }),
    );
    const window = windowPort(7);

    await expect(
      // Input oRPC's own schema check refuses: a fault on the window's side.
      window.client.workspace.browser.showPage({} as never),
    ).rejects.toThrow();

    expect(captured).toEqual([
      { error: expect.any(Error), rpcPath: "workspace.browser.showPage" },
    ]);
  });
});
