import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import {
  instructionsChanges,
  instructionsDigest,
} from "./instructions-changes";

const sessionId = StoreId.newSessionId();

type Picture = {
  /** The computer the message says the chat has moved to. */
  computer?: string;
  notAtHand?: true;
  project?: {
    folders?: string[];
    id?: string;
    instructions?: string;
    instructionsNotRead?: true;
    missing?: true;
    name: string;
  } | null;
  sentWith?: StoreId.Message;
  /** No words of its own: what the app writes after a message. */
  wordless?: true;
  workspace?: string;
};

const sent = (picture: Picture = {}): SessionMessage.WithParts => {
  const id = StoreId.newMessageId();
  const metadata = () => ({
    createdAt: new Date("2026-11-08T12:00:00Z"),
    id: StoreId.newPartId(),
    messageId: id,
    sessionId,
  });
  const parts: SessionMessagePart.Type[] = [
    ...(picture.wordless
      ? []
      : [{ metadata: metadata(), text: "hi", type: "text" as const }]),
    ...(picture.computer === undefined
      ? []
      : [
          {
            data: { computer: picture.computer },
            metadata: metadata(),
            type: "data-environmentChange" as const,
          },
        ]),
    ...(picture.project === undefined
      ? []
      : [
          {
            data: { project: picture.project },
            metadata: metadata(),
            type: "data-project" as const,
          },
        ]),
    ...("workspace" in picture || picture.notAtHand
      ? [
          {
            data: {
              file: "AGENTS.md",
              ...(picture.workspace && { instructions: picture.workspace }),
              ...(picture.notAtHand && { notAtHand: true as const }),
            },
            metadata: metadata(),
            type: "data-workspaceInstructions" as const,
          },
        ]
      : []),
  ];
  return {
    id,
    metadata: {
      createdAt: new Date("2026-11-08T12:00:00Z"),
      ...(picture.sentWith && { sentWith: picture.sentWith }),
      sessionId,
    },
    parts,
    role: "user",
  };
};

const changesOf = (pictures: Picture[]) => {
  const messages = pictures.map(sent);
  const changes = instructionsChanges(messages);
  return messages.map((message) => changes.get(message.id) ?? []);
};

type TurnRecord =
  | {
      data: SessionMessageDataPart.ChatChangesDataPart;
      type: "data-chatChanges";
    }
  | {
      data: SessionMessageDataPart.SetupChangesDataPart;
      type: "data-setupChanges";
    };

/** The last message of a turn, with what the turn recorded of its own changes. */
const ended = (record: TurnRecord): SessionMessage.WithParts => {
  const id = StoreId.newMessageId();
  const createdAt = new Date("2026-11-08T12:00:00Z");
  return {
    id,
    metadata: {
      createdAt,
      finishReason: "stop",
      modelId: "mock-model",
      providerId: "instrument",
      sessionId,
    },
    parts: [
      {
        ...record,
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
      },
    ],
    role: "assistant",
  };
};

const changedGaming = {
  change: "changed",
  id: "p1",
  kind: "project",
  name: "Gaming",
} as const;

const wrote = (instructions: string) =>
  ended({
    data: {
      changes: [{ ...changedGaming, instructions: true }],
      told: { projects: { p1: instructionsDigest(instructions) } },
    },
    type: "data-setupChanges",
  });

const chatId = ChatIdSchema.parse("raids");

const moved = (chat: ChatId, after: string | null) =>
  ended({
    data: { changes: [{ after, before: null, chat, field: "project" }] },
    type: "data-chatChanges",
  });

/** Which of the messages have a card, by place. */
const told = (messages: SessionMessage.WithParts[]) => {
  const changes = instructionsChanges(messages, chatId);
  return messages.flatMap(({ id }, at) => (changes.has(id) ? [at] : []));
};

const gaming = { id: "p1", name: "Gaming" };

