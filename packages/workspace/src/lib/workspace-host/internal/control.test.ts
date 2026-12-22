import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { AbsolutePathSchema } from "../../../schemas/paths";
import { StoreId } from "../../../schemas/store-id";
import { createMockChatConfig } from "../../../test/helpers/mock-chat-config";
import {
  promoteBackgroundProcess,
  startBackgroundRun,
} from "../../background-processes";
import { stopRecordArrivals } from "../../records/take-arrivals";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../host-router";

function control(chatsDir?: string) {
  const config = getWorkspaceConfig();
  const context: WorkspaceRPCContext = {
    workspaceConfig:
      chatsDir === undefined
        ? config
        : { ...config, chatsDir: AbsolutePathSchema.parse(chatsDir) },
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.control;
}

const made: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "host-control-"));
  made.push(dir);
  return dir;
}

afterEach(() => {
  stopRecordArrivals();
  for (const dir of made.splice(0)) {
    // Writable again, so what is in it can be taken away.
    fs.chmodSync(dir, 0o755);
    for (const entry of fs.readdirSync(dir, { recursive: true })) {
      fs.chmodSync(path.join(dir, String(entry)), 0o755);
    }
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

// A folder made read-only is how the migration is made to fail partway,
// which Windows' permissions do not do.
describe.skipIf(process.platform === "win32")("the layout upgrade", () => {
  it("answers the marks it wrote before it failed, for main to keep", async () => {
    const base = tempDir();
    const rootDir = path.join(base, "root");
    const machineDir = path.join(base, "machine");
    fs.mkdirSync(machineDir);
    // Past the first pass, which marks the workspace, the second cannot
    // take this file away.
    const dataDir = path.join(rootDir, ".instrument");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, "external-browser-tmp"), "");
    fs.chmodSync(dataDir, 0o555);

    const answer = await control().bootMigrations.migrateWorkspaceLayout({
      filesDir: path.join(base, "Files"),
      machineDir,
      marks: {},
      rootDir,
      workFoldersDir: path.join(base, "work"),
    });

    expect(answer).toEqual({
      failed: expect.objectContaining({
        data: expect.objectContaining({ code: "EACCES" }),
      }),
      marks: { legacyProjectsMigrated: true },
    });
  });
});

it("tells main of each error noticing another device's chat records meets", async () => {
  const file = path.join(tempDir(), "a-file");
  fs.writeFileSync(file, "");
  const stop = new AbortController();

  const errors = await control(
    path.join(file, "chats"),
  ).start.startRecordArrivals(undefined, { signal: stop.signal });
  const first = await errors.next();
  stop.abort();

  expect(first.value).toMatchObject({ data: { code: "ENOTDIR" } });
});

/**
 * A job running in a chat until it is stopped, as a command the agent sent
 * to the background is.
 */
function startJob(command: string, explanation?: string) {
  const chatId = ChatIdSchema.parse("01kquitjobs00000000000000");
  createMockChatConfig(chatId);
  const handle = startBackgroundRun({
    callerSignal: new AbortController().signal,
    command,
    explanation,
    run: ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      }),
  });
  const promoted = promoteBackgroundProcess({
    chatId,
    handle,
    sessionId: StoreId.newSessionId(),
  });
  if ("error" in promoted) {
    throw new Error(promoted.error);
  }
}

describe("the quit", () => {
  it("names each job still running, for the quit's question, until the services stop", async () => {
    startJob("node server.js", "Serve the site");
    startJob("tail -f build.log");

    expect(await control().quit.runningJobs()).toEqual([
      { command: "node server.js", explanation: "Serve the site" },
      { command: "tail -f build.log" },
    ]);

    await control().quit.stopServices();

    expect(await control().quit.runningJobs()).toEqual([]);
  });
});
