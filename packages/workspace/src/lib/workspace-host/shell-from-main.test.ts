import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MessageChannel, type Worker } from "node:worker_threads";
import { noop } from "radashi";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type ChatId } from "../../schemas/chat-id";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { createTsxBashWorker } from "../../test/helpers/tsx-bash-worker";
import { createRemoteBash, setBashWorkerFactory } from "../bash-worker/client";
import {
  type FromWorker,
  GRANTED_PORT_ARGUMENT,
  type ShellPortGrant,
} from "../bash-worker/protocol";
import { createLocalBashEnv } from "../create-bash-env";
import { withShellOutputSink } from "../shell-commands/output-sink";
import { withSubprocessTreeListener } from "../subprocess-tree";
import { workDir } from "../work-dir";
import { workspaceLayout } from "../workspace-layout";
import { type MainClient } from "./main-contract";
import { acceptShellPort, shellsFromMain } from "./shell-from-main";
import { usePlaces } from "../../test/helpers/use-places";
import { type WorkspaceServices } from "../workspace-services";

// The shell compiles from source under tsx, which takes seconds the first
// time.
const WORKER_TIMEOUT_MS = 60_000;

/** A shell the stand-in main started, as main has it: its process, and what it told main. */
interface StartedShell {
  told: FromWorker[];
  worker: Worker;
}

const shells: StartedShell[] = [];
/** The port of the last shell started, until the test grants it to the host. */
let ungranted: MessageChannel["port2"] | undefined;
/** Whether the stand-in main grants each shell's port to the host at once. */
let grantAtOnce = true;
const runsAsked: number[] = [];
let root: string;
let chatId: ChatId;
let services: WorkspaceServices;

/**
 * Main as the host reaches it, with only the shell served: each start runs
 * the shell's entry in a thread, grants it one end of a channel, and grants
 * the host the other, as main does with a process and Electron's ports.
 */
const main: Pick<MainClient, "shell"> = {
  shell: {
    exited: ({ pid }) => {
      const shell = shells.find(({ worker }) => worker.threadId === pid);
      if (!shell) {
        return Promise.reject(new Error(`no shell ${pid}`));
      }
      return new Promise((resolve) => {
        shell.worker.once("exit", (code) => {
          resolve({ code });
        });
      });
    },
    start: ({ run }) => {
      runsAsked.push(run);
      const worker = createTsxBashWorker({
        argv: [GRANTED_PORT_ARGUMENT],
        name: "bash",
      });
      const shell: StartedShell = { told: [], worker };
      worker.on("message", (message: FromWorker) => {
        shell.told.push(message);
      });
      shells.push(shell);
      const { port1, port2 } = new MessageChannel();
      worker.postMessage(
        { port: port1, type: "shell-port" } satisfies ShellPortGrant,
        [port1],
      );
      if (grantAtOnce) {
        acceptShellPort(port2);
      } else {
        ungranted = port2;
      }
      return Promise.resolve({ pid: worker.threadId });
    },
  },
};

function remoteBash() {
  const options = { chatId, services, sessionId: StoreId.newSessionId() };
  return createRemoteBash(options, () => createLocalBashEnv(options));
}

function lastShell(): StartedShell {
  const shell = shells.at(-1);
  if (!shell) {
    throw new Error("no shell was started");
  }
  return shell;
}

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "shell-from-main-"));
  const chatRoot = path.join(
    workspaceLayout(root).chatsDir,
    `01k${"shell".padEnd(23, "0")}`,
  );
  await fs.mkdir(chatRoot, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(chatRoot));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(workspaceLayout(root).chatsDir),
    rootDir: WorkspaceDirSchema.parse(root),
    workFoldersDir: AbsolutePathSchema.parse(
      path.join(root, "machine", "work"),
    ),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, "machine")),
  });
  await fs.mkdir(path.join(workDir(chatId), "work"), { recursive: true });
  setBashWorkerFactory(shellsFromMain(main, 3));
});