describe("instructionsChanges", () => {
  it("says nothing of the picture a chat starts with", () => {
    expect(
      changesOf([
        { project: { ...gaming, instructions: "WoW" }, workspace: "Be brief" },
        { project: { ...gaming, instructions: "WoW" }, workspace: "Be brief" },
      ]),
    ).toEqual([[], []]);
  });

  it("names instructions updated and cleared in the same project", () => {
    expect(
      changesOf([
        { project: gaming },
        { project: { ...gaming, instructions: "WoW" } },
        { project: gaming },
      ]),
    ).toMatchInlineSnapshot(`
      [
        [],
        [
          {
            "foldersAdded": 0,
            "foldersRemoved": 0,
            "instructions": "updated",
            "kind": "project",
            "project": {
              "id": "p1",
              "name": "Gaming",
            },
          },
        ],
        [
          {
            "foldersAdded": 0,
            "foldersRemoved": 0,
            "instructions": "cleared",
            "kind": "project",
            "project": {
              "id": "p1",
              "name": "Gaming",
            },
          },
        ],
      ]
    `);
  });

  it("counts folders added and removed", () => {
    expect(
      changesOf([
        { project: { ...gaming, folders: ["/a", "/b"] } },
        { project: { ...gaming, folders: ["/b", "/c", "/d"] } },
      ])[1],
    ).toMatchInlineSnapshot(`
      [
        {
          "foldersAdded": 2,
          "foldersRemoved": 1,
          "kind": "project",
          "project": {
            "id": "p1",
            "name": "Gaming",
          },
        },
      ]
    `);
  });

  it("reads a move, a removal, and a filing after the chat began", () => {
    expect(
      changesOf([
        {},
        { project: gaming },
        { project: { id: "p2", name: "Work" } },
        { project: null },
      ]).map((found) => found.map((change) => change.kind)),
    ).toEqual([[], ["filed"], ["filed"], ["unfiled"]]);
  });

  it("keeps a renamed project the same one by its id", () => {
    expect(
      changesOf([
        { project: gaming },
        { project: { id: "p1", name: "Games" } },
      ]),
    ).toEqual([[], []]);
  });

  it("reads a rename as a move on parts stored without an id", () => {
    expect(
      changesOf([
        { project: { name: "Gaming" } },
        { project: { name: "Games" } },
      ]).map((found) => found.map((change) => change.kind)),
    ).toEqual([[], ["filed"]]);
  });

  it("names the workspace's instructions written after the chat began, and cleared", () => {
    expect(
      changesOf([{}, { workspace: "Be brief" }, { workspace: "" }]),
    ).toEqual([
      [],
      [{ instructions: "updated", kind: "workspace" }],
      [{ instructions: "cleared", kind: "workspace" }],
    ]);
  });

  it("takes instructions that could not be read for the ones before them", () => {
    const written = { ...gaming, instructions: "WoW" };
    const elsewhere = { ...gaming, missing: true as const };
    expect(
      changesOf([
        { project: written, workspace: "Be brief" },
        { notAtHand: true, project: elsewhere },
        { project: written, workspace: "Be brief" },
      ]),
    ).toEqual([[], [], []]);
    const downloading = { ...gaming, instructionsNotRead: true as const };
    expect(
      changesOf([
        { project: written },
        { project: downloading },
        { project: { ...gaming, instructions: "Raids" } },
      ]).map((found) => found.length),
    ).toEqual([0, 0, 1]);
    // Never read before, so what they said then is not known.
    expect(changesOf([{ project: elsewhere }, { project: written }])).toEqual([
      [],
      [],
    ]);
  });

  it("compares no folders where the chat moved to another computer", () => {
    const at = (folder: string) => ({ ...gaming, folders: [folder] });
    expect(
      changesOf([
        { project: at("/Users/a/raids") },
        { computer: "Laptop", project: at("/home/a/raids") },
      ]),
    ).toEqual([[], []]);
  });

  it("leaves out what the chat's own turn wrote, and tells what the person wrote after it", () => {
    const saying = (instructions: string) =>
      sent({ project: { ...gaming, instructions } });
    expect(told([saying("WoW"), wrote("Raids"), saying("Raids")])).toEqual([]);
    expect(told([saying("WoW"), wrote("Raids"), saying("Chess")])).toEqual([2]);
    // The person takes the turn's words out, then puts them back.
    expect(
      told([
        saying("WoW"),
        wrote("Raids"),
        saying("Raids"),
        saying("WoW"),
        saying("Raids"),
      ]),
    ).toEqual([3, 4]);
    // A task that ended woke the chat for a second turn, which wrote them.
    expect(
      told([
        saying("WoW"),
        moved(chatId, "p1"),
        wrote("Raids"),
        saying("Raids"),
      ]),
    ).toEqual([]);
    // Sent while the turn that wrote them was running.
    expect(
      told([saying("WoW"), saying("Raids"), saying("Raids"), wrote("Raids")]),
    ).toEqual([]);
  });

  it("leaves out the workspace instructions the chat's own turn wrote, not the person's", () => {
    const wroteForEveryChat = ended({
      data: {
        changes: [
          { change: "changed", kind: "instructions", name: "workspace" },
        ],
        told: { workspaceInstructions: instructionsDigest("Be kind") },
      },
      type: "data-setupChanges",
    });
    const brief = sent({ workspace: "Be brief" });
    expect(
      told([brief, wroteForEveryChat, sent({ workspace: "Be kind" })]),
    ).toEqual([]);
    expect(
      told([brief, wroteForEveryChat, sent({ workspace: "Be loud" })]),
    ).toEqual([2]);
  });

  it("leaves out the folders the chat's own turn added and removed, and counts the person's", () => {
    const at = (...folders: string[]) =>
      sent({ project: { ...gaming, folders } });
    const turn = ended({
      data: {
        changes: [
          { ...changedGaming, folders: { added: ["/b"], removed: ["/a"] } },
        ],
      },
      type: "data-setupChanges",
    });
    expect(told([at("/a"), turn, at("/b")])).toEqual([]);
    const byBoth = at("/b", "/c");
    expect(
      instructionsChanges([at("/a"), turn, byBoth], chatId).get(byBoth.id),
    ).toMatchObject([{ foldersAdded: 1, foldersRemoved: 0 }]);
  });

  it("leaves out a move the chat made of itself, not the person's or one it made of another chat", () => {
    const filed = sent({ project: gaming });
    expect(told([sent(), moved(chatId, "p1"), filed])).toEqual([]);
    expect(told([filed, moved(chatId, null), sent({ project: null })])).toEqual(
      [],
    );
    const other = ChatIdSchema.parse("chess");
    expect(told([sent(), moved(other, "p1"), filed])).toEqual([2]);
    expect(told([sent(), moved(chatId, "p2"), filed])).toEqual([2]);
  });

  it("gives a message what the app and the messages sent with it brought", () => {
    const first = sent({ workspace: "Be brief" });
    const second = sent();
    const notes = sent({ wordless: true, workspace: "Be kind" });
    const third = sent({ workspace: "Be brief" });
    const withThird = sent({ sentWith: third.id, workspace: "Be quick" });
    expect([
      ...instructionsChanges([first, second, notes, third, withThird]).keys(),
    ]).toEqual([second.id, third.id]);
  });
});
