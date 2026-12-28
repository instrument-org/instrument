import {
  type HostPortGrant,
  type HostStart,
} from "@instrument-org/workspace/workspace-host-protocol";
import { type ChildProcess, fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import { build } from "vite";

import {
  type PortMessage,
  type ToHostChild,
} from "../../../../packages/workspace/src/test/helpers/host-child-process";
import { GLOBAL_DEFINES } from "../../../../packages/workspace/scripts/lib/define-globals";
import { HOST_PROTOCOL_VERSION } from "../../../../packages/workspace/src/lib/workspace-host/protocol";

const WORKSPACE_SRC = fileURLToPath(
  new URL("../../../../packages/workspace/src/", import.meta.url),
);

/**
 * Builds the workspace's host from source into `outDir` and answers its
 * file's path: in one file, which a process loads in about half a second
 * where the source takes several, with every dependency left where it is
 * installed. A `replaced` text of a source file is built as what it is
 * replaced with, and one that is not there fails the build.
 */
export async function buildHost(
  outDir: string,
  replaced: { file: string; from: string; to: string }[] = [],
): Promise<string> {
  await build({
    build: {
      minify: false,
      outDir,
      rolldownOptions: { output: { entryFileNames: "host.mjs" } },
      ssr: path.join(WORKSPACE_SRC, "test/helpers/host-child-process.ts"),
      target: "esnext",
    },
    configFile: false,
    define: Object.fromEntries(
      Object.entries(GLOBAL_DEFINES).map(([name, value]) => [
        name,
        JSON.stringify(value),
      ]),
    ),
    logLevel: "error",
    plugins: [
      {
        enforce: "pre",
        name: "installed-where-they-are",
        async resolveId(id, importer) {
          if (
            importer === undefined ||
            isBuiltin(id) ||
            /^(?:[./]|@instrument-org\/)/.test(id)
          ) {
            return null;
          }
          const found = await this.resolve(id, importer, { skipSelf: true });
          return found && { external: true, id: pathToFileURL(found.id).href };
        },
        transform(code, id) {
          const here = replaced.filter(
            ({ file }) => path.join(WORKSPACE_SRC, file) === id,
          );
          return here.reduce((text, { file, from, to }) => {
            if (!text.includes(from)) {
              throw new Error(`${file} has no ${from}`);
            }
            return text.replace(from, to);
          }, code);
        },
      },
    ],
    root: path.join(WORKSPACE_SRC, ".."),
    ssr: { noExternal: true },
  });
  return path.join(outDir, "host.mjs");
}

/** A run of the host in a process of its own, as main is given one (`HostRun`). */
export interface HostProcess {
  /** Settles once the process ended and every port to it closed. */
  ended: Promise<void>;
  grant: (grant: HostPortGrant, port: MessagePort) => void;
  /** Settles once it answered `hello`. */
  hello: Promise<void>;
  /** Ends it at once, with SIGKILL. */
  kill: () => void;
  pid: number;
  run: number;
  /** Has it start the workspace, and settles once it has. */
  start: () => Promise<void>;
}

/**
 * Starts a process with the host built at `entry` (`buildHost`) and says
 * `hello` to it. Its ports are Node's own at this end, each closed as the
 * process ends, as a port's other end is when a process of Electron's ends.
 */
export function startHostProcess(entry: string, start: HostStart): HostProcess {
  const child: ChildProcess = fork(entry, [JSON.stringify(start)], {
    env: {
      ...process.env,
      NODE_COMPILE_CACHE: path.join(path.dirname(entry), "compiled"),
    },
    serialization: "advanced",
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const ports: MessagePort[] = [];
  let hasEnded = false;
  const send = (message: ToHostChild) => {
    if (!hasEnded) {
      child.send(message, () => undefined);
    }
  };
  const ended = new Promise<void>((resolve) => {
    child.once("exit", () => {
      hasEnded = true;
      for (const port of ports) {
        port.close();
      }
      resolve();
    });
  });
  child.on("message", ({ data, port }: PortMessage) => {
    ports[port]?.postMessage(data);
  });
  const grant = (data: HostPortGrant, granted: MessagePort) => {
    const port = ports.push(granted) - 1;
    granted.on("message", (message: unknown) => {
      send({ data: message, port, type: "message" });
    });
    send({ grant: data, port, type: "grant" });
  };

  const nonce = randomUUID();
  const control = new MessageChannel();
  grant({ name: "control", nonce, t: "port" }, control.port2);
  let asked = 0;
  const ask = (method: string, params?: object) => {
    const id = asked++;
    return new Promise<void>((resolve, reject) => {
      const answered = (answer: { error?: unknown; id: number }) => {
        if (answer.id !== id) {
          return;
        }
        control.port1.off("message", answered);
        if (answer.error === undefined) {
          resolve();
        } else {
          reject(new Error(JSON.stringify(answer.error)));
        }
      };
      control.port1.on("message", answered);
      void ended.then(() => {
        reject(new Error(`The host ended before it answered ${method}`));
      });
      control.port1.postMessage({
        id,
        jsonrpc: "2.0",
        method,
        ...(params && { params }),
      });
    });
  };
  const hello = ask("hello", {
    build: start.build,
    client: "test",
    nonce,
    protocolVersion: HOST_PROTOCOL_VERSION,
  });
  hello.catch(() => undefined);

  return {
    ended,
    grant,
    hello,
    kill: () => {
      child.kill("SIGKILL");
    },
    pid: child.pid ?? 0,
    run: start.run,
    start: () => ask("start"),
  };
}
