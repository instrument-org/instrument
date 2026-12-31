import { describe, expect, it } from "vitest";

import { checklistTicksModelNote } from "../model-text/notes/checklist-ticks-model-text";
import { type FoldedTick } from "../schemas/checklist-tick";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { checklistTicksSinceTold } from "./checklist-ticks";

const part = StoreId.PartSchema.parse("prt_01M0000000000000000000000P");
const at = new Date(0);

function tick(item: string, checked: boolean, written = false): FoldedTick {
  return { at, checked, item, part, written };
}

function toldMessage(
  items: { checked: boolean; item: string; note?: string }[],
): SessionMessage.WithParts {
  return {
    id: StoreId.MessageSchema.parse("msg_01M0000000000000000000000M"),
    metadata: {
      createdAt: at,
      sessionId: StoreId.SessionSchema.parse("ses_01M0000000000000000000000S"),
    },
    parts: [
      {
        data: { items: items.map((item) => ({ ...item, part })) },
        metadata: {
          createdAt: at,
          id: StoreId.PartSchema.parse("prt_01M0000000000000000000000T"),
          messageId: StoreId.MessageSchema.parse(
            "msg_01M0000000000000000000000M",
          ),
          sessionId: StoreId.SessionSchema.parse(
            "ses_01M0000000000000000000000S",
          ),
        },
        type: "data-checklistTicks",
      },
    ],
    role: "user",
  } satisfies SessionMessage.WithParts;
}

describe("checklistTicksSinceTold", () => {
  it("names an item ticked away from how its reply wrote it, and not one put back", () => {
    expect(
      checklistTicksSinceTold({
        messages: [],
        ticks: [
          tick("Book the venue", true),
          tick("Order the cake", true, true),
        ],
      }),
    ).toEqual({ items: [{ checked: true, item: "Book the venue", part }] });
  });

  it("names an item only when it moved since the session was last told", () => {
    const told = [toldMessage([{ checked: true, item: "Book the venue" }])];
    expect(
      checklistTicksSinceTold({
        messages: told,
        ticks: [tick("Book the venue", true)],
      }),
    ).toBeUndefined();
    expect(
      checklistTicksSinceTold({
        messages: told,
        ticks: [tick("Book the venue", false)],
      }),
    ).toEqual({ items: [{ checked: false, item: "Book the venue", part }] });
  });

  it("names an item for a note alone, once", () => {
    const noted = { ...tick("Tax scans", false), note: "Keep 2025" };
    const item = { checked: false, item: "Tax scans", note: "Keep 2025", part };
    expect(checklistTicksSinceTold({ messages: [], ticks: [noted] })).toEqual({
      items: [item],
    });
    expect(
      checklistTicksSinceTold({
        messages: [toldMessage([item])],
        ticks: [noted],
      }),
    ).toBeUndefined();
  });

  it("counts every line of an answered list as told", () => {
    const message = toldMessage([]);
    const [note] = message.parts;
    if (!note) {
      throw new Error("no note");
    }
    const answered = {
      ...message,
      parts: [
        {
          ...note,
          data: {
            lines: [{ checked: false, item: "Tax scans", note: "Keep 2025" }],
            list: { partId: part, title: "Folders" },
          },
          type: "data-listAnswer",
        } satisfies SessionMessage.WithParts["parts"][number],
      ],
    } as SessionMessage.WithParts;
    expect(
      checklistTicksSinceTold({
        messages: [answered],
        ticks: [{ ...tick("Tax scans", false, true), note: "Keep 2025" }],
      }),
    ).toBeUndefined();
  });
});

describe("checklistTicksModelNote", () => {
  it("quotes what the user wrote on an item, with where its box stands", () => {
    expect(
      checklistTicksModelNote({
        items: [
          { checked: false, item: "Order the cake", part },
          { checked: true, item: "Send invites", note: "not to Sam", part },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      In the checklists of your replies, the user unticked "Order the cake"; wrote "not to Sam" on "Send invites", which is ticked.
      </instrument-system-note>"
    `);
  });

  it("says what the user ticked and unticked", () => {
    expect(
      checklistTicksModelNote({
        items: [
          { checked: true, item: "Book the venue", part },
          { checked: true, item: "Send invites", part },
          { checked: false, item: "Order the cake", part },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      In the checklists of your replies, the user ticked "Book the venue", "Send invites"; unticked "Order the cake".
      </instrument-system-note>"
    `);
  });
});
