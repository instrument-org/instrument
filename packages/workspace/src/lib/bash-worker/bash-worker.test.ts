import { createMemoryAppsConfig } from "../apps/memory-config";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type Worker } from "node:worker_threads";
import { noop } from "radashi";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { type ChatId } from "../../schemas/chat-id";
import { type ChannelAnswer } from "../capabilities/channel";
import { setChatProject } from "../chat/chats";
import { createProject } from "../chat/projects";
import { folderReach } from "../chat/folder-reach";
import { chatGrants } from "../chat/grants";
import { beginTurnFileVersions, takeOriginals } from "../chat/turn-originals";
import { keptReader } from "../chat/version-records";
import { writingChatRecords } from "../records/chat-records";
import { logFileName } from "../records/file-names";
import { recordLine } from "../records/record";
import { DEVICE_A, header } from "../records/test-records";
import { markChat } from "../../test/helpers/chat-marks";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { docxBytes } from "../../test/helpers/office-bytes";
import { createTsxBashWorker } from "../../test/helpers/tsx-bash-worker";
import {
  type BashEnvOptions,
  type BashRunner,
  createLocalBashEnv,
} from "../create-bash-env";
import { resolveChat, chatDir, judgeChatAgain } from "../record-folders";
import { workDir } from "../work-dir";
import { CommandRuns, withCommandRuns } from "../shell-commands/command-runs";
import { withShellOutputSink } from "../shell-commands/output-sink";
import {
  SubprocessTreeTerminationError,
  withSubprocessTreeListener,
} from "../subprocess-tree";
import { withTurnContext } from "../turn-context";
import { shellPath } from "../workspace-fs-layout";
import { workspaceLayout } from "../workspace-layout";
import { getWorkspaceSkillsDir } from "../workspace-skills-dir";
import {
  beginSetupChangeTracking,
  consumeSetupChanges,
} from "../setup-changes";
import { createRemoteBash, setBashWorkerFactory } from "./client";
import { fromWireError, type FromWorker, toWireError } from "./protocol";
import { spyOnReports } from "../../test/helpers/report-spy";
import { usePlaces } from "../../test/helpers/use-places";
import { type WorkspaceServices } from "../workspace-services";

const apps = createMemoryAppsConfig();

// The worker compiles from source under tsx, which takes seconds the first
// time; the shared worker is warm for every test after the first.
const WORKER_TIMEOUT_MS = 60_000;

const workers: Worker[] = [];
let root: string;
let chatId: ChatId;
let services: WorkspaceServices;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "bash-worker-"));
  const chatRoot = path.join(
    workspaceLayout(root).chatsDir,
    `01k${"worker".padEnd(23, "0")}`,
  );
  // Its session's log names it, so the chat is found again on disk after a
  // test below reads the index afresh.
  const session = StoreId.newSessionId();
  await fs.mkdir(chatRoot, { recursive: true });
  await fs.writeFile(
    path.join(chatRoot, logFileName(session, DEVICE_A)),
    recordLine(header(0, { device: DEVICE_A, id: session })),
  );
  ({ chatId, services } = createMockChatConfigForDir(chatRoot));
  // Each chat works in a folder of its own in the machine folder, apart from
  // its records, as the app keeps them.
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(workspaceLayout(root).chatsDir),
    rootDir: WorkspaceDirSchema.parse(path.join(root)),
    workFoldersDir: AbsolutePathSchema.parse(
      path.join(root, "machine", "work"),
    ),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, "machine")),
  });
  await fs.mkdir(path.join(workDir(chatId), "work"), { recursive: true });
  setBashWorkerFactory((workerOptions) => {
    const worker = createTsxBashWorker(workerOptions);
    workers.push(worker);
    return worker;
  });
  await remoteBash().exec("true");
}, WORKER_TIMEOUT_MS);

afterAll(async () => {
  await Promise.all(workers.map((worker) => worker.terminate()));
  await fs.rm(root, { force: true, recursive: true });
});

