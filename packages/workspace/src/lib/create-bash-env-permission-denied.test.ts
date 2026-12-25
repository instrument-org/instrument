import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MountedFolder } from "../schemas/mounted-folder";
import {
  AbsolutePathSchema,
  ChatDirSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createTsxBashWorker } from "../test/helpers/tsx-bash-worker";
import { createRemoteBash, setBashWorkerFactory } from "./bash-worker/client";
import { type BashEnvOptions, createLocalBashEnv } from "./create-bash-env";
import { updatePermissionSettings } from "./permissions/rules";
import { CommandRuns, withCommandRuns } from "./shell-commands/command-runs";
import { hiddenErrors } from "./shell-commands/hidden-errors";
import { shellPath } from "./workspace-fs-layout";
import { usePlaces } from "../test/helpers/use-places";
import { type WorkspaceServices } from "./workspace-services";

/**
 * A read the rules refuse says `Permission denied`, the way a builtin prints
 * the error's own code, on this thread and in the bash worker the app runs
 * the agent's shell in. A model told the file is missing gives up on it
 * instead of waiting on the card the refusal raised.
 */

// The worker compiles from source under tsx, which takes seconds the first
// time.
const WORKER_TIMEOUT_MS = 60_000;

const workers: Worker[] = [];
let tmpDir: string;
let docs: string;
let elsewhere: string;
let closed: string;
let chatId: ChatId;
let services: WorkspaceServices;

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "permission-denied-"));
  const chatRoot = path.join(tmpDir, "tasks", "test");
  docs = path.join(tmpDir, "Docs");
  elsewhere = path.join(tmpDir, "Elsewhere");
  closed = path.join(tmpDir, "Closed");
  await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
  await fs.mkdir(path.join(docs, "locked"), { recursive: true });
  await fs.writeFile(path.join(docs, "locked", "secret.txt"), "secret\n");
  await fs.mkdir(elsewhere);
  await fs.writeFile(path.join(elsewhere, "open.txt"), "open\n");
  await fs.mkdir(closed);
  await fs.mkdir(path.join(docs, "asks"));
  await fs.writeFile(path.join(closed, "asked.txt"), "secret\n");
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
  // Settings live in the workspace's machine folder, which the app hands the
  // bash worker with the rest of its places, so the worker's cases fail if
  // it reads them anywhere else. The mock chats share their workspace across
  // test files, so this file keeps its own.
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(path.join(tmpDir, "workspace")),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(tmpDir, "machine")),
  });
  await updatePermissionSettings((settings) => ({
    ...settings,
    folders: [
      {
        addedAt: new Date(),
        level: "never",
        path: AbsolutePathSchema.parse(path.join(docs, "locked")),
      },
      {
        addedAt: new Date(),
        level: "never",
        path: AbsolutePathSchema.parse(closed),
      },
      {
        addedAt: new Date(),
        level: "ask",
        path: AbsolutePathSchema.parse(path.join(docs, "asks")),
      },
    ],
  }));
  setBashWorkerFactory((workerOptions) => {
    const worker = createTsxBashWorker(workerOptions);
    workers.push(worker);
    return worker;
  });
});

afterAll(async () => {
  await Promise.all(workers.map((worker) => worker.terminate()));
  await fs.rm(tmpDir, { force: true, recursive: true });
});

function options(): BashEnvOptions {
  return {
    folders: {
      Docs: {
        access: "read-write",
        id: MountedFolder.IdSchema.parse("docs-id"),
        path: ChatDirSchema.parse(docs),
      },
    },
    services,
    sessionId: StoreId.newSessionId(),
    chatId,
  };
}

const shells = {
  "on this thread": () => createLocalBashEnv(options()),
  "in the bash worker": () => {
    const bashOptions = options();
    return Promise.resolve(
      createRemoteBash(bashOptions, () => createLocalBashEnv(bashOptions)),
    );
  },
};

afterAll(() => {
  // The worker's cases ran in one.
  expect(workers).toHaveLength(1);
});

