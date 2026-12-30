import { type ChatId } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import {
  applyDraftOps,
  type Draft,
  type DraftOp,
  draftUpdateOf,
  holdsSomething,
  isLeftEmpty,
  isUntouched,
  repliesOf,
} from "./drafts";

const CHAT = "2026-10-19-latest-tweet" as ChatId;
const OTHER = "2026-10-19-taxes" as ChatId;

const draft = (id: string, more: Partial<Draft> = {}): Draft => ({
  createdAt: 1,
  id,
  updatedAt: 1,
  words: "",
  ...more,
});

describe("a draft the app filled in", () => {
  const link = draft("a", {
    prefilled: "Add this skill",
    projectId: "house",
    words: "Add this skill",
  });
  const after = (...ops: DraftOp[]) =>
    applyDraftOps([link], ops).map(isUntouched);

  it("is untouched as it was made, and once an edit is undone", () => {
    const words = (text: string): DraftOp => ({
      at: 2,
      id: "a",
      set: { words: text },
      type: "update",
    });
    expect(after()).toEqual([true]);
    expect(after(words("Add this skill please"))).toEqual([false]);
    expect(after(words("Add"), words("Add this skill"))).toEqual([true]);
  });

  it.each<[string, DraftOp[]]>([
    [
      "given a file",
      [
        {
          at: 2,
          id: "a",
          items: [{ kind: "folder", path: "/b" }],
          type: "attach",
        },
      ],
    ],
    [
      "filed elsewhere",
      [{ at: 2, id: "a", set: { projectId: "garden" }, type: "update" }],
    ],
    [
      "sent and taken back",
      [
        {
          at: 2,
          chatId: "2026-10-19-hi-abcd" as ChatId,
          id: "a",
          type: "claim",
          words: "Add this skill",
        },
        { id: "a", type: "release" },
      ],
    ],
  ])("is the person's once %s", (_what, ops) => {
    expect(after(...ops)).toEqual([false]);
  });
});

describe("a draft whose only thing is a file being copied into its folder", () => {
  const video = {
    from: "/Users/sam/Library/Messages/Attachments/clip.mov",
    id: "i1",
    mediaType: "video/quicktime",
    name: "clip.mov",
    size: 5,
  };

  it("holds something until the file is taken out", () => {
    const copying = draft("a", { copying: [video] });
    expect(isLeftEmpty(copying, { hasTabs: false })).toBe(false);

    const [emptied] = applyDraftOps(
      [copying],
      [{ at: 2, copies: ["i1"], id: "a", paths: [], type: "detach" }],
    );
    expect(emptied).toEqual(draft("a", { updatedAt: 2 }));
  });

  it("is made again without it, as only main knows what it is copying", () => {
    expect(
      applyDraftOps(
        [],
        [{ draft: draft("a", { copying: [video] }), type: "create" }],
      ),
    ).toEqual([draft("a")]);
    expect(
      draftUpdateOf(draft("a"), draft("a", { copying: [video] }), 1),
    ).toBeUndefined();
  });
});

describe("applying ops", () => {
  it("makes a draft once, whatever a second create with its id says", () => {
    const made = applyDraftOps(
      [],
      [
        { draft: draft("a", { words: "first" }), type: "create" },
        { draft: draft("a", { words: "second" }), type: "create" },
      ],
    );
    expect(made.map((entry) => entry.words)).toEqual(["first"]);
  });

  it("sets and clears fields, stamping the draft only when the update says when", () => {
    const [stamped] = applyDraftOps(
      [draft("a", { projectId: "house" })],
      [
        {
          at: 5,
          id: "a",
          set: { words: "Plan the trip" },
          type: "update",
          unset: ["projectId"],
        },
      ],
    );
    expect(stamped).toEqual(
      draft("a", { updatedAt: 5, words: "Plan the trip" }),
    );

    const [left] = applyDraftOps(
      [draft("a")],
      [{ id: "a", set: { words: "Plan" }, type: "update" }],
    );
    expect(left?.updatedAt).toBe(1);
  });

  it("leaves a draft that is gone gone, whatever is sent to it after", () => {
    expect(
      applyDraftOps(
        [draft("a")],
        [
          { id: "a", type: "remove" },
          { at: 2, id: "a", set: { words: "late" }, type: "update" },
        ],
      ),
    ).toEqual([]);
  });

  it("keeps every other draft as the same object, so a list can tell what changed", () => {
    const other = draft("b");
    const [, kept] = applyDraftOps(
      [draft("a"), other],
      [{ at: 2, id: "a", set: { words: "x" }, type: "update" }],
    );
    expect(kept).toBe(other);
  });

  it("attaches a path once and detaches it by path, stamping only a draft that changed", () => {
    const quote = { kind: "folder" as const, path: "/Users/sam/Quotes" };
    const notes = { kind: "folder" as const, path: "/Users/sam/Notes" };
    const [attached] = applyDraftOps(
      [draft("a", { attached: [quote] })],
      [
        { at: 2, id: "a", items: [quote, notes], type: "attach" },
        { at: 3, id: "a", items: [notes], type: "attach" },
      ],
    );
    expect(attached).toEqual(
      draft("a", { attached: [quote, notes], updatedAt: 2 }),
    );

    const [detached] = applyDraftOps(
      [draft("a", { attached: [quote] })],
      [
        { at: 2, id: "a", paths: [quote.path], type: "detach" },
        { at: 3, id: "a", paths: [notes.path], type: "detach" },
      ],
    );
    expect(detached).toEqual(draft("a", { updatedAt: 2 }));
  });

  it("claims a new chat's draft for its chat without making it that chat's reply, and releases it as it was", () => {
    const before = [draft("a", { words: "what's my latest t" })];
    const claimed = applyDraftOps(before, [
      {
        at: 3,
        chatId: CHAT,
        id: "a",
        type: "claim",
        words: "what's my latest tweet",
      },
    ]);
    expect(claimed[0]).toMatchObject({
      send: { chatId: CHAT, stage: "sending" },
      words: "what's my latest tweet",
    });
    expect(claimed[0]?.chatId).toBeUndefined();
    expect(repliesOf(claimed, CHAT)).toEqual([]);

    const released = applyDraftOps(claimed, [{ id: "a", type: "release" }]);
    expect(released[0]?.send).toBeUndefined();
    expect(released[0]?.chatId).toBeUndefined();
  });
});

