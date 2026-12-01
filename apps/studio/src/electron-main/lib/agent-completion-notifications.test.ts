import { describe, expect, it } from "vitest";

import { type Ask } from "@instrument-org/workspace/electron";

import {
  askButtons,
  finalReplyText,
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

function questionAsk(
  choices: string[],
  change: Partial<Extract<Ask, { kind: "question" }>> = {},
) {
  return {
    ...base,
    answerable: true,
    card: [
      {
        choices: choices.map((label) => ({ label })),
        header: "Format",
        question: "Which format?",
      },
    ],
    here: true,
    kind: "question",
    messageId: "message-1",
    partId: "part-1",
    ...change,
  } as unknown as Ask; // the device, message and part ids are branded
}

describe("askButtons", () => {
  it("offers Allow and Don’t allow on a folder card", () => {
    expect(askButtons([folderAsk()])).toMatchInlineSnapshot(`
      {
        "answers": [
          {
            "askId": "ask-1",
            "decision": "allowed",
            "kind": "permission",
          },
          {
            "askId": "ask-1",
            "decision": "declined",
            "kind": "permission",
          },
        ],
        "labels": [
          "Allow",
          "Don’t allow",
        ],
        "line": "Can Instrument use “Documents”?",
      }
    `);
  });

  it("asks about a file by its name", () => {
    expect(
      askButtons([
        folderAsk({ file: true, target: "/Users/mac-user/notes.txt" }),
      ])?.line,
    ).toMatchInlineSnapshot(`"Can Instrument change “notes.txt”?"`);
  });

  it("offers a question's choices", () => {
    expect(askButtons([questionAsk(["PDF", "Word"])])).toMatchInlineSnapshot(`
      {
        "answers": [
          {
            "answer": {
              "replies": [
                {
                  "picked": [
                    "PDF",
                  ],
                },
              ],
            },
            "askId": "ask-1",
            "kind": "question",
          },
          {
            "answer": {
              "replies": [
                {
                  "picked": [
                    "Word",
                  ],
                },
              ],
            },
            "askId": "ask-1",
            "kind": "question",
          },
        ],
        "labels": [
          "PDF",
          "Word",
        ],
        "line": "Which format?",
      }
    `);
  });

  it.each([
    ["no cards", []],
    ["a card waiting on the system", [folderAsk({ status: "macos-asking" })]],
    [
      "a card answered already",
      [
        folderAsk({
          answered: { by: "iPhone", decision: "allowed", taken: false },
        }),
      ],
    ],
    ["an administrator card", [folderAsk({ kind: "admin" })]],
    ["a page card", [folderAsk({ kind: "page" })]],
    ["four choices", [questionAsk(["A", "B", "C", "D"])]],
    [
      "several picks",
      [
        questionAsk([], {
          card: [
            {
              choices: [{ label: "A" }, { label: "B" }],
              header: "Days",
              multiSelect: true,
              question: "Which days?",
            },
          ],
        }),
      ],
    ],
    ["a question held in its turn", [questionAsk(["A", "B"], { held: true })]],
    [
      "a sign-in first",
      [
        {
          ...base,
          answerable: true,
          apps: [],
          kind: "sign-in",
          messageId: "message-1",
          partId: "part-1",
        } as unknown as Ask, // its rows are beside the point
        folderAsk(),
      ],
    ],
  ])("offers nothing for %s", (_name, asks: Ask[]) => {
    expect(askButtons(asks)).toBeUndefined();
  });

  it("answers the choice at the button's index", () => {
    const buttons = askButtons([questionAsk(["PDF", "Word", "Pages"])]);
    expect(buttons?.answers[2]).toEqual({
      answer: { replies: [{ picked: ["Pages"] }] },
      askId: "ask-1",
      kind: "question",
    });
    expect(askButtons([folderAsk()])?.answers[1]).toEqual({
      askId: "ask-1",
      decision: "declined",
      kind: "permission",
    });
  });

  it("skips a card another computer must answer", () => {
    expect(
      askButtons([
        folderAsk({ answerable: false, here: false }),
        folderAsk({ id: "ask-2" }),
      ])?.answers[0],
    ).toMatchObject({ askId: "ask-2" });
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