afterAll(async () => {
  await Promise.all(shells.map(({ worker }) => worker.terminate()));
  await fs.rm(root, { force: true, recursive: true });
});

describe(
  "the shell over a port main granted",
  { timeout: WORKER_TIMEOUT_MS },
  () => {
    it("holds what the client sends until main grants the port, then runs it there", async () => {
      grantAtOnce = false;
      const run = remoteBash().exec("echo hi");
      await expect.poll(() => ungranted).toBeDefined();
      // Sent by now: the client posts its command as it makes the worker.
      await new Promise((resolve) => setImmediate(resolve));
      grantAtOnce = true;
      const port = ungranted;
      ungranted = undefined;
      if (port) {
        acceptShellPort(port);
      }

      expect(await run).toMatchObject({ exitCode: 0, stdout: "hi\n" });
      expect(runsAsked).toEqual([3]);
      // Nothing of the command went to main, which only started the shell.
      expect(lastShell().told).toEqual([]);
    });

    it("tells main, as well as its client, of each process tree it starts", async () => {
      const started: number[] = [];
      const settled: number[] = [];
      const result = await withShellOutputSink(noop, () =>
        withSubprocessTreeListener(
          {
            settled: (pid) => settled.push(pid),
            started: (pid) => started.push(pid),
          },
          () => remoteBash().exec(`node -e 'console.log(process.pid)'`),
        ),
      );

      expect(result.exitCode).toBe(0);
      expect(started).toHaveLength(1);
      expect(settled).toEqual(started);
      // Main hears on its own channel, which the command's result can outrun.
      await expect
        .poll(() =>
          lastShell().told.map((message) =>
            message.type === "tree"
              ? [message.state, message.pid]
              : message.type,
          ),
        )
        .toEqual([
          ["started", started[0]],
          ["settled", started[0]],
        ]);
    });

    it("fails what runs in a shell whose process exits, and starts another for the next command", async () => {
      const dead = lastShell();
      // Ended before it has the command, another shell would run it instead.
      let markRunning: () => void = noop;
      const running = new Promise<void>((resolve) => {
        markRunning = resolve;
      });
      const run = withShellOutputSink(noop, () =>
        withSubprocessTreeListener(
          { settled: noop, started: () => markRunning() },
          () => remoteBash().exec(`node -e 'setTimeout(() => {}, 30_000)'`),
        ),
      );
      await running;
      await dead.worker.terminate();

      await expect(run).rejects.toThrow(
        /shell stopped unexpectedly \(code 1\)/,
      );
      const after = await remoteBash().exec("echo again");
      expect(after.stdout).toBe("again\n");
      expect(lastShell()).not.toBe(dead);
      expect(runsAsked).toEqual([3, 3]);
    });
  },
);

describe("ending a shell that no longer answers", () => {
  it.each([
    { when: "once it is running", waitsForStart: true },
    { when: "while main is still starting it", waitsForStart: false },
  ])("ends its process $when", async ({ waitsForStart }) => {
    const child = spawn(process.execPath, [
      "-e",
      "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('ready')",
    ]);
    const exited = once(child, "exit");
    // Ignoring SIGTERM by now, as the shell does.
    await once(child.stdout, "data");
    const { pid } = child;
    if (pid === undefined) {
      throw new Error("the stand-in shell has no pid");
    }
    const { port1, port2 } = new MessageChannel();
    let markRunning: () => void = noop;
    const running = new Promise<void>((resolve) => {
      markRunning = resolve;
    });
    const worker = shellsFromMain(
      {
        ...main,
        shell: {
          exited: () => {
            markRunning();
            return exited.then(() => ({ code: 1 }));
          },
          start: () => {
            acceptShellPort(port2);
            return Promise.resolve({ pid });
          },
        },
      },
      3,
    )({ name: "bash" });
    const ended = new Promise((resolve) => {
      worker.on("exit", resolve);
    });
    try {
      if (waitsForStart) {
        await running;
      }
      worker.terminate();
      expect(await ended).toBe(1);
    } finally {
      child.kill("SIGKILL");
      port1.close();
    }
  });
});
