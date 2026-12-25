import { type ThreadStack } from "@instrument-org/shared/thread-stacks";
import { type SupportedMessagePort } from "@orpc/client/message-port";

import { setAppExecPath } from "../app-exec-path";
import { refuseRecordsCopiesHere } from "../local-records/held-copies";
import { acceptGrant, startInHost } from "./boot";
import { type HostPort, serveHostPort } from "./host";
import { measureHostLoad } from "./host-load";
import { logPayloadTotals } from "./host-rpc-interceptors";
import { watchHostStalls } from "./host-stalls";
import { setHostStart } from "./host-start";
import { reportProcessErrors } from "./process-setup";
import { bundledBuild, HostPortGrantSchema, type HostStart } from "./protocol";

/**
 * Runs the workspace's host on this thread, for an entry that has read its
 * start: `host-main.ts` in Electron's utility process, `host-worker.ts` in a
 * plain Node worker thread. Answers `hello`, `ping`, `start` and `shutdown`
 * on the control port it is granted, hands every other port to the boot
 * (`boot.ts`), and ends through `endWithoutMain` when the control port's
 * client lets go of it and through `exit` when it asks it to shut down.
 *
 * `grants` calls its listener with each grant as it arrives, and
 * `asHostPort` gives the control port as `serveHostPort` reads it.
 * `watchdog`'s beat is called on each tick of the stall monitor, and its
 * stacks go on the stall lines.
 */
export function runHost<Port extends SupportedMessagePort>({
  asHostPort,
  endWithoutMain,
  exit,
  grants,
  loadedAt,
  start,
  watchdog,
}: {
  asHostPort: (port: Port) => HostPort;
  /** Ends the host where its client is gone, saying `why`. */
  endWithoutMain: (why: string) => void;
  /** Ends the host, saying `why` where it ends for a reason of its own. */
  exit: (code: number, why?: string) => void;
  grants: (listener: (data: unknown, port: Port | undefined) => void) => void;
  /** When the entry's script began, which `hello` answers. */
  loadedAt: number;
  /** The host's watchdog, which a host on a plain Node worker thread runs without. */
  watchdog?: {
    beat: () => number;
    stackOf: (beats: number) => ThreadStack | undefined;
  };
  start: HostStart;
}): void {
  // First, so that no error nothing catches ends the host, in the migrations
  // run before the start as anywhere else.
  reportProcessErrors(process);

  // What the workspace writes here goes out only through the copier main
  // started, never a copy of this host's own.
  refuseRecordsCopiesHere();

  setAppExecPath(start.execPath);
  setHostStart(start);

  const readLoad = measureHostLoad();

  // The host's own thread watched as main watches its: stalls logged with
  // the calls that ran.
  watchHostStalls({
    onTick: watchdog?.beat ?? (() => undefined),
    stackOf: watchdog?.stackOf,
  });
  logPayloadTotals((line) => {
    console.info(line);
  });

  grants((data, port) => {
    const grant = HostPortGrantSchema.safeParse(data);
    if (!grant.success || !port) {
      return;
    }
    if (grant.data.name !== "control") {
      try {
        acceptGrant(grant.data, port);
      } catch (error) {
        process.stderr.write(
          `Workspace host ${process.pid}: the ${grant.data.name} port it was granted failed: ${String(error)}\n`,
        );
      }
      return;
    }
    serveHostPort(asHostPort(port), {
      build: bundledBuild() ?? start.build,
      loadedAt,
      nonce: grant.data.nonce,
      // Main's port closes when main ends, before the watchdog's next look.
      onClose: () => {
        endWithoutMain("its main process let go of its port");
      },
      onShutdown: () => {
        // After the answer is on its way; main waits for the exit, not it.
        setImmediate(() => {
          exit(0);
        });
      },
      onStart: startInHost,
      pid: process.pid,
      ping: readLoad,
      processStartedAt: performance.timeOrigin,
      run: start.run,
    });
  });
}
