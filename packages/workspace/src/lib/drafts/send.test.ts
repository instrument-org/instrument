import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { logFileName } from "../records/file-names";
import { recordLine } from "../records/record";
import {
  assistantMessage,
  at,
  DEVICE_A,
  DEVICE_B,
  header,
  messageId,
  messageRecord,
  partId,
  partRecord,
  sessionId,
  textPart,
} from "../records/test-records";
import { workspaceLayout } from "../workspace-layout";
import { type DraftFile } from "./draft-file";
import {
  findDraft,
  makeDraftFolder,
  readDrafts,
  writeDraftFile,
} from "./draft-folder";
import {
  draftMessagesInFolder,
  type DraftToSettle,
  OTHER_SENDER_WAIT_MS,
  settleSentDrafts,
} from "./send";

/**
 * A send, step by step, with the app stopped between each: the next launch
 * must either finish the send or leave a draft that can be sent again.
 *
 * Over a real folder, since what is being checked is what a launch reads
 * there after each step.
 */

const CHAT = ChatIdSchema.parse("2026-10-14-quiet-dishwashers");
const ZONE = "America/New_York";
const WORDS = "Find a quiet dishwasher under $900.";

let rootDir: string;

beforeEach(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "drafts-send-"));
});

afterEach(() => {
  fs.rmSync(rootDir, { force: true, recursive: true });
});

/** A draft's file as the drafts' writer hands it to the rule. */
function toSettle({ draft: file }: { draft: DraftFile }): DraftToSettle[] {
  const chat = ChatIdSchema.safeParse(file.sending ?? file.chat);
  if (!chat.success) {
    return [];
  }
  return [
    {
      chatId: chat.data,
      id: file.id,
      isOnItsWay: file.sending !== undefined,
      ...(file.sender === undefined ? {} : { sender: file.sender }),
      updatedAt: file.updated.getTime(),
    },
  ];
}

/** The launch's rule over the drafts on DEVICE_A. */
async function finish({ now }: { now?: number } = {}) {
  return settleSentDrafts({
    chatsDir: chatsDir(),
    deviceId: DEVICE_A,
    drafts: (await readDrafts(rootDir)).flatMap(toSettle),
    ...(now === undefined ? {} : { now }),
  });
}

function draft(more: Partial<DraftFile> = {}): DraftFile {
  const created = new Date("2026-10-14T18:22:04.000Z");
  return { created, id: "d1", updated: created, words: WORDS, ...more };
}

/** Step 1 of a send: the draft, as the person left it when they pressed Send. */
function waitingDraft(more: Partial<DraftFile> = {}) {
  return makeDraftFolder({ draft: draft(more), rootDir, timeZone: ZONE });
}

/**
 * Step 2 of a send: the draft names the chat it is going into, as the app's
 * draft store writes it when it claims the draft.
 */
async function pointAtChat(
  draftId: string,
  {
    sender = DEVICE_A,
    updated = new Date(),
  }: { sender?: string; updated?: Date } = {},
) {
  const found = await findDraft(rootDir, draftId);
  if (found) {
    writeDraftFile(found.file, {
      ...found.draft,
      sender,
      sending: CHAT,
      updated,
    });
  }
}

/**
 * Step 3 of a send: the chat's records hold the message, which names the
 * draft it came from. Written as the records are written, a line in a log.
 */
function messageNaming(fromDraft: string | undefined, chatId: ChatId = CHAT) {
  const dir = path.join(workspaceLayout(rootDir).chatsDir, chatId);
  fs.mkdirSync(dir, { recursive: true });
  const session = sessionId(1);
  const named: SessionMessage.User = {
    id: messageId(1),
    metadata: {
      createdAt: new Date(),
      ...(fromDraft === undefined ? {} : { fromDraft }),
      sessionId: session,
    },
    role: "user",
  };
  fs.writeFileSync(
    path.join(dir, logFileName(session, DEVICE_A)),
    recordLine(header(1, { device: DEVICE_A, id: session })) +
      recordLine(messageRecord(2, named)),
  );
}

