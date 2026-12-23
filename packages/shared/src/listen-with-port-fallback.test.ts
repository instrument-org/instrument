import { EventEmitter } from "node:events";
import { expect, it } from "vitest";

import { listenWithPortFallback } from "./listen-with-port-fallback";

/** A server whose bind to each port of `refused` fails with its code. */
function serverRefusing(refused: Record<number, string>) {
  return (port: number) => {
    const server = new EventEmitter();
    queueMicrotask(() => {
      const code = refused[port];
      if (code === undefined) {
        server.emit("listening");
      } else {
        server.emit(
          "error",
          Object.assign(new Error(`listen ${code}`), { code }),
        );
      }
    });
    return server;
  };
}

it("goes on to the next port past one in use", async () => {
  const bound = await listenWithPortFallback({
    basePort: 9000,
    listen: serverRefusing({ 9000: "EADDRINUSE" }),
  });

  expect(bound.port).toBe(9001);
});

// Windows refuses a port it keeps for Hyper-V or WSL with EACCES.
it.fails("goes on to the next port past one refused with EACCES", async () => {
  const bound = await listenWithPortFallback({
    basePort: 9000,
    listen: serverRefusing({ 9000: "EACCES" }),
  });

  expect(bound.port).toBe(9001);
});
