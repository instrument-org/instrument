import {
  WORKSPACE_PORT_CHANNEL,
  WORKSPACE_PORT_WANTED,
} from "@/shared/workspace-port";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it } from "vitest";

import { forwardWorkspacePorts } from "./workspace-port";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** The preload's IPC, its page's window, and what each was told. */
function preload() {
  const ipc = new EventEmitter();
  const asked: unknown[] = [];
  const posted: { message: unknown; ports: MessagePort[] }[] = [];
  const listeners: ((event: { data: unknown; source: unknown }) => void)[] = [];
  const window = {
    addEventListener: (
      _type: "message",
      listener: (event: { data: unknown; source: unknown }) => void,
    ) => {
      listeners.push(listener);
    },
    postMessage: (message: unknown, _origin: string, ports: MessagePort[]) => {
      posted.push({ message, ports });
    },
  };
  forwardWorkspacePorts({
    ipc: {
      on: (channel, listener) => ipc.on(channel, listener),
      send: (channel, nonce) => {
        asked.push([channel, nonce]);
      },
    },
    nonce: "nonce-1",
    window,
  });
  const fromPage = (data: unknown, source: unknown) => {
    for (const listener of listeners) {
      listener({ data, source });
    }
  };
  return { asked, fromPage, ipc, posted, window };
}

describe("forwardWorkspacePorts", () => {
  it("asks main with its nonce once the page says it listens, and only the page itself", () => {
    const { asked, fromPage, window } = preload();

    fromPage(WORKSPACE_PORT_WANTED, { frame: "inside the page" });
    expect(asked).toEqual([]);

    fromPage(WORKSPACE_PORT_WANTED, window);
    expect(asked).toEqual([[WORKSPACE_PORT_CHANNEL.ask, "nonce-1"]]);
  });

  it("hands the page each port main sends, with what main said beside it", () => {
    const { ipc, posted } = preload();
    const channel = new MessageChannel();
    channels.push(channel);
    const message = { nonce: "nonce-1", run: 2, type: "workspace-port" };

    ipc.emit(WORKSPACE_PORT_CHANNEL.port, { ports: [channel.port1] }, message);

    expect(posted).toEqual([{ message, ports: [channel.port1] }]);
  });
});
