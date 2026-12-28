import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { AbsolutePathSchema } from "../../../schemas/paths";
import { StoreId } from "../../../schemas/store-id";
import { createMockChatConfig } from "../../../test/helpers/mock-chat-config";
import {
  promoteBackgroundProcess,
  startBackgroundRun,
} from "../../background-processes";
import { type LayoutMarks } from "../../layout-marks";
import { migrateLegacyTasks } from "../../migrate-legacy-tasks";
import { ChatRecords } from "../../records/chat-records";
import { stopRecordArrivals } from "../../records/take-arrivals";
import {
  assistantMessage,
  at,
  messageId,
  partId,
  sessionId,
} from "../../records/test-records";
import { openStepFacts, settleStepFacts } from "../../transcript/step-facts";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { setMainServicesOverPort } from "../../../test/helpers/main-services-over-port";
import { usePlaces } from "../../../test/helpers/use-places";
import { withRecordsInPlace } from "../../../test/helpers/with-test-records";
import { createMockServices } from "../../../test/helpers/mock-services";

// The 1.x tasks' adoption into chats is the sweep's step a test makes fail.
vi.mock(import("../../migrate-legacy-tasks"), async (importOriginal) => ({
  ...(await importOriginal()),
  migrateLegacyTasks: vi.fn(),
}));

function control() {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({
      workspace: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    }),
    workspaceConfig: getWorkspaceConfig(),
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

describe("the layout upgrade", () => {
  it("keeps the first pass's mark in main before the sweep starts, so a sweep that dies leaves it", async () => {
    const base = tempDir();
    const kept: { change: LayoutMarks; rootDir: string }[] = [];
    let keptWhenSweeping: typeof kept = [];
    const closeMain = setMainServicesOverPort(
      {
        layoutMarks: {
          write: (rootDir, change) => {
            kept.push({ change, rootDir });
            return Promise.resolve();
          },
        },
      },
      (error) => {
        throw error;
      },
    );
    vi.mocked(migrateLegacyTasks).mockImplementation(() => {
      keptWhenSweeping = [...kept];
      return Promise.reject(new Error("The sweep stopped"));
    });

    const answer = await control().bootMigrations.migrateWorkspaceLayout({
      filesDir: path.join(base, "Files"),
      machineDir: base,
      marks: {},
      rootDir: path.join(base, "root"),
      workFoldersDir: path.join(base, "work"),
    });

    expect(keptWhenSweeping).toEqual([
      {
        change: { legacyProjectsMigrated: true },
        rootDir: path.join(base, "root"),
      },
    ]);
    expect(answer).toEqual({
      failed: expect.objectContaining({ value: "The sweep stopped" }),
      moved: [],
    });
    closeMain();
  });

  it("answers the moves it made, for the stores only main registers", async () => {
    const base = tempDir();
    const rootDir = path.join(base, "root");
    // The chats folder where a build before kept it, at the top level.
    fs.mkdirSync(path.join(rootDir, "chats", "c1"), { recursive: true });
    const closeMain = setMainServicesOverPort(
      { layoutMarks: { write: () => Promise.resolve() } },
      (error) => {
        throw error;
      },
    );
    vi.mocked(migrateLegacyTasks).mockRejectedValue(
      new Error("The sweep stopped"),
    );

    const answer = await control().bootMigrations.migrateWorkspaceLayout({
      filesDir: path.join(base, "Files"),
      machineDir: base,
      marks: {},
      rootDir,
      workFoldersDir: path.join(base, "work"),
    });

    expect(answer.moved).toEqual([
      {
        from: path.join(rootDir, "chats"),
        to: path.join(rootDir, ".instrument", "chats"),
      },
    ]);
    closeMain();
  });
});

it("tells main of each error noticing another device's chat records meets", async () => {
  const file = path.join(tempDir(), "a-file");
  fs.writeFileSync(file, "");
  usePlaces({ chatsDir: AbsolutePathSchema.parse(path.join(file, "chats")) });
  const stop = new AbortController();

  const errors = await control().start.startRecordArrivals(undefined, {
    signal: stop.signal,
  });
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

  it("writes the facts of a shell call the services' stop ended before it disposes the records", async () => {
    await withRecordsInPlace(async (records, dir) => {
      const chatId = ChatIdSchema.parse("01kquitfacts0000000000000");
      const session = sessionId(1);
      const message = messageId(2);
      const step = partId(3);
      await records.startSession(chatId, { createdAt: at(0), id: session });
      await records.appendMessage(
        chatId,
        assistantMessage(session, message, at(1)),
      );
      openStepFacts({
        chatId,
        messageId: message,
        sessionId: session,
        step,
      });
      const touched = {
        change: "changed",
        path: path.join(dir, "log.txt"),
        via: "disk",
      } as const;

      const disposed = control().quit.disposeRecords();
      // The call's command ended with the shell, and its facts settle once
      // what it touched has been read, after the disposal was asked for.
      await new Promise(setImmediate);
      settleStepFacts(step, { files: [touched] });
      await disposed;

      const next = new ChatRecords({
        app: "0.0.0-test",
        device: records.device,
        dirOf: () => dir,
        fsync: false,
      });
      const parts = (await next.read(chatId)).chat.sessions[0]?.messages[0]
        ?.parts;
      await next.dispose();
      expect(
        parts?.map((part) => part.type === "data-stepFacts" && part.data.files),
      ).toEqual([[touched]]);
    });
  });
});
