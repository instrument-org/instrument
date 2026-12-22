import { MessageChannel } from "node:worker_threads";

import { overPort, serveOnPort } from "../../lib/workspace-host/link";
import { setMainClient } from "../../lib/workspace-host/main-client";
import {
  type ConfigFromMain,
  mainClientOver,
  mainLinkOver,
  type MainServices,
  serveConfigAsMain,
} from "../../lib/workspace-host/main-contract";
import { notServedYetGroup } from "../../lib/workspace-host/not-served-yet";
import {
  rethrowWireErrors,
  throwWireErrors,
} from "../../lib/workspace-host/wire-error";

/**
 * Has the workspace in this process reach `services` as the host reaches
 * main's (`setMainClient`): served with `serveConfigAsMain` over a node
 * MessageChannel, each service not given answering that main does not serve
 * it (`notServedYetGroup`). A notice that fails, or a batch of them that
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
    serveConfigAsMain(
      // `as`: only `captureException` is read of a config none of whose rows
      // is called.
      { captureException: failed } as ConfigFromMain,
      {
        copier: notServedYetGroup("services.copier"),
        hostSetup: notServedYetGroup("services.hostSetup"),
        layoutMarks: notServedYetGroup("services.layoutMarks"),
        logs: notServedYetGroup("services.logs"),
        processes: notServedYetGroup("services.processes"),
        schedules: notServedYetGroup("services.schedules"),
        shell: notServedYetGroup("services.shell"),
        ...services,
      },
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
