import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TASKS_DIR_NAME } from "../constants";
import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { type OpenedTab } from "../schemas/chat-state";
import { StoreId } from "../schemas/store-id";
import { BrowserTargetIdSchema } from "../types";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { chatDir } from "./record-folders";
import { getChatState, rateReply, setChatState } from "./chat-record";
import { newDeviceId } from "./records/device-id";
import { workspacePlaces } from "./workspace-places";

const id = ChatIdSchema.parse("task-record-test");

let chatId: ChatId;
let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "task-record-test-"));
  const tasksDir = path.join(root, TASKS_DIR_NAME);
  chatId = createMockChatConfigForDir(path.join(tasksDir, id)).chatId;
  await fs.mkdir(chatDir(chatId), { recursive: true });
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

function statePath(device: string = workspacePlaces().deviceId): string {
  return path.join(chatDir(chatId), `state.${device}.json`);
}

async function writeJson(file: string, record: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(record, null, 2), "utf8");
}

/** A tab an agent of the chat opened, as the state file keeps one. */
function heldTab(): OpenedTab {
  return { id: BrowserTargetIdSchema.parse(StoreId.newTabId()) };
}

const tabA = heldTab();
const tabB = heldTab();
const tabC = heldTab();
const tabD = heldTab();
const tabE = heldTab();
const tabF = heldTab();

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

describe("this device's state", () => {
  it("answers empty for a chat with no state file", async () => {
    await expect(getChatState(chatDir(chatId))).resolves.toEqual({
      closedTabs: [],
      openedTabs: [],
      ratedReplies: {},
    });
  });

  it("is written to this device's own file", async () => {
    await setChatState(chatDir(chatId), { openedTabs: [tabA] });

    expect(await readJson(statePath())).toEqual({
      openedTabs: [tabA],
    });
  });

  // The reason the file is per device: a turn on another computer writes its
  // own state, and this one's tabs stay as they were.
  it("never clobbers another device's state, nor reads it", async () => {
    const other = newDeviceId();
    const theirs = {
      openedTabs: [],
      closedTabs: [
        {
          id: "tab_01M57YZVESD48Z1K45RY4CKY04",
          reason: "tabCap",
          url: "https://example.com/",
        },
      ],
    };
    await writeJson(statePath(other), theirs);

    await setChatState(chatDir(chatId), { openedTabs: [tabB] });
    await writeJson(statePath(other), { ...theirs, openedTabs: [tabC] });
    await setChatState(chatDir(chatId), { openedTabs: [tabB, tabD] });

    expect(await getChatState(chatDir(chatId))).toEqual({
      openedTabs: [tabB, tabD],
      closedTabs: [],
      ratedReplies: {},
    });
    expect(await readJson(statePath(other))).toEqual({
      ...theirs,
      openedTabs: [tabC],
    });
  });

  it("answers empty for a state it cannot read", async () => {
    await writeJson(statePath(), { openedTabs: "not a list at all" });

    expect(await getChatState(chatDir(chatId))).toEqual({
      closedTabs: [],
      openedTabs: [],
      ratedReplies: {},
    });
  });

  it("keeps a reply's rating under its last message, and a changed answer over the first", async () => {
    const reply = StoreId.newMessageId();
    await rateReply(chatDir(chatId), reply, "bad");
    await rateReply(chatDir(chatId), reply, "good");

    expect(await readJson(statePath())).toEqual({
      ratedReplies: { [reply]: "good" },
    });
  });

  it("carries forward a field it cannot read", async () => {
    await writeJson(statePath(), { futureNested: "keep me" });

    await setChatState(chatDir(chatId), { openedTabs: [tabE] });

    expect(await readJson(statePath())).toEqual({
      openedTabs: [tabE],
      futureNested: "keep me",
    });
  });

  it("refuses to replace a state file it could not read", async () => {
    await fs.writeFile(statePath(), '{ "openedTabs": [', "utf8");

    await expect(
      setChatState(chatDir(chatId), { openedTabs: [tabF] }),
    ).rejects.toThrow(/unreadable/);

    expect(await fs.readFile(statePath(), "utf8")).toBe('{ "openedTabs": [');
  });
});
