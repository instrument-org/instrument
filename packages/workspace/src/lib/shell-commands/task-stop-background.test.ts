import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { chatTaskFor } from "../../test/helpers/chat-task";
import { writeMessage } from "../../test/helpers/told-history";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import {
  killSessionBackgroundProcesses,
  listBackgroundProcesses,
  promoteBackgroundProcess,
  startBackgroundRun,
} from "../background-processes";
import { initializeChat } from "../initialize-chat";
import { type CapabilityScope } from "../capabilities/context";
import { ChatIdSchema } from "../../schemas/chat-id";
import { capabilityRunner } from "../../test/helpers/run-capability";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

const runLog = capabilityRunner("task", "log");
const runStop = capabilityRunner("task", "stop");

// Whether the child's turn is running; idle unless a test says otherwise.
const working = vi.hoisted(() => ({ value: false }));
const sent = vi.hoisted(() => ({ events: [] as unknown[] }));

vi.mock(import("../chat/activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  isWorking: () => working.value,
}));

const workspaceRef = recordingWorkspace({
  onCall: (event) => {
    sent.events.push(event);
    // A stopped session goes idle.
    working.value = false;
  },
});

// The chat the tasks were started in, a fresh one per test: a store handle is
// kept per record id, and each test's workspace is a folder of its own.
let counter = 0;
let CHAT_SESSION = StoreId.newSessionId();
let CHAT_ID = ChatIdSchema.parse("2026-09-26-conversation");
/** The task, by its session in the chat's store. */
let CHILD_ID = StoreId.newSessionId();

let context: CapabilityScope;

let rootDir: string;

beforeEach(async () => {
  counter += 1;
  working.value = false;
  sent.events = [];
  CHAT_SESSION = StoreId.newSessionId();
  CHAT_ID = ChatIdSchema.parse(`2026-09-26-conversation-${counter}`);
  context = {
    chatId: CHAT_ID,
    remainingYieldMs: () => 0,
    role: "chat",
    services: createMockServices({
      browser,
      tabHost: {},
      workspace: workspaceRef,
    }),
    sessionId: StoreId.newSessionId(),
  };
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "task-stop-background-"));
  createMockChatConfigForDir(path.join(rootDir, "tasks", "unused"), {
    unplaced: true,
  });
  usePlaces({
    // A chat's record goes under the root, kept apart from the folders
    // the test attaches.
    chatsDir: AbsolutePathSchema.parse(
      path.join(path.join(rootDir, "workspace"), "chats"),
    ),
    rootDir: WorkspaceDirSchema.parse(path.join(rootDir, "workspace")),
  });
  const chat = await initializeChat({
    chatId: CHAT_ID,
    sessionId: CHAT_SESSION,
  });
  if (chat.isErr()) {
    throw chat.error;
  }
  CHILD_ID = await chatTaskFor(CHAT_ID, { title: "Find the vault" });
});

afterEach(async () => {
  await killSessionBackgroundProcesses(CHILD_ID);
  await removeChatsDir(rootDir);
});

/**
 * A process the child left behind: a run that streams nothing and ends only
 * when its signal aborts, the way a killed subprocess settles.
 */
function leave(command: string) {
  const handle = startBackgroundRun({
    callerSignal: new AbortController().signal,
    command,
    run: ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      }),
  });
  const promoted = promoteBackgroundProcess({
    handle,
    sessionId: CHILD_ID,
    chatId: CHAT_ID,
  });
  if ("error" in promoted) {
    throw new Error(promoted.error);
  }
  return promoted.info;
}

/** Output with the ids that differ from run to run written as placeholders. */
function shown(stdout: string) {
  return stdout.replaceAll("t1", "<id>").replaceAll(/bg_\d+/g, "bg_N");
}

function stillRunning() {
  return listBackgroundProcesses(CHILD_ID)
    .filter((process) => process.status === "running")
    .map((process) => process.id);
}

