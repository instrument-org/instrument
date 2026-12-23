import { randomUUID } from "node:crypto";
import { MessageChannel, type MessagePort } from "node:worker_threads";

import { type HostClient } from "../../lib/workspace-host/host-router";
import { overPort, serveOnPort } from "../../lib/workspace-host/link";
import { serveMain } from "../../lib/workspace-host/main-contract";
import { mainStateOf } from "../../lib/workspace-host/main-state";
import {
  HOST_PROTOCOL_VERSION,
  type HostPortGrant,
  type HostStart,
  HostResponseSchema,
  type MainServices,
} from "../../lib/workspace-host/protocol";
import {
  rethrowWireErrors,
  throwWireErrors,
} from "../../lib/workspace-host/wire-error";
import { type MainAsConfig, servicesOfConfig } from "./services-of-config";
import { createTsxWorker } from "./tsx-bash-worker";

const HOST_WORKER = new URL(
  "../../lib/workspace-host/host-worker.ts",
  import.meta.url,
);

/** One request on the control port, answered with its result or failed with its error. */
function controlClientOf(port: MessagePort) {
  let nextId = 0;
  const waiting = new Map<
    number,
    { reject: (error: Error) => void; resolve: (result: unknown) => void }
  >();
  port.on("message", (message: unknown) => {
    const answer = HostResponseSchema.safeParse(message);
    if (!answer.success || typeof answer.data.id !== "number") {
      return;
    }
    const call = waiting.get(answer.data.id);
    waiting.delete(answer.data.id);
    if ("error" in answer.data) {
      call?.reject(new Error(answer.data.error.message));
    } else {
      call?.resolve(answer.data.result);
    }
  });
  return (method: string, params?: object): Promise<unknown> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      waiting.set(id, { reject, resolve });
      port.postMessage({
        id,
        jsonrpc: "2.0",
        method,
        ...(params === undefined ? {} : { params }),
      });
    });
  };
}

/**
 * The workspace's host started from source as a worker thread of this
 * process (`host-worker.ts`), with no Electron, and this process as its
 * main: `config`'s functions and `services` served on the `main` port as
 * main serves its services (`servicesOfConfig`, `serveMain`), `hello` said on the control port,
 * and main's state read from `config` and posted whole as the first inbox
 * batch, as main posts it before the start. Answers main's client of the
 * host port; `start`, which asks for the start; and `stop`, which asks the
 * host to shut down, waits for its thread to end and closes the ports.
 */
export async function startHostWorker({
  config,
  services,
  start,
}: {
  config: MainAsConfig;
  services: Partial<MainServices>;
  start: HostStart;
}) {
  const worker = createTsxWorker(HOST_WORKER, { workerData: start });
  const exited = new Promise<number>((resolve) => {
    worker.once("exit", resolve);
  });
  // A thread that fails to load or ends before it says hello fails the start.
  const endedEarly = new Promise<never>((_resolve, reject) => {
    worker.once("error", reject);
    void exited.then((code) => {
      reject(new Error(`The host's thread ended with ${code}`));
    });
  });
  endedEarly.catch(() => undefined);
  const channels = {
    control: new MessageChannel(),
    host: new MessageChannel(),
    main: new MessageChannel(),
  };
  const grant = (data: HostPortGrant, port: MessagePort) => {
    worker.postMessage({ grant: data, port }, [port]);
  };

  const nonce = randomUUID();
  grant({ name: "control", nonce, t: "port" }, channels.control.port2);
  const control = controlClientOf(channels.control.port1);

  serveOnPort(
    serveMain(servicesOfConfig(config, services)),
    channels.main.port1,
    {},
    {
      interceptors: [throwWireErrors],
    },
  );
  grant({ name: "main", t: "port" }, channels.main.port2);

  grant({ name: "host", t: "port" }, channels.host.port2);
  const { client: host } = overPort<HostClient>(channels.host.port1, {
    interceptors: [rethrowWireErrors],
  });

  const closePorts = () => {
    for (const { port1, port2 } of Object.values(channels)) {
      port1.close();
      port2.close();
    }
  };

  let hello: unknown;
  try {
    hello = await Promise.race([
      control("hello", {
        build: start.build,
        client: "test",
        nonce,
        protocolVersion: HOST_PROTOCOL_VERSION,
      }),
      endedEarly,
    ]);
    await host.internal.inbox.post({
      messages: [{ state: mainStateOf(config), type: "mainState" }],
      seq: 1,
    });
  } catch (error) {
    // The caller has no `stop` until this returns.
    await worker.terminate();
    closePorts();
    throw error;
  }

  return {
    hello,
    host,
    start: () => control("start"),
    stop: async () => {
      // A thread that has already ended answers nothing.
      await Promise.race([control("shutdown"), exited]);
      const code = await exited;
      closePorts();
      return code;
    },
  };
}
