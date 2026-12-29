import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { type Ask } from "@instrument-org/workspace/electron";

import {
  cardNotice,
  cardsAtRest,
  cardToAnswer,
  finalReplyText,
  needsYouNotice,
  notificationText,
  phoneNotice,
  settledNotice,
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

type QuestionAsk = Extract<Ask, { kind: "question" }>;

function questionAsk(change: Partial<QuestionAsk> = {}): QuestionAsk {
  return {
    ...base,
    answerable: true,
    kind: "question",
    messageId: "message-1",
    question: "Which flight should I book?",
    questions: ["Which flight should I book?"],
    ...change,
  } as QuestionAsk; // the device and message ids are branded
}

type SignInAsk = Extract<Ask, { kind: "sign-in" }>;

function signInAsk(change: Partial<SignInAsk> = {}): SignInAsk {
  return {
    ...base,
    answerable: true,
    apps: [{ name: "Slack", slug: "slack", standing: "waiting" }],
    kind: "sign-in",
    messageId: "message-1",
    partId: "part-1",
    ...change,
  } as SignInAsk; // the device, message and part ids are branded
}

type PickAsk = Extract<Ask, { kind: "pick" }>;

function pickAsk(change: Partial<PickAsk> = {}): PickAsk {
  return {
    ...base,
    kind: "pick",
    messageId: "message-1",
    of: "files",
    partId: "part-1",
    what: "your signed lease",
    ...change,
  } as PickAsk; // the device, message and part ids are branded
}

type PrintAsk = Extract<Ask, { kind: "print" }>;

function printAsk(change: Partial<PrintAsk> = {}): PrintAsk {
  return {
    ...base,
    file: "/Users/mac-user/Documents/lease.pdf",
    kind: "print",
    pageCount: 2,
    settings: { copies: 1, printer: "Office" },
    ...change,
  } as PrintAsk; // the device id is branded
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
    ["waiting on the system", folderAsk({ status: "macos-asking" })],
    [
      "answered already",
      folderAsk({
        answered: { by: "iPhone", decision: "allowed", taken: false },
      }),
    ],
    ["another computer must answer", folderAsk({ answerable: false })],
    ["to sign in on another computer", signInAsk({ here: false })],
    ["to choose files on another computer", pickAsk({ here: false })],
    [
      "asking a question its turn still holds",
      questionAsk({ answerable: false, held: true }),
    ],
  ])("tells of nothing for a card %s", (_name, ask) => {
    expect(cardNotice(ask)).toBeUndefined();
  });

  it("counts the apps on a sign-in card past two", () => {
    const app = { name: "Slack", slug: "slack", standing: "waiting" } as const;
    expect(
      cardNotice(
        signInAsk({
          apps: [
            app,
            { ...app, name: "Notion", slug: "notion" },
            { ...app, name: "Linear", slug: "linear" },
          ],
        }),
      )?.line,
    ).toBe("Connect 3 apps");
  });

  it("asks for another account of a service that has one", () => {
    expect(
      cardNotice(
        signInAsk({
          apps: [
            {
              another: true,
              name: "Slack",
              slug: "slack-2",
              standing: "waiting",
            },
          ],
        }),
      )?.line,
    ).toBe("Connect another Slack account");
  });

  it("names an app once for a row of its own and one for its API", () => {
    const app = { name: "Slack", slug: "slack", standing: "waiting" } as const;
    expect(
      cardNotice(signInAsk({ apps: [app, { ...app, slug: "slack.api" }] }))
        ?.line,
    ).toBe("Connect Slack");
  });

  it("names the address a saved key is asked to go to, and no app that is connected already", () => {
    const row: SignInAsk["apps"][number] = {
      hosts: ["https://uploads.shelfmark.example"],
      name: "Shelfmark",
      slug: "shelfmark",
      standing: "waiting",
    };
    const lineFor = (...apps: SignInAsk["apps"]) =>
      cardNotice(signInAsk({ apps }))?.line;

    expect(lineFor(row)).toBe(
      "Send your Shelfmark key to uploads.shelfmark.example?",
    );
    expect(lineFor(row, { ...row, name: "Slack", slug: "slack" })).toBe(
      "Send your keys to new addresses?",
    );
    expect(
      lineFor(row, { name: "Slack", slug: "slack", standing: "waiting" }),
    ).toBe("Connect Slack");
  });

  it("cuts a long question to one line", () => {
    const line = cardNotice(
      questionAsk({ question: `Which one?\n${"word ".repeat(60)}` }),
    )?.line;
    expect(line).toMatch(/^Which one\? word .*word…$/);
  });
});