/** The draft's message written, as the message route marks it: `sent` beside `sending`. */
async function markSent(draftId: string) {
  const found = await findDraft(rootDir, draftId);
  if (found) {
    writeDraftFile(found.file, { ...found.draft, sent: messageId(1) });
  }
}

/** Another record appended to the chat's log, after the message. */
function append(...records: Parameters<typeof recordLine>[0][]) {
  fs.appendFileSync(
    path.join(chatsDir(), CHAT, logFileName(sessionId(1), DEVICE_A)),
    records.map((record) => recordLine(record)).join(""),
  );
}

/** A Stop taking the message back before any answer, as every device reads it. */
function takeBack() {
  append({
    at: at(10),
    messages: [messageId(1)],
    seq: 3,
    t: "retract",
  });
}

describe("a send stopped between its steps", () => {
  it("leaves the draft alone when it stops before the draft names its chat", async () => {
    waitingDraft();

    expect(await finish()).toEqual({ finished: [], left: [], released: [] });
  });

  it("gives the draft back to be sent again when it stops before the message", async () => {
    waitingDraft();
    await pointAtChat("d1");

    expect(await finish()).toEqual({
      finished: [],
      left: [],
      released: ["d1"],
    });
  });

  it("finishes the send when it stops after the message, before the folder goes", async () => {
    waitingDraft();
    await pointAtChat("d1");
    messageNaming("d1");

    expect(await finish()).toEqual({
      finished: ["d1"],
      left: [],
      released: [],
    });
  });
});

describe("finishing the sends a launch finds", () => {
  it("finishes only the draft the message names, of several for one chat", async () => {
    waitingDraft();
    waitingDraft({ id: "d2", words: "Queued for after." });
    waitingDraft({ id: "d3", words: "And this one too." });
    for (const id of ["d1", "d2", "d3"]) {
      await pointAtChat(id);
    }
    messageNaming("d2");

    const settled = await finish();

    expect(settled.finished).toEqual(["d2"]);
    expect(settled.released.toSorted()).toEqual(["d1", "d3"]);
  });

  it("gives back a draft whose chat holds another draft's message", async () => {
    waitingDraft();
    await pointAtChat("d1");
    messageNaming("some-other-draft");

    expect(await finish()).toEqual({
      finished: [],
      left: [],
      released: ["d1"],
    });
  });

  it("gives back a draft whose chat has messages from no draft at all", async () => {
    waitingDraft();
    await pointAtChat("d1");
    messageNaming(undefined);

    expect((await finish()).released).toEqual(["d1"]);
  });

  it("finishes a reply not on its way only where its chat holds its message", async () => {
    waitingDraft({ chat: CHAT });
    waitingDraft({ chat: CHAT, id: "d2", words: "Still typing this one." });
    messageNaming("d1");

    expect(await finish()).toMatchInlineSnapshot(`
      {
        "finished": [
          "d1",
        ],
        "left": [
          {
            "id": "d2",
            "reason": "2026-10-14-quiet-dishwashers holds no message from it",
          },
        ],
        "released": [],
      }
    `);
  });

  it("says so and leaves the draft where its chat's records cannot be read", async () => {
    waitingDraft();
    await pointAtChat("d1");
    const dir = path.join(chatsDir(), CHAT);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    // A folder's place taken by a file is the shape of a record folder this
    // cannot read at all.
    fs.writeFileSync(dir, "not a folder");

    const settled = await finish();

    expect(settled.finished).toEqual([]);
    expect(settled.released).toEqual([]);
    expect(settled.left[0]?.reason).toContain(
      "its chat's records could not be read",
    );
  });

  it("leaves a draft whose chat is in the workspace folder and not yet in the local copy", async () => {
    waitingDraft();
    await pointAtChat("d1");
    messageNaming("d1");

    const settled = await settleSentDrafts({
      chatsDir: path.join(rootDir, "local-copy"),
      deviceId: DEVICE_A,
      drafts: (await readDrafts(rootDir)).flatMap(toSettle),
      folderChatsDir: chatsDir(),
    });

    expect(settled).toEqual({
      finished: [],
      left: [{ id: "d1", reason: "its chat is not on this computer yet" }],
      released: [],
    });
  });

  it("reads each chat's messages through `messagesIn` where given, and leaves a draft whose send is under way", async () => {
    waitingDraft();
    await pointAtChat("d1");
    waitingDraft({ id: "d2" });
    await pointAtChat("d2");
    const read: ChatId[] = [];

    const settled = await settleSentDrafts({
      chatsDir: chatsDir(),
      deviceId: DEVICE_A,
      drafts: (await readDrafts(rootDir)).flatMap(toSettle),
      messagesIn: (chatId) => {
        read.push(chatId);
        const message = { isUnanswered: true, sessionId: sessionId(1) };
        return Promise.resolve({
          messages: new Map([
            ["d1", message],
            ["d2", message],
          ]),
          underWay: ["d2"],
        });
      },
    });

    expect(settled).toEqual({
      finished: ["d1"],
      left: [{ id: "d2", reason: `its send into ${CHAT} is under way` }],
      released: [],
    });
    expect(read).toEqual([CHAT]);
  });

  it("leaves a draft another computer is sending to it, its message maybe still syncing", async () => {
    waitingDraft();
    await pointAtChat("d1", { sender: DEVICE_B });

    expect((await finish()).left).toMatchInlineSnapshot(`
      [
        {
          "id": "d1",
          "reason": "dev_BBBBBBBB is sending it into 2026-10-14-quiet-dishwashers",
        },
      ]
    `);
  });

  it("gives the person back a draft another computer claimed over a day ago", async () => {
    waitingDraft();
    await pointAtChat("d1", { sender: DEVICE_B });

    expect(
      (await finish({ now: Date.now() + OTHER_SENDER_WAIT_MS })).released,
    ).toEqual(["d1"]);
  });
});

