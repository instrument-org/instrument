import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { reachLocalAddress } from "./local-network-access";

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

function listen(): Promise<number> {
  server = createServer((socket) => socket.destroy());
  return new Promise((resolve) => {
    server?.listen(0, "127.0.0.1", () => {
      const address = server?.address();
      resolve(typeof address === "object" && address ? address.port : 0);
    });
  });
}

function freePort(): Promise<number> {
  const probe = createServer();
  return new Promise((resolve) => {
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => {
        resolve(typeof address === "object" && address ? address.port : 0);
      });
    });
  });
}

describe("reachLocalAddress", () => {
  it("answers true once a connection goes through", async () => {
    const port = await listen();
    await expect(
      reachLocalAddress(`http://127.0.0.1:${port}/config`),
    ).resolves.toBe(true);
  });

  it("keeps trying until the address answers", async () => {
    const port = await freePort();
    const reached = reachLocalAddress(`http://127.0.0.1:${port}/`, {
      intervalMs: 10,
      waitMs: 5000,
    });
    server = createServer((socket) => socket.destroy());
    server.listen(port, "127.0.0.1");
    await expect(reached).resolves.toBe(true);
  });

  it("gives up after the wait", async () => {
    const port = await freePort();
    await expect(
      reachLocalAddress(`http://127.0.0.1:${port}/`, {
        intervalMs: 5,
        waitMs: 30,
      }),
    ).resolves.toBe(false);
  });

  it("never connects for a scheme other than http or https", async () => {
    await expect(reachLocalAddress("file:///etc/hosts")).resolves.toBe(false);
  });
});