describe("settledNotice", () => {
  const settled = (
    asks: Ask[],
    {
      body,
      offered = [],
      platform = "darwin",
      question,
    }: {
      body?: string;
      offered?: string[];
      platform?: NodeJS.Platform;
      question?: string;
    } = {},
  ) =>
    settledNotice({
      asks,
      body,
      offered: new Set(offered),
      platform,
      question,
    });

  it.each([
    ["darwin", { body: "The cart is ready.", subtitle: "Swap the pretzels?" }],
    ["win32", { body: "Swap the pretzels?\nThe cart is ready." }],
  ] as const)(
    "puts a question asked in the reply’s words over it on %s",
    (platform, shown) => {
      expect(
        settled([], {
          body: "The cart is ready.",
          platform,
          question: "Swap the pretzels?",
        }),
      ).toEqual({ ...shown, asksInWords: true });
    },
  );

  it.each([
    ["a folder", folderAsk(), true, "Can Instrument use “Documents”?"],
    [
      "an app",
      folderAsk({ kind: "app", target: "Slack" }),
      false,
      "Can Instrument use Slack?",
    ],
    [
      "an administrator command",
      folderAsk({ kind: "admin" }),
      false,
      "Run as administrator?",
    ],
    [
      "a page",
      folderAsk({
        kind: "page",
        page: { title: "", url: "https://www.example.com/a" },
      }),
      false,
      "Waiting for you on example.com",
    ],
    ["a question", questionAsk(), false, "Which flight should I book?"],
    ["a sign-in", signInAsk(), false, "Connect Slack"],
    ["a pick", pickAsk(), false, "Choose your signed lease"],
    ["a print", printAsk(), false, "Print “lease.pdf”?"],
  ])(
    "tells of %s card a turn that said nothing left, by its line",
    (_name, ask, buttons, line) => {
      expect(settled([ask])).toEqual({
        body: line,
        card: { buttons, id: "ask-1" },
      });
    },
  );

  it.each([
    [
      "over the reply on macOS",
      "darwin",
      { body: "Two flights fit.", subtitle: "Which flight should I book?" },
    ],
    [
      "in place of the reply elsewhere",
      "win32",
      { body: "Which flight should I book?" },
    ],
  ] as const)("puts a card’s line %s", (_name, platform, shown) => {
    expect(
      settled([questionAsk()], { body: "Two flights fit.", platform }),
    ).toEqual({ ...shown, card: { buttons: false, id: "ask-1" } });
  });

  it("says nothing for a turn that said nothing and left no card", () => {
    expect(settled([])).toBeUndefined();
  });

  it.each([
    ["a folder card", folderAsk({ answerable: false })],
    ["a print card", printAsk({ here: false })],
  ])("says nothing of %s that is another computer’s", (_name, ask) => {
    expect(settled([ask])).toBeUndefined();
  });

  it("tells of the first card this computer can answer", () => {
    expect(
      settled([folderAsk({ answerable: false }), questionAsk({ id: "ask-2" })]),
    ).toMatchObject({ card: { id: "ask-2" } });
  });

  it("tells of the reply alone once a notification told of the card", () => {
    expect(settled([folderAsk()], { offered: ["ask-1"] })).toBeUndefined();
    expect(
      settled([folderAsk()], { body: "Done.", offered: ["ask-1"] }),
    ).toEqual({ body: "Done." });
  });
});

describe("needsYouNotice", () => {
  const reply = { body: "The report is ready." };
  const waiting = { ...reply, card: { buttons: false, id: "ask-1" } };

  it("tells of a card, and nothing of a chat that finished", () => {
    expect(needsYouNotice({ notice: waiting, status: "waiting" })).toBe(
      waiting,
    );
    expect(needsYouNotice({ notice: reply, status: "idle" })).toBeUndefined();
  });

  it("tells of a question the reply asks in its words", () => {
    const asks = { ...reply, asksInWords: true as const };
    expect(needsYouNotice({ notice: asks, status: "idle" })).toBe(asks);
  });

  it("says nothing more of a card a notification told of already", () => {
    expect(
      needsYouNotice({ notice: reply, status: "waiting" }),
    ).toBeUndefined();
  });

  it.each(["failed", "limited"] as const)(
    "tells of a %s chat, even one that said nothing",
    (status) => {
      expect(needsYouNotice({ notice: undefined, status })).toEqual({
        body: "Stopped before it finished",
      });
    },
  );
});

describe("cardsAtRest", () => {
  it("reads a question this computer’s turn still holds as let go", () => {
    const held = questionAsk({ answerable: false, held: true });
    expect(cardToAnswer(cardsAtRest([held]))?.id).toBe("ask-1");
  });

  it("leaves another computer’s held question held", () => {
    const held = questionAsk({ answerable: false, held: true, here: false });
    expect(cardToAnswer(cardsAtRest([held]))).toBeUndefined();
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
    },
  },
  {
    expected: true,
    input: {
      canRevealChat: true,
      isAppWindowFocused: true,
      isSupported: true,
      mode: "always",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: true,
      isAppWindowFocused: true,
      isSupported: true,
      mode: "unfocused",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: true,
      isAppWindowFocused: false,
      isSupported: true,
      mode: "never",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: false,
      isAppWindowFocused: false,
      isSupported: true,
      mode: "unfocused",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: true,
      isAppWindowFocused: false,
      isSupported: false,
      mode: "unfocused",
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

describe("phoneNotice", () => {
  it("tells of the card the chat waits on, and of its reply once it was told", () => {
    const asks = [folderAsk()];
    expect(phoneNotice({ asks, body: "Done.", told: new Set() })).toEqual({
      askId: "ask-1",
      body: "Can Instrument use “Documents”?",
      kind: "needs-you",
    });
    expect(
      phoneNotice({ asks, body: "Done.", told: new Set(["ask-1"]) }),
    ).toEqual({ body: "Done.", kind: "done" });
  });

  it("tells nothing of a turn that said nothing and left no card", () => {
    expect(
      phoneNotice({ asks: [], body: undefined, told: new Set() }),
    ).toBeUndefined();
  });
});
