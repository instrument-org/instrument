import { MessageChannel } from "node:worker_threads";

import { overPort, serveOnPort } from "../../lib/workspace-host/link";
import { setMainClient } from "../../lib/workspace-host/main-client";
import {
  mainClientOver,
  mainLinkOver,
} from "../../lib/workspace-host/main-contract";
import { serveMain } from "../../lib/workspace-host/main-contract/serve-main";
import {
  rethrowWireErrors,
  throwWireErrors,
} from "../../lib/workspace-host/wire-error";
import { type MainServices } from "../../lib/workspace-host/protocol";
import { mainServicesOf, standInMain } from "./stand-in-main";

/**
 * Has the workspace in this process reach `services` as the host reaches
 * main's (`setMainClient`): served with `serveMain` over a node
 * MessageChannel, each service not given answering that main does not serve
 * it (`mainServicesOf`). A notice that fails, or a batch of them that
 * fails to post, goes to `failed`. Answers `close`, which closes the
 * channel.
 */
export function setMainServicesOverPort(
  services: Partial<MainServices>,
  failed: (error: unknown) => void,
): () => void {
  const channel = new MessageChannel();
  // Held open by nothing but the calls on it, as a call in process is.
  channel.port1.unref();
  channel.port2.unref();
  serveOnPort(
    serveMain(
      mainServicesOf(
        standInMain({ telemetry: { captureException: failed } }),
        services,
      ),
    ),
    channel.port2,
    {},
    { interceptors: [throwWireErrors] },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  setMainClient(mainClientOver(mainLinkOver(client, failed)));
  return () => {
    channel.port1.close();
    channel.port2.close();
  };
}
