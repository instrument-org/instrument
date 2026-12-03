import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { type Ask } from "@instrument-org/workspace/electron";

import {
  cardNotice,
  cardToAnswer,
  finalReplyText,
  folderCardToAnswer,
  notificationText,
  shouldShowAgentCompletionNotification,
} from "./agent-completion-notifications";

const base = {
  askedAt: new Date(0),
  askers: [],
  computer: "Studio Mac",
  device: "device-1",
  here: true,
  id: "ask-1",
} as const;

type PermissionAsk = Extract<Ask, { target: string }>;

function folderAsk(change: Partial<PermissionAsk> = {}): PermissionAsk {
  return {
    ...base,
    answerable: true,
    kind: "folder",
    status: "open",
    target: "/Users/mac-user/Documents",
    ...change,
  } as PermissionAsk; // the device id is branded
}

describe("cardNotice", () => {
  it("offers Allow and Don’t allow on a folder card", () => {
    expect(cardNotice(folderAsk())).toMatchInlineSnapshot(`
      {
        "buttons": true,
        "line": "Can Instrument use “Documents”?",
      }
    `);
  });

  it.each([".ssh", ".config/gh", "Library/Application Support/Google/Chrome"])(
    "leaves the buttons off a card for %s, whose warning only the card shows",
    (place) => {
      expect(
        cardNotice(folderAsk({ target: path.join(os.homedir(), place) })),
      ).toMatchObject({ buttons: false });
    },
  );

  it("asks about a file by its name", () => {
    expect(
      cardNotice(folderAsk({ file: true, target: "/Users/mac-user/notes.txt" }))
        ?.line,
    ).toMatchInlineSnapshot(`"Can Instrument change “notes.txt”?"`);
  });

  it.each([
    ["an app", folderAsk({ kind: "app", target: "Slack" })],
    ["an administrator command", folderAsk({ kind: "admin" })],
    [
      "a page",
      folderAsk({
        kind: "page",
        page: { title: "", url: "https://www.example.com/a" },
      }),
    ],
  ])("tells of %s card without buttons", (_name, ask) => {
    expect(cardNotice(ask)).toMatchObject({ buttons: false });
  });

  it.each([
    ["waiting on the system", folderAsk({ status: "macos-asking" })],
    [
      "answered already",
      folderAsk({
        answered: { by: "iPhone", decision: "allowed", taken: false },
      }),
    ],
    ["another computer must answer", folderAsk({ answerable: false })],
  ])("tells of nothing for a card %s", (_name, ask) => {
    expect(cardNotice(ask)).toBeUndefined();
  });
});

describe("folderCardToAnswer", () => {
  it("offers the first card this computer can answer", () => {
    expect(
      folderCardToAnswer(
        [folderAsk({ answerable: false }), folderAsk({ id: "ask-2" })],
        new Set(),
      ),
    ).toMatchObject({ id: "ask-2" });
  });

  it("offers nothing when the first card is not a folder", () => {
    expect(
      folderCardToAnswer(
        [
          folderAsk({ kind: "app", target: "Slack" }),
          folderAsk({ id: "ask-2" }),
        ],
        new Set(),
      ),
    ).toBeUndefined();
  });

  it("never offers a card twice", () => {
    expect(
      folderCardToAnswer([folderAsk()], new Set(["ask-1"])),
    ).toBeUndefined();
  });
});

const cases: {
  expected: boolean;
  input: Parameters<typeof shouldShowAgentCompletionNotification>[0];
}[] = [
  {
    expected: true,
    input: {
      canRevealChat: true,
      isAppWindowFocused: false,
      isSupported: true,
      mode: "unfocused",
      systemStatus: "allowed",
    },
  },
  {
    expected: true,
    input: {
      canRevealChat: true,
      isAppWindowFocused: true,
      isSupported: true,
      mode: "always",
      systemStatus: "allowed",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: true,
      isAppWindowFocused: true,
      isSupported: true,
      mode: "unfocused",
      systemStatus: "allowed",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: true,
      isAppWindowFocused: false,
      isSupported: true,
      mode: "never",
      systemStatus: "allowed",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: false,
      isAppWindowFocused: false,
      isSupported: true,
      mode: "unfocused",
      systemStatus: "allowed",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: true,
      isAppWindowFocused: false,
      isSupported: false,
      mode: "unfocused",
      systemStatus: "allowed",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: true,
      isAppWindowFocused: false,
      isSupported: true,
      mode: "always",
      systemStatus: "not-asked",
    },
  },
  {
    expected: true,
    input: {
      canRevealChat: true,
      isAppWindowFocused: false,
      isSupported: true,
      mode: "unfocused",
      systemStatus: "unsupported",
    },
  },
];

describe("shouldShowAgentCompletionNotification", () => {
  it.each(cases)("returns $expected for $input", ({ expected, input }) => {
    expect(shouldShowAgentCompletionNotification(input)).toBe(expected);
  });
});

describe("notificationText", () => {
  it.each([
    [
      "a message fence by its body",
      "Here it is.\n\n```message\n---\nmessage: chat\nto: Team\nvia: Slack\n---\nI also **worked** on it.\n```",
      "Here it is. I also worked on it.",
    ],
    [
      "past a files fence",
      "Done.\n\n```files\n/Users/mac-user/report.html\n```",
      "Done.",
    ],
  ])("reads %s", (_label, reply, expected) => {
    expect(notificationText(reply)).toBe(expected);
  });
});

describe("finalReplyText", () => {
  it.each([
    [
      "the answer, past the preamble before the work",
      [
        "I'll compare the newest raw and clean transcripts.",
        "Yes, that was a transcription error.",
      ],
      "Yes, that was a transcription error.",
    ],
    [
      "the last words when the last step only shows files",
      ["Here's the report.", "```files\n/Users/mac-user/report.html\n```"],
      "Here's the report.",
    ],
    ["nothing when the turn only acted", [], undefined],
  ])("reads %s", (_label, texts, expected) => {
    expect(finalReplyText(texts)).toBe(expected);
  });
});

describe("cardToAnswer", () => {
  it("is the first card this computer can answer", () => {
    const elsewhere = folderAsk({ answerable: false, id: "ask-0" });
    expect(cardToAnswer([elsewhere, folderAsk()])?.id).toBe("ask-1");
  });

  it("is none when the chat waits on no card here", () => {
    expect(cardToAnswer([])).toBeUndefined();
    expect(cardToAnswer([folderAsk({ answerable: false })])).toBeUndefined();
  });
});
