import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import { TASKS_DIR_NAME } from "../constants";
import { WorkspaceDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createMemoryPart, memoryToldByTurn } from "./create-memory-part";
import { forgetMemory, memoryDir, saveMemory } from "./memory/store";
import { chatFor } from "../test/helpers/chat-record";
import { writeMessage } from "../test/helpers/told-history";
import { writeWorkspaceRecord } from "../test/helpers/workspace-record";
import { workspaceLayout } from "./workspace-layout";
import { usePlaces } from "../test/helpers/use-places";
import { STUB_TRASH } from "../test/helpers/stub-trash";

const sessionId = StoreId.newSessionId();

// A chat of its own per test: the records hold an open chat by its id, so a
// second chat under one name would still be writing into the folder the test
// before it took away.
let chats = 0;
let chatId: ChatId;
let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "memory-part-test-"));
  const dir = path.join(root, TASKS_DIR_NAME, `memory-part-${++chats}`);
  await fs.mkdir(dir, { recursive: true });
  await writeWorkspaceRecord(root);
  chatId = createMockChatConfigForDir(dir).chatId;
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(root),
  });
  // What a chat was last told of memory is read from its session's history,
  // so the chat holds the session before any of it is written.
  await chatFor(sessionId, chatId);
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

/** The note the next message carries, written with it as a turn does. */
async function build() {
  const part = await createMemoryPart({
    history: (await ChatReads.history({ chatId, sessionId }))._unsafeUnwrap(),
    createdAt: new Date("2026-09-19T12:00:00.000Z"),
    messageId: StoreId.newMessageId(),
    sessionId,
  });
  await writeMessage(chatId, sessionId, "user", [part]);
  return part;
}

/**
 * A rollover at a new step of the chat's, written as a turn writes one:
 * the boundary on the session and the mark on the step.
 */
async function rollOver(retainedUserMessages: number) {
  const after = await writeMessage(chatId, sessionId, "assistant", [
    {
      data: { droppedMessages: 2, retainedUserMessages },
      type: "data-contextRollover",
    },
  ]);
  (
    await ChatWrites.rollover({
      after,
      chatId,
      sessionId,
      usableTokens: undefined,
      windows: undefined,
    })
  )._unsafeUnwrap();
}

/** Writes `count` memories, each `length` characters long and newer than the one before it. */
async function writeMemories(count: number, length: number) {
  await fs.mkdir(memoryDir(), { recursive: true });
  for (let at = 0; at < count; at++) {
    const file = path.join(
      memoryDir(),
      `memory-${String(at).padStart(3, "0")}.md`,
    );
    await fs.writeFile(file, "word ".repeat(length).slice(0, length));
    await fs.utimes(file, 1_700_000_000 + at, 1_700_000_000 + at);
  }
}

/** A turn of the chat's own that changed memory, told as a turn tells it. */
async function ownTurn(name: string) {
  const memory = await memoryToldByTurn([
    { change: "changed", kind: "memory", name },
  ]);
  await writeMessage(chatId, sessionId, "assistant", [
    {
      data: {
        changes: [{ change: "changed", kind: "memory", name }],
        told: { memory },
      },
      type: "data-setupChanges",
    },
  ]);
}