function currentWorker() {
  const worker = workers.at(-1);
  if (!worker) {
    throw new Error("no bash worker was started");
  }
  return worker;
}

/**
 * Whether the process is still running. A child whose worker died is never
 * reaped, so it lingers as a zombie that `kill(pid, 0)` still reports.
 * Windows keeps no zombies, so there `kill(pid, 0)` answers.
 */
function isAlive(pid: number) {
  if (process.platform === "win32") {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
  const state = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], {
    encoding: "utf8",
  }).stdout.trim();
  return state !== "" && !state.startsWith("Z");
}

/** The pid of the next process tree the current worker reports starting. */
function nextTreePid() {
  return new Promise<number>((resolve) => {
    const worker = currentWorker();
    const onMessage = (message: FromWorker) => {
      if (message.type === "tree" && message.state === "started") {
        worker.off("message", onMessage);
        resolve(message.pid);
      }
    };
    worker.on("message", onMessage);
  });
}

function options(): BashEnvOptions {
  return { services, sessionId: StoreId.newSessionId(), chatId };
}

/** Answers a script's `instrument` with what it was called with, or refuses `no.*`. */
const echo: ChannelAnswer = (request) =>
  Promise.resolve(
    request.kind === "describe"
      ? { capabilities: [] }
      : request.capability.startsWith("no.")
        ? {
            error: {
              kind: "refused",
              message: `refused ${request.capability}`,
            },
          }
        : { result: { args: request.args, capability: request.capability } },
  );

function remoteBash(bashOptions = options()) {
  return createRemoteBash(
    bashOptions,
    () => createLocalBashEnv(bashOptions),
    echo,
  );
}

