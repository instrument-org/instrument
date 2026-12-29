import { createPayloadAlarms } from "@instrument-org/shared/rpc-payload-alarms";
import { mapEventIterator } from "@orpc/client";
import { type SupportedMessagePort } from "@orpc/client/message-port";

import { router as workspaceRouter } from "../../rpc";
import { isReportableRPCError } from "../../rpc/report-policy";
import { hasReporter, report } from "../reporter";
import { hostCallContext } from "./host-context";
import {
  breadcrumbCalls,
  meterPayloads,
  trackCallsForStalls,
} from "./host-rpc-interceptors";
import { isStream, serveOnPort, type ServedCallInterceptor } from "./link";

/**
 * What a window reaches over its port: the workspace's router, at the path
 * main's own router mounts it (`workspace`), so a window's client calls it
 * by the same paths whichever process answers.
 */
const windowRouter = { workspace: workspaceRouter };

/**
 * Records an error a window's call failed with as main records one it
 * serves (`rpc/initialize.ts`): what the report policy calls a fault, sent
 * to main through the host's reporter (`report`), and never an abort the
 * window asked for. One thrown before the start installs the reporter is
 * only passed on.
 */
const captureWindowCallErrors: ServedCallInterceptor = async ({
  next,
  path,
  signal,
}) => {
  const capture = (error: unknown) => {
    if (isReportableRPCError(error) && hasReporter()) {
      report(error, {
        mechanism: "rpc",
        rpcPath: path.join("."),
      });
    }
  };
  let output: unknown;
  try {
    output = await next();
  } catch (error) {
    if (!(signal?.aborted && signal.reason === error)) {
      capture(error);
    }
    throw error;
  }
  return isStream(output)
    ? mapEventIterator(output, {
        error: (error) => {
          if (!(signal?.aborted && signal.reason === error)) {
            capture(error);
          }
          return Promise.resolve(error);
        },
        value: (item) => Promise.resolve(item),
      })
    : output;
};

/**
 * Serves the workspace's router to one window over the port main granted
 * for it, named by its `webContents` id, which every call from the port
 * carries in its context: the id comes from the grant, never from a call.
 * Each call is noted for the host's stall monitor and as a breadcrumb, and
 * what it sends the window is added to the payload totals and held to the
 * limits past which main's log has a warning (`createPayloadAlarms`).
 * Once the port closes, as when the window closes or loads again, every
 * call it was making sees its signal abort.
 */
export function serveWindowPort(
  port: SupportedMessagePort,
  webContentsId: number,
): void {
  const alarms = createPayloadAlarms({
    warn: (line) => {
      console.warn(line);
    },
    window: webContentsId,
  });
  const { closed } = serveOnPort(
    windowRouter,
    port,
    hostCallContext(webContentsId),
    {
      interceptors: [
        trackCallsForStalls,
        breadcrumbCalls,
        meterPayloads(alarms),
        captureWindowCallErrors,
      ],
    },
  );
  closed.addEventListener(
    "abort",
    () => {
      alarms.closed();
    },
    { once: true },
  );
}
