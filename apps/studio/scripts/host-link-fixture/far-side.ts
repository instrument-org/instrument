// The far side of check-host-link.ts: a utility process that serves a few
// procedures on the port its parent grants it, through the workspace's own
// link (`@instrument-org/workspace/workspace-host-link`).

import { serveOnPort } from "@instrument-org/workspace/workspace-host-link";
import { os } from "@orpc/server";

/** What this process uses of a `MessagePortMain` its parent sends. */
type GrantedPort = Parameters<typeof serveOnPort>[1] & {
  on(event: "close", listener: () => void): void;
  start(): void;
};

/** What this process uses of Electron's `process.parentPort`. */
type ParentPort = {
  on(
    event: "message",
    listener: (event: { data: unknown; ports: GrantedPort[] }) => void,
  ): void;
};

let aborted: string[] = [];
/** How many ports this process only watches have closed (`watch`). */
let watchedClosed = 0;

const router = {
  aborted: os.handler(() => aborted),
  watchedClosed: os.handler(() => watchedClosed),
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
// The first port is served; one sent as `watch`, a window's end of which
// is elsewhere, is only watched for its close.
let served = false;
parentPort.on("message", ({ data, ports: [port] }) => {
  if (!port) {
    return;
  }
  if (data === "watch") {
    port.on("close", () => {
      watchedClosed++;
    });
    port.start();
  } else if (!served) {
    served = true;
    serveOnPort(router, port, {});
  }
});
