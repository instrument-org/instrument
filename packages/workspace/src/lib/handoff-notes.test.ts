import { execa } from "execa";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { contextRolloverNotice } from "../model-text/request/context-rollover-notice";
import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { handoffNotesPath } from "./chat-dir-utils";
import {
  agentHandoffNotesPath,
  copyHandoffNotes,
  makeHandoffNotesFolder,
  readHandoffNotes,
} from "./handoff-notes";
import { chatDir, sessionOfChat } from "./record-folders";
import { type DeviceId, DeviceIdSchema } from "./records/device-id";
import { workspacePlaces } from "./workspace-places";
import { sanitizeSurrogates } from "./sanitize-model-text";
import { shellPath } from "./workspace-fs-layout";

const NOTES_PATH = "/workspace/chats/c/notes/ses_1.dev_AAAAAAAA.md";

describe("contextRolloverNotice", () => {
  it("puts the notes in the request rather than pointing at them", () => {
    const notice = contextRolloverNotice(
      "Format: the number, a period, then the English word.",
      NOTES_PATH,
    );

    expect(notice).toContain(
      "Format: the number, a period, then the English word.",
    );
    // The version this replaces asked the agent to go and read the file, which
    // costs a tool call it did not spend. Nothing here asks for one.
    expect(notice).not.toMatch(/read (your |the )?notes there/i);
  });

  it("says what is missing, whether or not there are notes", () => {
    for (const notice of [
      contextRolloverNotice("some notes", NOTES_PATH),
      contextRolloverNotice(undefined, NOTES_PATH),
    ]) {
      expect(notice).toContain("continued in a fresh window");
      expect(notice).toContain("Your own earlier turns have not");
    }
  });

  it("names the same path it would be read from when there are none", () => {
    expect(contextRolloverNotice(undefined, NOTES_PATH)).toContain(NOTES_PATH);
  });

  // Older user messages past the retention budget are dropped whole and a cut
  // one carries an omission marker, so a notice promising the user's words in
  // full would hand the model a contradiction to reason from.
  it("does not promise the user's words survived in full", () => {
    for (const notice of [
      contextRolloverNotice("some notes", NOTES_PATH),
      contextRolloverNotice(undefined, NOTES_PATH),
    ]) {
      expect(notice).not.toMatch(/in full/i);
      expect(notice).toContain("may be dropped whole");
      expect(notice).toContain("[context rollover omitted");
    }
  });
});

