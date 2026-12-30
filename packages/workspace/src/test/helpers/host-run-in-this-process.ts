import { MessageChannel } from "node:worker_threads";

import { hostCallContext } from "../../lib/workspace-host/host-context";
import {
  type HostClient,
  hostRouter,
} from "../../lib/workspace-host/host-router";
import { overPort, serveOnPort } from "../../lib/workspace-host/link";
import {
  rethrowWireErrors,
  throwWireErrors,
} from "../../lib/workspace-host/wire-error";

/**
 * A run of the workspace's host served in this process, for a test of main,
 * which links to it as to a run of the host process (`bindHostRun`): the
 * host's router over a node MessageChannel, on the context the host's ports
 * are served with before its workspace starts (`hostCallContext`). It
 * reaches none of main's services. `closed` fires once `close` has closed
 * the run's channel.
 */
export function hostRunInThisProcess(): {
  client: HostClient;
  close: () => void;
  closed: AbortSignal;
} {
  const channel = new MessageChannel();
  // Held open by nothing but the calls on it, as a call in process is.
  channel.port1.unref();
  channel.port2.unref();
  serveOnPort(hostRouter, channel.port2, hostCallContext(), {
    interceptors: [throwWireErrors],
  });
  const { client, closed } = overPort<HostClient>(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  return {
    client,
    close: () => {
      channel.port1.close();
      channel.port2.close();
    },
    closed,
  };
}