describe("a draft whose message was written", () => {
  it("is finished at a launch, its turn being over", async () => {
    waitingDraft();
    await pointAtChat("d1");
    messageNaming("d1");
    await markSent("d1");

    expect((await finish()).finished).toEqual(["d1"]);
  });

  it("is the person's again where its message was taken back", async () => {
    waitingDraft();
    await pointAtChat("d1");
    messageNaming("d1");
    await markSent("d1");
    takeBack();

    expect(await finish()).toEqual({
      finished: [],
      left: [],
      released: ["d1"],
    });
  });
});

describe("where a draft's message stands in its chat", () => {
  const chatFolder = () => path.join(chatsDir(), CHAT);

  it("is unanswered until a reply says something", async () => {
    messageNaming("d1");

    expect(await draftMessagesInFolder(chatFolder())).toEqual(
      new Map([["d1", { isUnanswered: true, sessionId: sessionId(1) }]]),
    );

    append(
      messageRecord(3, assistantMessage(sessionId(1), messageId(2), at(5))),
      partRecord(
        4,
        textPart(sessionId(1), messageId(2), partId(1), "Looking.", at(5)),
      ),
    );

    expect((await draftMessagesInFolder(chatFolder())).get("d1")).toEqual({
      isUnanswered: false,
      sessionId: sessionId(1),
    });
  });

  it("is nowhere once taken back, or in a chat that is gone", async () => {
    messageNaming("d1");
    takeBack();

    expect(await draftMessagesInFolder(chatFolder())).toEqual(new Map());
    expect(await draftMessagesInFolder(path.join(chatsDir(), "gone"))).toEqual(
      new Map(),
    );
  });
});

function chatsDir(): string {
  return workspaceLayout(rootDir).chatsDir;
}