describe("createMemoryPart", () => {
  it("says nothing to a fresh chat when there is nothing to remember", async () => {
    expect(await build()).toBeUndefined();
  });

  it("tells a chat what memory holds once, then only on a change", async () => {
    await saveMemory(memoryDir(), {
      name: "pacific-time",
      text: "You are on Pacific time.\n\nMornings are best for calls.",
    });

    expect(await build()).toMatchObject({
      data: {
        forgotten: [],
        memories: [
          {
            name: "pacific-time",
            text: "You are on Pacific time. Mornings are best for calls.",
          },
        ],
        more: 0,
        sentAt: Date.parse("2026-09-19T12:00:00.000Z"),
        tells: "whole",
      },
      type: "data-memory",
    });
    expect(await build()).toBeUndefined();
  });

  it.each([
    ["roofer", "roofer"],
    ["Dale's number", String.raw`'Dale'\''s number'`],
  ])(
    "cuts a long memory and names the command that shows the rest of %s",
    async (name, word) => {
      // Past what a save allows, as only a file written by hand can be.
      await fs.mkdir(memoryDir(), { recursive: true });
      await fs.writeFile(
        path.join(memoryDir(), `${name}.md`),
        "a".repeat(2001),
      );
      expect(await build()).toMatchObject({
        data: {
          memories: [
            {
              text: `${"a".repeat(2000)}… [cut at 2,000 of 2,001 characters; \`instrument memory show ${word}\` has the rest]`,
            },
          ],
        },
      });
    },
  );

  it("tells short memories in full however many there are", async () => {
    await writeMemories(100, 100);

    const part = await build();

    expect(part).toMatchObject({ data: { more: 0 } });
    expect(part?.type === "data-memory" && part.data.memories).toHaveLength(
      100,
    );
  });

  it("tells the newest long memories in full, the start of the next, and counts the rest", async () => {
    await writeMemories(100, 1990);

    const part = await build();

    const texts =
      part?.type === "data-memory"
        ? part.data.memories.map(({ text }) => text.length)
        : [];
    // 16 at 2,000 characters each, name included, are the 32,000 told in full.
    expect(texts.filter((length) => length > 1900)).toHaveLength(16);
    // 61 at 130 are the 8,000 of starts; each is cut at a word and marked.
    expect(texts.filter((length) => length === 120)).toHaveLength(61);
    expect(part).toMatchObject({
      data: { memories: { 0: { name: "memory-099" } }, more: 23 },
    });
    expect(part?.type === "data-memory" && part.data.told).toHaveProperty(
      "memory-000",
    );
    expect(await build()).toBeUndefined();
  });

  it("tells only what was saved, corrected, or forgotten once the whole has been told", async () => {
    await saveMemory(memoryDir(), { name: "address", text: "Portland." });
    await saveMemory(memoryDir(), { name: "roofer", text: "Dale." });
    await saveMemory(memoryDir(), { name: "stevia", text: "No stevia." });
    await build();

    await saveMemory(memoryDir(), { name: "roofer", text: "Dale at Summit." });
    await saveMemory(memoryDir(), { name: "pacific-time", text: "Pacific." });
    await forgetMemory(memoryDir(), "stevia", { trash: STUB_TRASH });

    // Two rows and no more: the address the chat already knows stays out.
    expect(await build()).toMatchObject({
      data: {
        forgotten: ["stevia"],
        memories: [
          { name: "pacific-time", text: "Pacific." },
          { name: "roofer", text: "Dale at Summit." },
        ],
        more: 0,
        tells: "changes",
      },
    });
    expect(await build()).toBeUndefined();
  });

  it("says memory is empty after the last one is forgotten", async () => {
    await saveMemory(memoryDir(), { name: "one", text: "One." });
    await build();

    await forgetMemory(memoryDir(), "one", { trash: STUB_TRASH });

    expect(await build()).toMatchObject({
      data: { memories: [], tells: "whole" },
    });
    expect(await build()).toBeUndefined();
  });

  // Alone, its going would read as memory emptied; beside another, as one forgotten.
  it.each([[[]], [["address"]]])(
    "stays quiet about a memory evicted to the cloud and downloaded again, beside %j",
    async (others) => {
      for (const name of others) {
        await saveMemory(memoryDir(), { name, text: "Portland." });
      }
      await saveMemory(memoryDir(), { name: "roofer", text: "Dale." });
      await build();
      const file = path.join(memoryDir(), "roofer.md");
      const placeholder = path.join(memoryDir(), ".roofer.md.icloud");

      await fs.rename(file, placeholder);
      expect(await build()).toBeUndefined();

      await fs.rename(placeholder, file);
      expect(await build()).toBeUndefined();
    },
  );

  it("stays quiet while the workspace is away, and once it is back", async () => {
    await saveMemory(memoryDir(), { name: "roofer", text: "Dale." });
    await build();
    // All of it but the chat, whose records this test has in the same folder.
    const { identityFile } = workspaceLayout(root);
    await fs.rename(memoryDir(), `${memoryDir()} away`);
    await fs.rename(identityFile, `${identityFile} away`);
    expect(await build()).toBeUndefined();
    // Nor is the chat's own change told, as one the chat forgot would be.
    expect(
      await memoryToldByTurn([
        { change: "changed", kind: "memory", name: "roofer" },
      ]),
    ).toBeUndefined();

    await fs.rename(`${memoryDir()} away`, memoryDir());
    await fs.rename(`${identityFile} away`, identityFile);
    expect(await build()).toBeUndefined();
  });

  it("stays quiet about a change the chat was told of by its own command", async () => {
    const { memory } = await saveMemory(memoryDir(), {
      name: "one",
      text: "One.",
    });
    await ownTurn(memory.name);

    expect(await build()).toBeUndefined();
  });

  it("still tells a change made elsewhere before the chat's own", async () => {
    await saveMemory(memoryDir(), { name: "address", text: "Portland." });
    await build();

    await saveMemory(memoryDir(), { name: "roofer", text: "Dale." });
    const { memory } = await saveMemory(memoryDir(), {
      name: "pacific-time",
      text: "Pacific.",
    });
    await ownTurn(memory.name);

    expect(await build()).toMatchObject({
      data: {
        forgotten: [],
        memories: [{ name: "roofer", text: "Dale." }],
        tells: "changes",
      },
    });
  });

  it("stays quiet about a memory the chat forgot itself", async () => {
    await saveMemory(memoryDir(), { name: "one", text: "One." });
    await saveMemory(memoryDir(), { name: "two", text: "Two." });
    await build();

    await forgetMemory(memoryDir(), "one", { trash: STUB_TRASH });
    await ownTurn("one");

    expect(await build()).toBeUndefined();
  });

  it("tells the whole again once a rollover cut the note that told it", async () => {
    await saveMemory(memoryDir(), { name: "one", text: "One." });
    await build();
    // The newest message keeps its notes, so the one before it loses its own.
    expect(await build()).toBeUndefined();

    await rollOver(2);

    expect(await build()).toMatchObject({
      data: { memories: [{ name: "one" }], tells: "whole" },
    });
  });

  // A branch copies its chat's messages, marks and all, and the chat's
  // boundary only when the copy reaches it, so a branch taken between two
  // rollovers has a mark and no boundary: its model is sent the whole copy.
  it("tells nothing again past a mark with no boundary stored", async () => {
    await saveMemory(memoryDir(), { name: "one", text: "One." });
    await build();
    await writeMessage(chatId, sessionId, "assistant", [
      {
        data: { droppedMessages: 2, retainedUserMessages: 0 },
        type: "data-contextRollover",
      },
    ]);

    expect(await build()).toBeUndefined();
  });

  it("tells what a rollover cut and not the change its newest message still carries", async () => {
    await saveMemory(memoryDir(), { name: "one", text: "One." });
    await build();
    await saveMemory(memoryDir(), { name: "two", text: "Two." });
    await build();
    await rollOver(2);

    const again = await build();
    expect(
      again?.type === "data-memory" &&
        again.data.memories.map(({ name }) => name),
    ).toEqual(["one"]);
    expect(await build()).toBeUndefined();
  });
});
