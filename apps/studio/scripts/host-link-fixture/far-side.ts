// The far side of check-host-link.ts: a utility process that serves a few
// procedures on the port its parent grants it, through the workspace's own
// link (`@instrument-org/workspace/workspace-host-link`).

import { serveOnPort } from "@instrument-org/workspace/workspace-host-link";
import { os } from "@orpc/server";

/** What this process uses of Electron's `process.parentPort`. */
type ParentPort = {
  once(
    event: "message",
    listener: (event: { ports: Parameters<typeof serveOnPort>[1][] }) => void,
  ): void;
};

let aborted: string[] = [];

const router = {
  aborted: os.handler(() => aborted),
  blob: os.handler(async ({ input }) => ({
    arrivedAsBlob: input instanceof Blob,
    blob: new Blob([`${await (input as Blob).text()} back`]),
  })),
  bytes: os.handler(({ input }) => ({
    arrivedAsBytes: input instanceof Uint8Array,
    bytes: input,
  })),
  hang: os.handler(
    ({ signal }) =>
      new Promise<never>((_, reject) => {
        signal?.addEventListener("abort", () => {
          aborted = [...aborted, "hang"];
          reject(new Error("Aborted"));
        });
      }),
  ),
  numbers: os.handler(async function* () {
    yield 1;
    yield new Uint8Array([2]);
  }),
};
export type FarSideRouter = typeof router;

// Electron sets it on a utility process; its type is in electron.d.ts,
// which a utility process's script does not see.
const parentPort = (process as unknown as { parentPort: ParentPort })
  .parentPort;
parentPort.once("message", ({ ports: [port] }) => {
  if (port) {
    serveOnPort(router, port, {});
  }
});
