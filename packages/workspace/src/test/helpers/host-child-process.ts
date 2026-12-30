import { flushCompileCache } from "node:module";
import { MessageChannel, type MessagePort } from "node:worker_threads";

import { HostStartSchema } from "../../lib/workspace-host/protocol";
import { runHost } from "../../lib/workspace-host/run-host";
import { type CrashPoint } from "./crash-points";

/**
 * The entry of the workspace's host in a plain Node process of its own, for
 * a test that ends one with a signal: the host `host-main.ts` runs in
 * Studio's utility process, on its main thread as there. Its argument is its
 * start (`HostStart`) as JSON. What each port granted it carries goes over
 * the process's own channel, since a Node process can hand another none of
 * its ports.
 */

/** A message of a port granted to the host, by the grant's number. */
export interface PortMessage {
  data: unknown;
  port: number;
  type: "message";
}

/** What the test's process sends this one. */
export type ToHostChild =
  | { point: CrashPoint; type: "crash-at" }
  | { grant: unknown; port: number; type: "grant" }
  | PortMessage;

const loadedAt = Date.now();
const ports = new Map<number, MessagePort>();

runHost<MessagePort>({
  asHostPort: (port) => ({
    close: () => {
      port.close();
    },
    on: (
      event: "close" | "message",
      listener: (event: { data: unknown }) => void,
    ) => {
      port.on(event, (data: unknown) => {
        listener({ data });
      });
    },
    postMessage: (message) => {
      port.postMessage(message);
    },
    start: () => {
      port.start();
    },
  }),
  endWithoutMain: () => process.exit(0),
  exit: (code) => process.exit(code),
  grants: (listener) => {
    process.on("message", (message: ToHostChild) => {
      if (message.type === "message") {
        ports.get(message.port)?.postMessage(message.data);
        return;
      }
      if (message.type === "crash-at") {
        // Heard where `crash-points.ts` was loaded first.
        process.emit("crash-at" as never, message.point as never);
        return;
      }
      const { grant, port } = message;
      const { port1, port2 } = new MessageChannel();
      ports.set(port, port1);
      port1.on("message", (data: unknown) => {
        process.send?.({ data, port, type: "message" } satisfies PortMessage);
      });
      listener(grant, port2);
    });
  },
  loadedAt,
  start: HostStartSchema.parse(JSON.parse(process.argv[2] ?? "")),
});

// Written now, since a signal leaves no time to.
flushCompileCache();

// The test's process is gone.
process.once("disconnect", () => {
  process.exit(0);
});