describe.each(Object.entries(shells))(
  "a refused read %s",
  { timeout: WORKER_TIMEOUT_MS },
  (_where, shell) => {
    // The folders as the shell names them.
    const shown = (...segments: string[]) => shellPath(path.join(...segments));

    it("says Permission denied for a file and a folder the rules close", async () => {
      const bash = await shell();
      const result = await bash.exec(
        `cat ${shown(docs)}/locked/secret.txt; ls ${shown(docs)}/locked`,
      );
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain(
        `cat: ${shown(docs)}/locked/secret.txt: Permission denied\n`,
      );
      expect(result.stderr).toContain(
        `ls: ${shown(docs)}/locked: Permission denied\n`,
      );
      expect(result.stderr).not.toContain("No such file or directory");
    });

    // Windows has no one root to read its drives from, so there the shell
    // reads nothing outside the folders it mounts.
    it.skipIf(process.platform === "win32")(
      "reads outside every mount where the rules allow",
      async () => {
        const bash = await shell();
        const result = await bash.exec(`cat ${shown(elsewhere)}/open.txt`);
        expect(result.stdout).toBe("open\n");
      },
    );

    it("says Permission denied outside every mount where the rules close", async () => {
      const bash = await shell();
      const result = await bash.exec(`ls ${shown(closed)}`);
      expect(result.stderr).toContain(
        `ls: ${shown(closed)}: Permission denied\n`,
      );
    });

    it("names a folder a later command lists to ask for, and none a walk passes", async () => {
      const bash = await shell();
      const walked = await bash.exec(`find ${shown(docs)} -name x`);
      expect(walked.stderr).not.toContain("ask_permission");
      const listed = await bash.exec(
        `ls ${shown(docs)}; ls ${shown(docs)}/asks`,
      );
      expect(listed.stderr).toContain(
        `ask for ${JSON.stringify(shown(docs, "asks"))} with ask_permission.`,
      );
    });

    it("refuses the workspace's machine folder plainly, its folder rules with it", async () => {
      const bash = await shell();
      const result = await bash.exec(
        `cat ${shown(tmpDir, "machine", "permissions.json")}`,
      );
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("Permission denied");
      expect(result.stderr).toContain("Instrument's own data");
      expect(result.stderr).not.toContain("ask_permission");
    });

    it("rg searches what it may and names what it may not", async () => {
      const bash = await shell();
      const open = `${shown(docs)}/open`;
      await bash.exec(`mkdir -p ${open}; echo secret > ${open}/note.txt`);

      const said = await bash.exec(`rg -l secret ${open} ${shown(closed)}`);
      expect(said.stdout).toContain("note.txt");
      expect(said.stderr).toContain(
        `rg: ${shown(closed)}: Permission denied\n`,
      );
      expect(said.exitCode).toBe(2);

      const hidden = await bash.exec(
        `rg -l secret ${open} ${shown(closed)} 2>/dev/null`,
      );
      expect(hidden.stdout).toContain("note.txt");
      expect(hidden.stdout).not.toContain("asked.txt");
      expect(hidden.exitCode).toBe(2);
    });

    it("rg keeps its refusal on the call's record when stderr is thrown away", async () => {
      const search = "rg -l secret";
      const bash = await shell();
      const open = `${shown(docs)}/open`;
      await bash.exec(`mkdir -p ${open}; echo secret > ${open}/note.txt`);

      const asks = `${shown(docs)}/asks`;
      const runs = new CommandRuns();
      const result = await withCommandRuns(runs, () =>
        bash.exec(
          `${search} ${open} ${asks} 2>/dev/null | head -5; ${search} ${asks} 2>/dev/null; true`,
        ),
      );
      expect(result).toMatchObject({ exitCode: 0, stderr: "" });
      expect(result.stdout).toContain("note.txt");
      const refused = new Set(runs.rows().flatMap((row) => row.refused ?? []));
      expect([...refused]).toEqual([
        expect.stringMatching(
          new RegExp(`^rg: ${asks}: Permission denied\n.*ask_permission`),
        ),
      ]);
    });

    it("rg records a refusal for a path that is not there in a folder it may not read", async () => {
      const bash = await shell();
      const runs = new CommandRuns();
      const missing = `${shown(docs)}/asks/missing`;
      await withCommandRuns(runs, () =>
        bash.exec(`rg secret ${missing} 2>/dev/null; true`),
      );
      expect(runs.rows().flatMap((row) => row.refused ?? [])).toEqual([
        `rg: ${missing}: path is not accessible`,
      ]);
      // The refusal is told as one, so not a second time as an error.
      expect(hiddenErrors(runs.rows(), "").failed).toEqual([]);
    });

    it("rg refuses rather than walking the working folder with no path left", async () => {
      const bash = await shell();
      await bash.exec("echo secret > here.txt");
      const result = await bash.exec(`rg -l secret ${shown(closed)}`);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain(
        `rg: ${shown(closed)}: Permission denied\n`,
      );
      expect(result.exitCode).toBe(2);
    });

    it("rg with a flag's value in the way refuses rather than walking the working folder", async () => {
      const bash = await shell();
      await bash.exec("echo secret > here.txt");
      const result = await bash.exec(`rg -l -A 3 secret ${shown(closed)}`);
      expect(result.stdout).toBe("");
      expect(result.exitCode).toBe(2);
    });

    it("rg --files lists the folder it may beside one it may not", async () => {
      const bash = await shell();
      await bash.exec("mkdir -p input; echo x > input/note.txt");
      for (const folders of [
        `input ${shown(closed)}`,
        `${shown(closed)} input`,
      ]) {
        const result = await bash.exec(`rg --files ${folders}`);
        expect(result.stdout).toBe("input/note.txt\n");
        expect(result.stderr).toContain(
          `rg: ${shown(closed)}: Permission denied\n`,
        );
        expect(result.exitCode).toBe(2);
      }
    });

    it.each(["'*.txt'", "note.txt"])(
      "rg --files -g %s with only a refused folder lists nothing",
      async (glob) => {
        const bash = await shell();
        await bash.exec("echo x > note.txt");
        const result = await bash.exec(
          `rg --files -g ${glob} ${shown(closed)}`,
        );
        expect(result.stdout).toBe("");
        expect(result.exitCode).toBe(2);
      },
    );

    it("still says a missing file is missing", async () => {
      const bash = await shell();
      const result = await bash.exec(`cat ${shown(docs)}/missing.txt`);
      expect(result.stderr).toBe(
        `cat: ${shown(docs)}/missing.txt: No such file or directory\n`,
      );
    });
  },
);
