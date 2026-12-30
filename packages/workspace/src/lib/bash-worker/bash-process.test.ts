import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { noop } from "radashi";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type ChatId } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { createTsxBashProcess } from "../../test/helpers/tsx-bash-worker";
import { createLocalBashEnv } from "../create-bash-env";
import { workDir } from "../work-dir";
import { workspaceLayout } from "../workspace-layout";
import {
  createRemoteBash,
  setBashWorkerFactory,
  stopBashWorker,
} from "./client";
import { installReporter } from "../reporter";
import { usePlaces } from "../../test/helpers/use-places";
import { type WorkspaceServices } from "../workspace-services";

// What differs from the thread `bash-worker.test.ts` runs: the shell in a
// process of its own, as Studio runs it. It compiles from source under tsx,
// which takes seconds.
const START_TIMEOUT_MS = 60_000;

const captureException = vi.fn();
const started: ReturnType<typeof createTsxBashProcess>[] = [];
let root: string;
let chatId: ChatId;
let services: WorkspaceServices;
const zoneBefore = process.env.TZ;

/**
 * Has the shell's process answer a `read-places` with what each of the places
 * named reads as there, or the error reading it threw.
 */
const ANSWER_PLACES = `
  const { workspacePlaces } = await import(${JSON.stringify(
    pathToFileURL(path.join(import.meta.dirname, "../workspace-places.ts"))
      .href,
  )});
  process.on("message", ({ names, type }) => {
    if (type !== "read-places") return;
    process.send({
      places: names.map((name) => {
        try { return workspacePlaces()[name]; } catch (error) { return error.message; }
      }),
    });
  });
`;

function zoneHere() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

beforeAll(async () => {
  // The shell's process starts in a zone the computer has since left.
  process.env.TZ =
    zoneHere() === "Asia/Tokyo" ? "America/Chicago" : "Asia/Tokyo";
  root = await fs.mkdtemp(path.join(os.tmpdir(), "bash-process-"));
  const chatRoot = path.join(
    workspaceLayout(root).chatsDir,
    `01k${"process".padEnd(23, "0")}`,
  );
  await fs.mkdir(chatRoot, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(chatRoot));
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(root),
    workFoldersDir: AbsolutePathSchema.parse(path.join(root, "work")),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, "machine")),
  });
  installReporter(captureException);
  await fs.mkdir(workDir(chatId), { recursive: true });
  setBashWorkerFactory(() => {
    const worker = createTsxBashProcess({ afterEntry: ANSWER_PLACES });
    started.push(worker);
    return worker;
  });
  await shell().exec("true");
}, START_TIMEOUT_MS);

afterAll(async () => {
  for (const { child } of started) {
    child.kill("SIGKILL");
  }
  await fs.rm(root, { force: true, recursive: true });
  if (zoneBefore === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = zoneBefore;
  }
});

function shell() {
  const options = { chatId, services, sessionId: StoreId.newSessionId() };
  return createRemoteBash(options, () => createLocalBashEnv(options));
}

function currentProcess() {
  const worker = started.at(-1);
  if (!worker) {
    throw new Error("no shell process was started");
  }
  return worker.child;
}

/** The next thing the process says, which for a command is that it is running. */
function firstMessage(child: ReturnType<typeof currentProcess>) {
  return new Promise((resolve) => {
    child.once("message", resolve);
  });
}

it(
  "outlives a shell that aborts, fails its commands and starts another",
  async () => {
    const dead = currentProcess();
    const running = firstMessage(dead);
    const run = shell().exec("sleep 30");
    run.catch(noop);
    await running;
    // What running out of memory in native code does to a process.
    dead.kill("SIGABRT");
    await expect(run).rejects.toThrow(/shell stopped unexpectedly/);
    expect(captureException).toHaveBeenCalledTimes(1);

    await expect(shell().exec("echo again")).resolves.toMatchObject({
      stdout: "again\n",
    });
    expect(currentProcess()).not.toBe(dead);
  },
  START_TIMEOUT_MS,
);

it("gives the shell the time zone the host follows when the command starts", async () => {
  // The host reads the system's zone again, as main tells it of a change
  // (`followTimeZone`); nothing tells the shell's process.
  delete process.env.TZ;
  await expect(shell().exec("echo $TZ")).resolves.toMatchObject({
    stdout: `${zoneHere()}\n`,
  });
});

it("answers the places a command brought, and throws for one it did not", async () => {
  usePlaces({ appVersion: "9.9.9" });
  await shell().exec("true");
  const child = currentProcess();
  const answered = new Promise((resolve) => {
    child.on("message", (message: object) => {
      if ("places" in message) {
        resolve(message.places);
      }
    });
  });
  child.send({ names: ["appVersion", "deviceId"], type: "read-places" });
  await expect(answered).resolves.toEqual([
    "9.9.9",
    'Workspace place "deviceId" is not available in the bash worker.',
  ]);
});

it("outlives a signal to end and exits when the app quits, reporting nothing", async () => {
  const child = currentProcess();
  const exited = new Promise((resolve) => {
    child.once("exit", resolve);
  });
  const running = firstMessage(child);
  const run = shell().exec("sleep 30");
  run.catch(noop);
  await running;
  // A logout signals every process of the app, this one before main is done.
  // Windows has no signals: `kill` there ends the process outright.
  if (process.platform !== "win32") {
    child.kill("SIGTERM");
  }
  await expect(shell().exec("echo still here")).resolves.toMatchObject({
    stdout: "still here\n",
  });
  stopBashWorker();
  await expect(run).rejects.toThrow(/quitting/);
  await expect(shell().exec("true")).rejects.toThrow(/quitting/);
  await expect(exited).resolves.toBe(0);
  expect(captureException).not.toHaveBeenCalled();
});

it(
  "keeps chat records on main and goes by the app's own program path",
  async () => {
    const records = pathToFileURL(
      path.join(import.meta.dirname, "../records/chat-records.ts"),
    ).href;
    const { child } = createTsxBashProcess({
      afterEntry: `
        const { chatRecords } = await import(${JSON.stringify(records)});
        let refusal;
        try { chatRecords(); } catch (error) { refusal = error.message; }
        process.send({ execPath: process.execPath, refusal });
      `,
      appPath: "/Applications/Example.app/Contents/MacOS/Example",
    });
    try {
      const said = await new Promise((resolve) => {
        child.on("message", (message: object) => {
          if ("execPath" in message) {
            resolve(message);
          }
        });
      });
      expect(said).toEqual({
        execPath: "/Applications/Example.app/Contents/MacOS/Example",
        refusal: "Chat records are written and read on the main thread",
      });
    } finally {
      child.kill("SIGKILL");
    }
  },
  START_TIMEOUT_MS,
);