describe("a draft's send, one stage at a time", () => {
  const claim = {
    at: 2,
    chatId: CHAT,
    id: "a",
    type: "claim",
    words: "hi",
  } as const;
  const sent = { id: "a", messageId: "m1", type: "sent" } as const;
  const stageAfter = (...ops: Parameters<typeof applyDraftOps>[1]) =>
    applyDraftOps([draft("a", { chatId: CHAT })], ops)[0]?.send;

  it.each<[string, Parameters<typeof applyDraftOps>[1], unknown]>([
    ["claimed", [claim], { chatId: CHAT, stage: "sending" }],
    [
      "claimed, then its message written",
      [claim, sent],
      { chatId: CHAT, messageId: "m1", stage: "sent" },
    ],
    ["written with no claim, which no send makes", [sent], undefined],
    [
      "taken back once its message is written",
      [claim, sent, { id: "a", type: "release" }],
      undefined,
    ],
    [
      "released after a failed send",
      [claim, { id: "a", type: "release" }],
      undefined,
    ],
  ])("is %s", (_name, ops, stage) => {
    expect(stageAfter(...ops)).toEqual(stage);
  });

  it("goes from an ask straight to the chat it is sent into", () => {
    const asked = draft("a", { send: { device: "dev_A", stage: "asked" } });
    expect(applyDraftOps([asked], [claim])[0]?.send).toEqual({
      chatId: CHAT,
      stage: "sending",
    });
    expect(
      applyDraftOps([asked], [{ id: "a", type: "release" }])[0]?.send,
    ).toBeUndefined();
  });

  it("keeps a sent draft whole until it finishes, then lets it go", () => {
    const kept = applyDraftOps(
      [draft("a", { chatId: CHAT, words: "hi" })],
      [claim, sent],
    );
    expect(kept[0]).toMatchObject({ chatId: CHAT, words: "hi" });
    expect(repliesOf(kept, CHAT)).toEqual([]);
    expect(applyDraftOps(kept, [{ id: "a", type: "finish" }])).toEqual([]);
  });
});

describe("a chat's replies", () => {
  it("are its drafts that are not on their way into it", () => {
    const drafts = [
      draft("waiting", { chatId: CHAT }),
      draft("sending", {
        chatId: CHAT,
        send: { chatId: CHAT, stage: "sending" },
      }),
      draft("sent", {
        chatId: CHAT,
        send: { chatId: CHAT, messageId: "m1", stage: "sent" },
      }),
      draft("asked", {
        chatId: CHAT,
        send: { device: "dev_A", stage: "asked" },
      }),
      draft("elsewhere", { chatId: OTHER }),
      draft("new chat"),
    ];
    expect(repliesOf(drafts, CHAT).map((entry) => entry.id)).toEqual([
      "waiting",
      "asked",
    ]);
  });

  it.each([
    ["words", { words: "hi" }, true],
    ["only whitespace", { words: " \n" }, false],
    [
      "something attached",
      { attached: [{ kind: "folder" as const, path: "/a" }] },
      true,
    ],
    [
      "something named",
      { context: [{ kind: "link" as const, url: "https://example.com/" }] },
      true,
    ],
  ])("hold something with %s: %s", (_case, more, holds) => {
    expect(holdsSomething(draft("a", more))).toBe(holds);
  });
});

describe("the update between two drafts", () => {
  it("names only the fields that changed, and the ones cleared", () => {
    const from = draft("a", { chatId: CHAT, projectId: "house", words: "a" });
    const to = draft("a", { projectId: "money", words: "a" });
    expect(draftUpdateOf(from, to, 9)).toEqual({
      at: 9,
      id: "a",
      set: { projectId: "money" },
      type: "update",
      unset: ["chatId"],
    });
  });

  it("is nothing where the drafts agree, the stamp aside", () => {
    expect(
      draftUpdateOf(draft("a"), draft("a", { updatedAt: 99 }), 5),
    ).toBeUndefined();
  });

  it("leaves the stamp out when asked to", () => {
    expect(
      draftUpdateOf(draft("a"), draft("a", { words: "b" }), null),
    ).not.toHaveProperty("at");
  });

  it("never carries the draft's identity or its send", () => {
    const op = draftUpdateOf(
      draft("a"),
      {
        ...draft("b", {
          createdAt: 7,
          send: { chatId: CHAT, stage: "sending" },
        }),
        words: "x",
      },
      1,
    );
    expect(op?.set).toEqual({ words: "x" });
  });
});