describe("task stop, for what a task left running", () => {
  it("stops the one process named and leaves the rest", async () => {
    const scan = leave("rg -l vault /Users/sam | head -200");
    const server = leave("node work/server.js");

    const result = await runStop([CHILD_ID, scan.id], context);

    expect(shown(result.stdout)).toMatchInlineSnapshot(`
      "Stopped bg_N \`rg -l vault /Users/sam | head -200\` (1 second).
      "
    `);
    expect(stillRunning()).toEqual([server.id]);
  });

  it("stops everything with --all", async () => {
    leave("rg -l vault /Users/sam | head -200");
    leave("node work/server.js");

    const result = await runStop([CHILD_ID, "--all"], context);

    expect(shown(result.stdout)).toMatchInlineSnapshot(`
      "<id> is not running.
      Stopped bg_N \`rg -l vault /Users/sam | head -200\` (1 second).
      Stopped bg_N \`node work/server.js\` (1 second).
      "
    `);
    expect(stillRunning()).toEqual([]);
  });

  it("ends the turn too with --all", async () => {
    working.value = true;
    leave("node work/server.js");

    const result = await runStop([CHILD_ID, "--all"], context);

    expect(shown(result.stdout)).toMatchInlineSnapshot(`
      "Stopped <id>. Its turn ended where it was; \`instrument task send\` gives it the next thing to do.
      Stopped bg_N \`node work/server.js\` (1 second).
      "
    `);
    expect(sent.events).toEqual([
      {
        type: "stopSessions",
        value: {
          id: CHAT_ID,
          notice: { by: "agent", wakesChat: false },
          reason: "chat",
          sessionId: CHILD_ID,
        },
      },
    ]);
    expect(stillRunning()).toEqual([]);
  });

  it("ends a working turn on a bare stop and names what it left running", async () => {
    working.value = true;
    const server = leave("node work/server.js");

    const result = await runStop([CHILD_ID], context);

    expect(shown(result.stdout)).toMatchInlineSnapshot(`
      "Stopped <id>. Its turn ended where it was; \`instrument task send\` gives it the next thing to do.
      It left running in the background: bg_N \`node work/server.js\` (1 second). \`instrument task stop <id> <bg id>\` stops one, \`instrument task stop <id> --all\` every one.
      "
    `);
    expect(stillRunning()).toEqual([server.id]);
  });

  // A bare stop is for the turn; a server the user is looking at outlives it,
  // so an idle task's processes are named with the command that stops them.
  it("leaves the background alone on a bare stop, and says how to stop it", async () => {
    const server = leave("node work/server.js");

    const result = await runStop([CHILD_ID], context);

    expect(shown(result.stdout)).toMatchInlineSnapshot(`
      "<id> is not running.
      It left running in the background: bg_N \`node work/server.js\` (1 second). \`instrument task stop <id> <bg id>\` stops one, \`instrument task stop <id> --all\` every one.
      "
    `);
    expect(stillRunning()).toEqual([server.id]);
  });

  it("says so when nothing is running", async () => {
    const bare = await runStop([CHILD_ID], context);
    expect(shown(bare.stdout)).toMatchInlineSnapshot(`
      "<id> is not running.
      "
    `);
    const all = await runStop([CHILD_ID, "--all"], context);
    expect(shown(all.stdout)).toMatchInlineSnapshot(`
      "<id> is not running.
      <id> has nothing running in the background.
      "
    `);
  });

  it("names what is running when the id is not there", async () => {
    const server = leave("node work/server.js");
    await expect(runStop([CHILD_ID, "bg_99"], context)).rejects.toThrow(
      `no bg_99 running in t1. In the background: ${server.id} \`node work/server.js\` (1 second).`,
    );
    expect(stillRunning()).toEqual([server.id]);
  });

  // On stderr, so `task log t1 | rg error` searches the log alone and the
  // agent still learns that it is not all of it.
  it("logs the last lines whole, saying on stderr how many came before", async () => {
    const wide = "b".repeat(40_000);
    await writeMessage(CHAT_ID, CHILD_ID, "assistant", [
      { text: `first line\n${wide}\nlast line`, type: "text" },
    ]);
    const cut = await runLog([CHILD_ID, "--tail", "2"], context);
    expect(cut.stdout).toBe(`${wide}\nlast line\n`);
    expect(cut.stderr).toMatch(
      /^Showing the last 2 of (\d+) lines\. --tail \1 shows them all\.\n$/,
    );
    const whole = await runLog([CHILD_ID], context);
    expect(whole.stdout).toContain("first line");
    expect(whole.stderr).toBe("");
  });

  it("takes a process id or --all, not both", async () => {
    await expect(runStop([CHILD_ID, "bg_1", "--all"], context)).rejects.toThrow(
      /a process id or --all, not both/,
    );
  });

  // A task started in another chat reports there, so steering it from here
  // would move a conversation the user is not having; it is no task of this
  // chat's, to read or to stop.
  it("knows no task another chat started", async () => {
    const server = leave("node work/server.js");
    const here = { ...context, chatId: await chatFor() };
    await expect(runStop([CHILD_ID, "--all"], here)).rejects.toThrow(
      `no task "${CHILD_ID}" of yours. See \`instrument task list\`.`,
    );
    await expect(runLog([CHILD_ID], here)).rejects.toThrow(
      `no task "${CHILD_ID}" of yours.`,
    );
    expect(stillRunning()).toEqual([server.id]);
    // Its own chat still steers it.
    await expect(runStop([CHILD_ID, "--all"], context)).resolves.toBeDefined();
  });

  // An id guessed from a task's title gets most of the words right, and the
  // miss cost a turn and two more minutes of the process it meant to stop.
  it("offers the nearest of its own tasks for a mistyped name", async () => {
    await expect(runStop(["find the vaults"], context)).rejects.toThrow(
      'no task "find the vaults" of yours. Did you mean t1 ("Find the vault")? See `instrument task list`.',
    );
    await expect(runStop(["draft-a-brief"], context)).rejects.toThrow(
      'no task "draft-a-brief" of yours. See `instrument task list`.',
    );
  });

  it("takes a task by its title", async () => {
    await expect(runStop(["Find the vault"], context)).resolves.toMatchObject({
      stdout: "t1 is not running.\n",
    });
  });
});
