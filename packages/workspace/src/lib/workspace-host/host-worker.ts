import { MessagePort, parentPort, workerData } from "node:worker_threads";
import { z } from "zod";

import { type HostPort } from "./host";
import { HOST_BAD_START_EXIT_CODE, HostStartSchema } from "./protocol";
import { runHost } from "./run-host";

/**
 * The workspace's host as a worker thread of a plain Node process, with no
 * Electron: the host `host-main.ts` runs in Studio's utility process, on
 * ports a Node process grants it. `workerData` is its start (`HostStart`),
 * and each port comes as a message `{ grant, port }`, the port handed over
 * with it, the control port first. Whoever starts it serves the main
 * contract on the `main` port, as Studio's main does.
 *
 * Pages are read into Markdown, pictures drawn and folders watched on this
 * thread, as in a test, since only Studio's build knows where those
 * workers' code is, and no watchdog watches it, since nothing here kills a
 * host that stops answering pings.
 */

/** A port granted to this thread, as its starter posts it. */
const GrantMessageSchema = z.object({
  grant: z.unknown(),
  port: z.instanceof(MessagePort),
});

/** A Node `MessagePort` as `serveHostPort` reads a port. */
class NodeHostPort implements HostPort {
  readonly #port: MessagePort;

  constructor(port: MessagePort) {
    this.#port = port;
  }

  close(): void {
    this.#port.close();
  }

  on(event: "close", listener: () => void): void;
  on(event: "message", listener: (event: { data: unknown }) => void): void;
  on(
    event: "close" | "message",
    listener: (event: { data: unknown }) => void,
  ): void {
    if (event === "close") {
      this.#port.on("close", () => {
        listener({ data: undefined });
      });
      return;
    }
    this.#port.on("message", (data: unknown) => {
      listener({ data });
    });
  }

  postMessage(message: unknown): void {
    this.#port.postMessage(message);
  }

  start(): void {
    this.#port.start();
  }
}

function exitWith(code: number, why?: string): never {
  if (why !== undefined) {
    process.stderr.write(`Workspace host thread: ${why}\n`);
  }
  // Ends this thread, not the process it is in.
  process.exit(code);
}

// Every import above has loaded by the time this line runs.
const loadedAt = Date.now();

const port = parentPort;
const start = HostStartSchema.safeParse(workerData);
if (!port || !start.success) {
  exitWith(HOST_BAD_START_EXIT_CODE, "its start could not be read");
}

runHost<MessagePort>({
  asHostPort: (granted) => new NodeHostPort(granted),
  endWithoutMain: (why) => {
    exitWith(0, why);
  },
  exit: exitWith,
  grants: (listener) => {
    port.on("message", (message: unknown) => {
      const parsed = GrantMessageSchema.safeParse(message);
      if (parsed.success) {
        listener(parsed.data.grant, parsed.data.port);
      }
    });
  },
  loadedAt,
  start: start.data,
});