describe("bash worker", { timeout: WORKER_TIMEOUT_MS }, () => {
  it("runs the interpreter in the worker", async () => {
    const result = await remoteBash().exec(
      "cd work && echo hi > a.txt && cat a.txt && pwd",
    );
    expect(result).toMatchObject({
      exitCode: 0,
      stdout: `hi\n${shellPath(workDir(chatId))}/work\n`,
    });
    expect(result.metadata?.commands).toEqual(["cd", "echo", "cat", "pwd"]);
  });

  it("writes output too large to send to the spill file and sends its head and tail", async () => {
    const spillTo = path.join(workDir(chatId), "tool-output", "large.log");
    const result = await remoteBash().exec("seq 1 300000", { spillTo });
    const written = await fs.readFile(spillTo, "utf8");
    expect(written.trimEnd().split("\n").at(-1)).toBe("300000");
    expect(result.spilled?.totalBytes).toBe(Buffer.byteLength(written));
    expect(result.stdout.length).toBeLessThan(21 * 1024);
  });

  // The worker has no projects store: main reads the projects for it.
  it("reads documents, asking for nothing only main has", async () => {
    await fs.writeFile(
      path.join(workDir(chatId), "work", "kite.docx"),
      docxBytes("<w:p><w:r><w:t>red kite</w:t></w:r></w:p>"),
    );
    expect(
      await remoteBash().exec("documents search -l kite work"),
    ).toMatchObject({ exitCode: 0, stdout: "work/kite.docx\n" });
  });

  it("names the folder of the project the chat is filed under", async () => {
    const made = await chatFor();
    await fs.mkdir(workDir(made), { recursive: true });
    const site = await fs.mkdtemp(path.join(root, "site-"));
    const project = await createProject({ folder: site, name: "Site" });
    expect(await setChatProject(made, project.id)).toBe(true);

    expect(
      await remoteBash({
        chatId: made,
        services,
        sessionId: StoreId.newSessionId(),
      }).exec('echo "$INSTRUMENT_PROJECT"'),
    ).toMatchObject({ exitCode: 0, stdout: `${shellPath(site)}\n` });
  });

  it("runs a main-thread command the same as on the main thread", async () => {
    const bashOptions = options();
    const local = await createLocalBashEnv(bashOptions);
    const command = "cd work && jobs; echo exit=$?; pwd";
    const [remote, onMain] = await Promise.all([
      remoteBash(bashOptions).exec(command),
      local.exec(command),
    ]);
    expect(remote.stdout).toBe(onMain.stdout);
    expect(remote.exitCode).toBe(onMain.exitCode);
  });

  it("reports the folder a program started in", async () => {
    const runs = new CommandRuns();
    const bashOptions = options();
    const result = await withCommandRuns(runs, () =>
      remoteBash(bashOptions).exec(
        "mkdir -p beds && cd beds && node -e 0 && pwd",
      ),
    );
    expect(runs.usedPaths().map((used) => shellPath(used))).toContain(
      result.stdout.trim(),
    );
  });

  it("records what answered each command, in the worker and on main", async () => {
    const runs = new CommandRuns();
    await withCommandRuns(runs, () =>
      remoteBash().exec("for i in 1 2; do cat /dev/null; done; jobs; jobs"),
    );
    expect(runs.rows()).toMatchInlineSnapshot(`
      [
        {
          "count": 2,
          "name": "cat",
          "source": "builtin",
        },
        {
          "count": 2,
          "name": "jobs",
          "source": "instrument",
        },
      ]
    `);
  });

  it("records on main that a program failed while the command runs on", async () => {
    const runs = new CommandRuns();
    const bashOptions = options();
    const go = path.join(workDir(bashOptions.chatId), "go-on");
    // Its `sleep` has run before, so no new row comes after the failure.
    const running = withCommandRuns(runs, () =>
      remoteBash(bashOptions).exec(
        "sleep 0; node -e 'process.exit(3)'; until [ -e go-on ]; do sleep 0.02; done",
      ),
    );
    await vi.waitFor(
      () => {
        expect(runs.rows()).toContainEqual(
          expect.objectContaining({ exitCode: 3, failed: 1, name: "node" }),
        );
      },
      { timeout: 10_000 },
    );
    await fs.writeFile(go, "");
    await running;
  });

  it.skipIf(process.platform === "win32")(
    "asks the main thread whether a program is the command line of an app not yet connected",
    async () => {
      const bin = await fs.mkdtemp(path.join(root, "bin-"));
      await fs.writeFile(path.join(bin, "obsidian"), "#!/bin/sh\necho ran\n", {
        mode: 0o755,
      });
      const result = await remoteBash().exec(
        `PATH="${shellPath(bin)}:$PATH" obsidian version`,
      );
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("instrument app catalog obsidian");
    },
  );

  it("runs an `instrument` subcommand on the main thread", async () => {
    const bashOptions = options();
    const local = await createLocalBashEnv(bashOptions);
    const command = "instrument app list | head -1; instrument | head -1";
    const [remote, onMain] = await Promise.all([
      remoteBash(bashOptions).exec(command),
      local.exec(command),
    ]);
    expect(remote.stdout).toBe(onMain.stdout);
    expect(remote.stdout).toContain("Usage: instrument <command> ...");
  });

  it("answers a script's instrument calls on the main thread", async () => {
    const result = await remoteBash().exec(
      `node --input-type=module -e 'console.log(JSON.stringify(await instrument.apps["my-app"].list({ page: 2 }))); console.log(JSON.stringify(await instrument.app("my-app", { wait: false }).list())); try { await instrument.no.way(); } catch (error) { console.log(error.message); }'`,
    );
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatchInlineSnapshot(`
      "{"args":{"app":"my-app","args":{"page":2},"tool":"list"},"capability":"apps.call"}
      {"args":{"app":"my-app","no_wait":true,"args":{},"tool":"list"},"capability":"apps.call"}
      refused no.way
      "
    `);
  });

  // Neither command starts the CLI: the shell's own command answers both.
  it("runs a script's browser command in the main thread's shell, as it runs the worker's own", async () => {
    const bashOptions = options();
    const bash = createRemoteBash(bashOptions, () =>
      createLocalBashEnv(bashOptions),
    );
    const typed = await bash.exec("agent-browser close; agent-browser --help");
    const result = await bash.exec(
      `node --input-type=module -e 'try { await instrument.browser("close"); } catch (error) { process.stderr.write(error.stderr); } process.stdout.write(await instrument.browser("--help"));'`,
    );
    expect(result.stderr).toBe(typed.stderr);
    expect(result.stderr).toBe(
      "agent-browser: subcommand 'close' is not available in this environment.\n",
    );
    expect(result.stdout).toBe(typed.stdout);
  });

  it("credits a skill written from the shell to the turn that wrote it", async () => {
    const bashOptions = options();
    const turn = { id: chatId, sessionId: bashOptions.sessionId };
    beginSetupChangeTracking(turn);
    const skill = `${shellPath(getWorkspaceSkillsDir())}/tracked`;

    await withTurnContext(turn, () =>
      remoteBash(bashOptions).exec(
        `mkdir -p ${skill} && echo body > ${skill}/SKILL.md`,
      ),
    );

    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([
      { change: "added", kind: "skill", name: "tracked" },
    ]);
  });

  it("keeps what a write replaces for the turn on main", async () => {
    const bashOptions = options();
    const turn = { id: chatId, sessionId: bashOptions.sessionId };
    const file = path.join(getWorkspaceSkillsDir(), "kept", "SKILL.md");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "before\n");
    beginTurnFileVersions(
      bashOptions.sessionId,
      keptReader(bashOptions.chatId),
    );

    await withTurnContext(turn, () =>
      remoteBash(bashOptions).exec(`echo after > ${shellPath(file)}`),
    );

    const [original] = takeOriginals(bashOptions.sessionId).files;
    await expect(fs.readFile(original?.copy ?? "", "utf8")).resolves.toBe(
      "before\n",
    );
    await expect(fs.readFile(file, "utf8")).resolves.toBe("after\n");
  });

  it("grants the chat a new home folder on main before the line goes on", async () => {
    const home = path.join(root, "home");
    await fs.mkdir(home, { recursive: true });
    vi.stubEnv("HOME", home);
    // Where Windows reads the home folder from.
    vi.stubEnv("USERPROFILE", home);
    try {
      const folder = path.join(home, "bakery-site");
      const result = await remoteBash({
        ...options(),
        folders: await folderReach(chatId),
      }).exec(
        `mkdir ${shellPath(folder)} && echo hi > ${shellPath(folder)}/a.txt`,
      );
      expect(result).toMatchObject({ exitCode: 0, stderr: "" });
      expect(
        (await chatGrants(chatId)).map((grant) => [grant.path, grant.source]),
      ).toEqual([[folder, "made"]]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.skipIf(process.platform === "win32")(
    "finds programs on the PATH main has when the command starts",
    async () => {
      // The login shell's PATH reaches main after the worker has started.
      const bin = path.join(root, "later-bin");
      await fs.mkdir(bin, { recursive: true });
      await fs.writeFile(path.join(bin, "zz-later"), "#!/bin/sh\n", {
        mode: 0o755,
      });
      const before = process.env.PATH;
      process.env.PATH = `${bin}:${before ?? ""}`;
      try {
        const result = await remoteBash().exec("which zz-later");
        expect(result.stdout).toBe(`${path.join(bin, "zz-later")}\n`);
      } finally {
        process.env.PATH = before;
      }
    },
  );

  it("finds a chat made after the worker started", async () => {
    const made = await chatFor();
    const dir = workDir(made);
    await fs.mkdir(path.join(dir, "work"), { recursive: true });
    await fs.writeFile(path.join(dir, "work", "here.txt"), "inside the chat\n");

    const result = await remoteBash({
      services,
      sessionId: StoreId.newSessionId(),
      chatId: made,
    }).exec("cat work/here.txt");
    expect(result.stdout).toBe("inside the chat\n");
  });

  it("runs in the record main resolved, without reading the index itself", async () => {
    const made = await chatFor();
    const dir = workDir(made);
    await fs.mkdir(path.join(dir, "work"), { recursive: true });
    await fs.writeFile(path.join(dir, "work", "here.txt"), "handed\n");
    // A scan of the disk now skips the chat, whose records name no session;
    // only main's index, read before they went, still knows where it is.
    expect(resolveChat(made)).toBe(made);
    await writingChatRecords()?.close(made);
    for (const name of await fs.readdir(chatDir(made))) {
      await fs.rm(path.join(chatDir(made), name), { recursive: true });
    }

    const result = await remoteBash({
      services,
      sessionId: StoreId.newSessionId(),
      chatId: made,
    }).exec("cat work/here.txt");
    expect(result.stdout).toBe("handed\n");
  });

  it("closes the folder of a chat deleted since the worker started", async () => {
    const [kept, deleted] = [await chatFor(), await chatFor()];
    const folders = [kept, deleted].map(chatDir);
    for (const folder of folders) {
      await fs.writeFile(path.join(folder, "said.txt"), "here\n");
    }
    const bash = remoteBash({
      services,
      sessionId: StoreId.newSessionId(),
      chatId,
    });
    const read = () =>
      Promise.all(
        folders.map(async (folder) => {
          const { stdout } = await bash.exec(
            `cat '${shellPath(folder)}/said.txt'`,
          );
          return stdout;
        }),
      );
    expect(await read()).toEqual(["here\n", "here\n"]);

    await markChat(chatDir(deleted), "delete");
    expect(await judgeChatAgain(deleted)).toBe(true);

    expect(await read()).toEqual(["here\n", ""]);
  });

  // A chat's records sit in the workspace, apart from the work folder its
  // shell starts in: the agent reads what the person sent and writes its
  // handoff notes there, and meets nothing else of them. `<record>` stands for
  // the chat's record folder.
  describe("a chat's records", () => {
    let recordChat: ChatId;
    let record: string;
    let log: string;
    let chatBash: (command: string) => ReturnType<BashRunner["exec"]>;

    beforeAll(async () => {
      recordChat = await chatFor();
      record = chatDir(recordChat);
      await fs.writeFile(path.join(record, "chat.db"), "the conversation");
      await fs.mkdir(path.join(record, "attachments"), { recursive: true });
      // Made by the app before the agent is told where its notes go.
      await fs.mkdir(path.join(record, "notes"), { recursive: true });
      await fs.writeFile(
        path.join(record, "attachments", "sent.json"),
        '{"sent":"by the person"}',
      );
      await fs.mkdir(path.join(workDir(recordChat), "work"), {
        recursive: true,
      });
      const bashOptions: BashEnvOptions = {
        role: "chat",
        services,
        sessionId: StoreId.newSessionId(),
        chatId: recordChat,
      };
      log =
        (await fs.readdir(record)).find((name) => name.endsWith(".jsonl")) ??
        "";
      const bash = remoteBash(bashOptions);
      chatBash = (command) =>
        bash.exec(
          command
            .replaceAll("<record>", shellPath(record))
            .replaceAll("<log>", log),
        );
    });

    it("starts in the work folder", async () => {
      const result = await chatBash("pwd");
      expect(result.stdout).toBe(`${shellPath(workDir(recordChat))}\n`);
    });

    it("reads what the person sent, and copies it into the work folder", async () => {
      const result = await chatBash(
        "cat <record>/attachments/sent.json && cp <record>/attachments/sent.json work/kept.json && cat work/kept.json",
      );
      expect(result).toMatchObject({
        exitCode: 0,
        stdout: '{"sent":"by the person"}{"sent":"by the person"}',
      });
    });

    it.each([
      `echo '{}' > <record>/attachments/sent.json`,
      `rm -f <record>/attachments/sent.json`,
      `mv <record>/attachments/sent.json work/moved.json`,
    ])("leaves what the person sent untouched by %s", async (command) => {
      // A refused redirection rejects rather than reporting an exit code.
      await chatBash(command).catch(noop);
      await expect(
        fs.readFile(path.join(record, "attachments", "sent.json"), "utf8"),
      ).resolves.toBe('{"sent":"by the person"}');
    });

    // Every chat's records are open to reading, and closed to changes.
    it.each([`<record>/<log>`, `<record>/chat.db`])(
      "reads %s and changes none of it",
      async (target) => {
        const read = await chatBash(`cat ${target}`);
        expect(read.exitCode).toBe(0);
        await chatBash(`echo x >> ${target}`).catch(noop);
        expect((await chatBash(`cat ${target}`)).stdout).toBe(read.stdout);
      },
    );

    it("writes its handoff notes beside the records", async () => {
      const notes = "notes/ses_01JB2W0000000000000000000A.dev_AAAAAAAA.md";
      const result = await chatBash(
        `echo 'the goal, and what is left' > <record>/${notes} && cat <record>/${notes}`,
      );
      expect(result).toMatchObject({
        exitCode: 0,
        stdout: "the goal, and what is left\n",
      });
      await expect(fs.readFile(path.join(record, notes), "utf8")).resolves.toBe(
        "the goal, and what is left\n",
      );
    });
  });

  it("streams native output to the sink before the result settles", async () => {
    const lines: string[] = [];
    const result = await withShellOutputSink(
      (text) => {
        lines.push(text);
      },
      () =>
        remoteBash().exec(
          `node -e 'for (let i = 0; i < 3; i++) console.log("line " + i)'`,
        ),
    );
    expect(result.exitCode).toBe(0);
    expect(lines.join("")).toBe("line 0\nline 1\nline 2\n");
  });

  it("tells the run on main the pid of each program the worker starts", async () => {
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
  });

  it("settles a run whose sink throws, and reports the failure", async () => {
    const captureException = spyOnReports();
    const result = await withShellOutputSink(
      () => {
        throw new Error("sink broke");
      },
      () => remoteBash().exec(`node -e 'console.log("x")'`),
    );
    expect(result.exitCode).toBe(0);
    expect(captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "sink broke" }),
    );
  });

  it("stops a run when its signal aborts", async () => {
    const controller = new AbortController();
    const started = performance.now();
    const run = remoteBash().exec("sleep 30", { signal: controller.signal });
    setTimeout(() => {
      controller.abort();
    }, 50);
    await run.catch(noop);
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  it("answers a check while a command runs", async () => {
    const run = remoteBash().exec("sleep 1");
    const worker = currentWorker();
    const answered = new Promise<void>((resolve) => {
      const onMessage = (message: FromWorker) => {
        if (message.type === "pong") {
          worker.off("message", onMessage);
          resolve();
        }
      };
      worker.on("message", onMessage);
    });
    worker.postMessage({ type: "ping" });
    expect(await Promise.race([answered.then(() => "check"), run])).toBe(
      "check",
    );
    await run;
  });

  it("ends a dead worker's process trees and starts a fresh worker", async () => {
    await fs.writeFile(
      path.join(workDir(chatId), "work", "idle.js"),
      "setInterval(() => {}, 1000);\n",
    );
    const treePid = nextTreePid();
    const run = withShellOutputSink(noop, () =>
      remoteBash().exec("node work/idle.js"),
    );
    const pid = await treePid;
    expect(isAlive(pid)).toBe(true);

    const dead = currentWorker();
    await dead.terminate();

    await expect(run).rejects.toThrow(/shell stopped unexpectedly/);
    await vi.waitFor(
      () => {
        expect(isAlive(pid)).toBe(false);
      },
      { timeout: 10_000 },
    );

    const after = await remoteBash().exec("echo again");
    expect(after.stdout).toBe("again\n");
    expect(currentWorker()).not.toBe(dead);
  });
});

describe("errors across the boundary", () => {
  it("keeps the class a caller checks with instanceof, and the cause", () => {
    const revived = fromWireError(
      toWireError(
        new Error("outer", { cause: new SubprocessTreeTerminationError(42) }),
      ),
    );
    expect(revived.message).toBe("outer");
    expect(revived.cause).toBeInstanceOf(SubprocessTreeTerminationError);
    expect(revived.cause).toMatchObject({
      message: "Could not confirm that subprocess tree 42 stopped.",
      name: "SubprocessTreeTerminationError",
    });
  });
});