describe("readHandoffNotes", () => {
  let tasksParentDir: string;

  beforeEach(async () => {
    tasksParentDir = await fs.mkdtemp(path.join(os.tmpdir(), "handoff-notes-"));
  });

  afterEach(async () => {
    await fs.rm(tasksParentDir, { force: true, recursive: true });
  });

  /** A chat in `<tmp>/task-1`, its record folder and work folder both. */
  async function aChat() {
    const dir = path.join(tasksParentDir, "task-1");
    await fs.mkdir(dir, { recursive: true });
    const { chatId } = createMockChatConfigForDir(dir);
    const session = sessionOfChat(chatId);
    if (session === undefined) {
      throw new Error("the chat has no session");
    }
    return { chatId, dir, session };
  }

  /** Where a session's notes are on a device, this one by default. */
  function notesOf(
    dir: string,
    session: StoreId.Session,
    device: DeviceId = workspacePlaces().deviceId,
  ) {
    return handoffNotesPath(ChatDirSchema.parse(dir), session, device);
  }

  async function writeNotes(file: string, text: string, at?: Date) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
    if (at !== undefined) {
      await fs.utimes(file, at, at);
    }
  }

  // The write instruction and the read both derive from this, so a path that
  // drifted would break the handoff silently rather than loudly. The agent
  // names it by its shell's spelling, which differs on Windows.
  it("names the session's own notes on this device, in the chat's record folder", async () => {
    const { chatId, session } = await aChat();
    const task = StoreId.newSessionId();

    expect(agentHandoffNotesPath(chatId, session)).toBe(
      shellPath(
        path.join(
          chatDir(chatId),
          "notes",
          `${session}.${workspacePlaces().deviceId}.md`,
        ),
      ),
    );
    expect(agentHandoffNotesPath(chatId, task)).not.toBe(
      agentHandoffNotesPath(chatId, session),
    );
  });

  it("makes the notes folder the agent writes in", async () => {
    const { chatId, dir } = await aChat();

    await makeHandoffNotesFolder(chatId);
    await makeHandoffNotesFolder(chatId);

    expect((await fs.stat(path.join(dir, "notes"))).isDirectory()).toBe(true);
  });

  // A task is a session in the chat's records. When every session wrote the
  // one file, a task's notes replaced the chat's.
  it("reads the chat's own notes when a task wrote its own since", async () => {
    const { chatId, dir, session } = await aChat();
    const task = StoreId.newSessionId();
    await writeNotes(
      notesOf(dir, session),
      "The chat: compare plans.",
      new Date(Date.UTC(2026, 11, 1)),
    );
    await writeNotes(
      notesOf(dir, task),
      "The task: rename photos.",
      new Date(Date.UTC(2026, 11, 2)),
    );

    expect(await readHandoffNotes(chatId, session)).toBe(
      "The chat: compare plans.",
    );
    expect(await readHandoffNotes(chatId, task)).toBe(
      "The task: rename photos.",
    );
  });

  it.each([
    ["the one this device wrote", true],
    ["the one another device wrote", false],
  ])(
    "reads the newer of a session's notes from two devices: %s",
    async (_case, oursIsNewer) => {
      const { chatId, dir, session } = await aChat();
      const older = new Date(Date.UTC(2026, 11, 1));
      const newer = new Date(Date.UTC(2026, 11, 2));
      await writeNotes(
        notesOf(dir, session),
        "Written here.",
        oursIsNewer ? newer : older,
      );
      await writeNotes(
        notesOf(dir, session, DeviceIdSchema.parse("dev_ZZZZZZZZ")),
        "Written on the other computer.",
        oursIsNewer ? older : newer,
      );

      expect(await readHandoffNotes(chatId, session)).toBe(
        oursIsNewer ? "Written here." : "Written on the other computer.",
      );
    },
  );

  // Notes an earlier build kept for the whole chat are the chat's: its own
  // session reads them until it writes its own, and a task never does.
  it("reads the notes an earlier build kept for the chat's own session alone", async () => {
    const { chatId, dir, session } = await aChat();
    await fs.writeFile(path.join(dir, "handoff-notes.md"), "From before.");

    expect(await readHandoffNotes(chatId, session)).toBe("From before.");
    expect(
      await readHandoffNotes(chatId, StoreId.newSessionId()),
    ).toBeUndefined();

    await writeNotes(notesOf(dir, session), "Its own.");
    expect(await readHandoffNotes(chatId, session)).toBe("Its own.");
  });

  it("starts a session's notes from another's, over none already there", async () => {
    const { chatId, dir, session } = await aChat();
    const task = StoreId.newSessionId();
    const later = StoreId.newSessionId();
    await fs.writeFile(path.join(dir, "handoff-notes.md"), "From before.");

    await copyHandoffNotes(
      { chatId, sessionId: session },
      { chatId, sessionId: task },
    );
    await writeNotes(notesOf(dir, later), "Its own.");
    await copyHandoffNotes(
      { chatId, sessionId: session },
      { chatId, sessionId: later },
    );

    await expect(fs.readFile(notesOf(dir, task), "utf8")).resolves.toBe(
      "From before.",
    );
    await expect(fs.readFile(notesOf(dir, later), "utf8")).resolves.toBe(
      "Its own.",
    );
  });

  it("truncates without leaving half a character behind", async () => {
    const { chatId, dir, session } = await aChat();
    // 7,999 plain characters land the truncation index between the two halves
    // of the emoji, which is where a fixed-index slice makes a lone surrogate.
    await writeNotes(
      notesOf(dir, session),
      `${"x".repeat(7999)}🙈${"y".repeat(100)}`,
    );

    const notes = await readHandoffNotes(chatId, session);

    expect(notes).toBeDefined();
    expect(notes).toContain("the notes file has the rest]");
    expect(sanitizeSurrogates(notes ?? "")).toBe(notes);
  });

  // The notes sit beside the chat's settings, and the agent writes them: a
  // link it made there must not hand the settings to the model, and nothing
  // it put there may hold the request up.
  async function notesRead(put: (notes: string) => Promise<void>) {
    const { chatId, dir, session } = await aChat();
    await fs.writeFile(path.join(dir, "settings.json"), '{"grants":[]}');
    const notes = notesOf(dir, session);
    await fs.mkdir(path.dirname(notes), { recursive: true });
    await put(notes);
    return await readHandoffNotes(chatId, session);
  }

  it.each([
    [
      "a file",
      async (notes: string) => {
        await fs.writeFile(notes, "Left off at step 3.");
      },
      "Left off at step 3.",
    ],
    [
      "a folder",
      async (notes: string) => {
        await fs.mkdir(notes);
      },
      undefined,
    ],
    [
      "a pipe nothing writes to",
      async (notes: string) => {
        // Windows keeps no pipe at a path, and nothing there reads the same.
        if (process.platform !== "win32") {
          await execa("mkfifo", [notes]);
        }
      },
      undefined,
    ],
  ])("reads %s", async (_case, put, expected) => {
    expect(await notesRead(put)).toBe(expected);
  });

  // Windows has no O_NOFOLLOW, and no sandbox around the agent's programs
  // to keep the settings from them either, so there the link is read through.
  it.skipIf(process.platform === "win32").each([
    [
      "a link to the settings",
      async (notes: string) => {
        await fs.symlink(
          path.join(path.dirname(notes), "..", "settings.json"),
          notes,
        );
      },
    ],
    [
      "a link to a link to the settings",
      async (notes: string) => {
        const between = path.join(path.dirname(notes), "between");
        await fs.symlink(
          path.join(path.dirname(notes), "..", "settings.json"),
          between,
        );
        await fs.symlink(between, notes);
      },
    ],
  ])("reads nothing through %s", async (_case, put) => {
    expect(await notesRead(put)).toBeUndefined();
  });

  // A file that is swapped for a link once it was looked at is read as the
  // file it was, never through the link.
  it("reads nothing through a link put there after a look", async () => {
    const { chatId, dir, session } = await aChat();
    await fs.writeFile(path.join(dir, "settings.json"), '{"grants":[]}');
    const notes = notesOf(dir, session);
    await writeNotes(notes, "Left off at step 3.");
    const look = fs.lstat.bind(fs);
    const lstat = vi
      .spyOn(fs, "lstat")
      .mockImplementationOnce(async (...args: Parameters<typeof fs.lstat>) => {
        const seen = await look(...args);
        await fs.rm(notes);
        await fs.symlink(path.join(dir, "settings.json"), notes);
        return seen;
      });

    try {
      expect(await readHandoffNotes(chatId, session)).toBe(
        "Left off at step 3.",
      );
    } finally {
      lstat.mockRestore();
    }
  });
});
