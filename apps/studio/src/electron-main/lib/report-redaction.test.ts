import { describe, expect, it } from "vitest";

import { createReportRedactor } from "./report-redaction";

const CHAT = "2026-10-20-dinner-party-menu-6d4a";
const KEY = `lin_api_${"aB3dE5gH7j".repeat(4)}`;
const ALLERGY = "Dana is allergic to tree nuts; no almond flour.";

function part(type: string, data: unknown) {
  return { part: { data, type }, seq: 1, t: "part" };
}

function text(value: string) {
  return { part: { text: value, type: "text" }, seq: 2, t: "part" };
}

const LOG = [
  { chat: CHAT, seq: 0, t: "session" },
  text(
    "The user's name is Sam Rivera, signed in as sam.rivera@example.com.\nOn this computer `$INSTRUMENT_OUTPUT` is `/Users/samrivera/Instrument/Chats/Dinner`.",
  ),
  part("data-memory", {
    forgotten: ["old-address"],
    memories: [
      { at: 1, from: "Grocery run", name: "wife-allergy", text: ALLERGY },
      { at: 2, name: "timezone", text: "Central time." },
    ],
    told: { timezone: "b2", "wife-allergy": "a1" },
  }),
  part("data-chatContext", {
    chats: [
      {
        id: "2026-10-19-lawyer-call-1a2b",
        latest: "Moved the hearing to the 14th",
        title: "Lawyer call about custody",
        topics: ["Family"],
      },
    ],
    sentAt: 3,
  }),
  part("data-viewContext", {
    attached: [{ id: CHAT, kind: "chat", title: "Dinner party menu" }],
    chat: {
      id: "2026-10-19-lawyer-call-1a2b",
      title: "Lawyer call about custody",
    },
    screen: "chat",
  }),
  {
    part: {
      input: {
        command: "instrument memory show wife-allergy; whoami; cat .env",
      },
      output: `${ALLERGY}\nsamrivera\nLINEAR_API_KEY=${KEY}\nSam said thanks.`,
      type: "tool-bash",
    },
    seq: 3,
    t: "part",
  },
]
  .map((record) => JSON.stringify(record))
  .join("\n");

describe("createReportRedactor", () => {
  it("takes the person, their memories, other chats and secrets out of a chat's log", () => {
    const redactor = createReportRedactor({
      chatId: CHAT,
      home: "/Users/samrivera",
      login: "samrivera",
    });
    const [file] = redactor.chatFiles([
      { content: `${LOG}\n`, name: "ses_01ABC.dev_X.jsonl" },
    ]);
    const records = (file?.content ?? "")
      .split("\n")
      .filter(Boolean)
      .map((line): unknown => JSON.parse(line));

    expect(file?.content.endsWith("\n")).toBe(true);
    expect(records).toMatchInlineSnapshot(`
      [
        {
          "chat": "2026-10-20-dinner-party-menu-6d4a",
          "seq": 0,
          "t": "session",
        },
        {
          "part": {
            "text": "The user's name is [name], signed in as [email].
      On this computer \`$INSTRUMENT_OUTPUT\` is \`~/Instrument/Chats/Dinner\`.",
            "type": "text",
          },
          "seq": 2,
          "t": "part",
        },
        {
          "part": {
            "data": {
              "forgotten": [
                "memory-3",
              ],
              "memories": [
                {
                  "at": 1,
                  "from": "[chat title, 11 chars]",
                  "name": "memory-1",
                  "text": "[memory, 47 chars]",
                },
                {
                  "at": 2,
                  "name": "memory-2",
                  "text": "[memory, 13 chars]",
                },
              ],
              "told": {
                "memory-1": "a1",
                "memory-2": "b2",
              },
            },
            "type": "data-memory",
          },
          "seq": 1,
          "t": "part",
        },
        {
          "part": {
            "data": {
              "chats": [
                {
                  "id": "2026-10-19-lawyer-call-1a2b",
                  "latest": "[message, 29 chars]",
                  "title": "[other chat, 25 chars]",
                  "topics": [
                    "[topic]",
                  ],
                },
              ],
              "sentAt": 3,
            },
            "type": "data-chatContext",
          },
          "seq": 1,
          "t": "part",
        },
        {
          "part": {
            "data": {
              "attached": [
                {
                  "id": "2026-10-20-dinner-party-menu-6d4a",
                  "kind": "chat",
                  "title": "Dinner party menu",
                },
              ],
              "chat": {
                "id": "2026-10-19-lawyer-call-1a2b",
                "title": "[other chat, 25 chars]",
              },
              "screen": "chat",
            },
            "type": "data-viewContext",
          },
          "seq": 1,
          "t": "part",
        },
        {
          "part": {
            "input": {
              "command": "instrument memory show memory-1; whoami; cat .env",
            },
            "output": "[memory-1 text]
      [login]
      LINEAR_API_KEY=[secret: Linear key]
      Sam said thanks.",
            "type": "tool-bash",
          },
          "seq": 3,
          "t": "part",
        },
      ]
    `);
  });

  it("leaves a short login and a one-word memory name in free text", () => {
    const redactor = createReportRedactor({
      login: "sam",
      memories: [
        { name: "timezone", text: "Central time, so meetings after 9." },
      ],
    });
    expect(
      redactor.text(
        "sam ran `date`; the timezone is Central time, so meetings after 9.",
      ),
    ).toMatchInlineSnapshot(
      `"sam ran \`date\`; the timezone is [memory-1 text]"`,
    );
  });

  it("takes other chats' ids out of the log and keeps this chat's", () => {
    const redactor = createReportRedactor({
      chatId: "fix-the-build",
      chatIds: ["fix-the-build", "plan-sams-birthday", "notes"],
    });
    expect(
      redactor.text(
        [
          "Chat records: converted plan-sams-birthday",
          "Chat records: converted fix-the-build",
          "Chat records: converted notes",
          "Chat records: converted plan-sams-birthday-2",
        ].join("\n"),
      ),
    ).toMatchInlineSnapshot(`
      "Chat records: converted [other chat]
      Chat records: converted fix-the-build
      Chat records: converted notes
      Chat records: converted plan-sams-birthday-2"
    `);
  });

  it("takes every other chat's id out by its shape where the chats' ids could not be read", () => {
    const redactor = createReportRedactor({
      chatId: "2026-11-02-fix-the-build",
      chatIdsUnread: true,
    });
    expect(
      redactor.deep({
        file: "chats/2026-10-21-plan-sams-birthday/state.json",
        from: "2026-11-02-fix-the-build",
      }),
    ).toMatchInlineSnapshot(`
      {
        "file": "chats/[other chat]/state.json",
        "from": "2026-11-02-fix-the-build",
      }
    `);
  });

  it("takes a deleted chat's id out of an error's events, keeping this chat's", () => {
    const redactor = createReportRedactor({
      chatId: "2026-11-02-fix-the-build",
    });
    expect(
      redactor.deepLog({
        message:
          "ENOENT: chats/2026-10-21-plan-sams-birthday/state.json, from 2026-11-02-fix-the-build",
        stack: ["at 2026-10-21-plan-sams-birthday"],
      }),
    ).toMatchInlineSnapshot(`
      {
        "message": "ENOENT: chats/[other chat]/state.json, from 2026-11-02-fix-the-build",
        "stack": [
          "at [other chat]",
        ],
      }
    `);
  });

  it("takes an email out whatever its case", () => {
    const redactor = createReportRedactor({
      people: [{ email: "Sam.Rivera@Example.com", name: "Sam Rivera" }],
    });
    expect(
      redactor.text("Signed in as sam.rivera@example.com (Sam Rivera)."),
    ).toMatchInlineSnapshot(`"Signed in as [email] ([name])."`);
  });

  it("reads a Windows home as ~ in each of its spellings", () => {
    const redactor = createReportRedactor({
      home: "C:\\Users\\sam-r",
      login: "sam-r",
    });
    expect(
      redactor.text(
        "at file:///C:/Users/sam-r/AppData/x.js; cwd /c/Users/sam-r/chat; C:\\Users\\sam-r\\notes.md",
      ),
    ).toMatchInlineSnapshot(
      `"at file:///~/AppData/x.js; cwd ~/chat; ~\\notes.md"`,
    );
  });

  // A view's address carries the folder it shows URL-encoded, where the
  // login comes right after the `F` of an encoded slash.
  it("takes the home folder and login out of a URL-encoded path", () => {
    const redactor = createReportRedactor({
      home: "/Users/samrivera",
      login: "samrivera",
    });
    expect(
      redactor.text(
        "/files?root=%2FUsers%2Fsamrivera%2FDesktop and /files?root=%2FVolumes%2Fsamrivera",
      ),
    ).toMatchInlineSnapshot(
      `"/files?root=~%2FDesktop and /files?root=%2FVolumes%2F[login]"`,
    );
  });

  it("takes an address out whole even when its first part is the login", () => {
    const redactor = createReportRedactor({
      login: "samrivera",
      people: [{ email: "samrivera@riverabikes.com" }],
    });
    expect(
      redactor.text("Signed in as samrivera@riverabikes.com, home samrivera."),
    ).toMatchInlineSnapshot(`"Signed in as [email], home [login]."`);
  });

  it("takes an address's first part out alone, unless it names a role or is short", () => {
    const redactor = createReportRedactor({
      people: [
        { email: "windowsuser@example.com" },
        { email: "support@example.com" },
        { email: "sam@example.com" },
      ],
    });
    expect(
      redactor.text(
        "notes=C:\\Users\\windowsuser\\Documents; ask support; sam said hi; windowsusers",
      ),
    ).toMatchInlineSnapshot(
      `"notes=C:\\Users\\[email name]\\Documents; ask support; sam said hi; windowsusers"`,
    );
  });

  it("takes out an address in a URL's query, its first part in any case, and an app's account name", () => {
    const redactor = createReportRedactor({
      accounts: ["Riverbend"],
      memories: [{ name: "bike-fit", text: "Samuel rides a 56 cm frame." }],
      people: [{ email: "samuel@riverabikes.com" }],
    });
    expect(
      redactor.text(
        "authuser=samuel%40riverabikes.com; Ask Samuel; Samuel rides a 56 cm frame.; craft signed in as Riverbend",
      ),
    ).toMatchInlineSnapshot(
      `"authuser=[email]; Ask [email name]; [memory-1 text]; craft signed in as [account]"`,
    );
  });

  it("takes out a computer's own name, but not a model name every computer has", () => {
    const redactor = createReportRedactor({
      computers: ["Sam’s MacBook Air", "DESKTOP-226IHOV", "MacBook Pro"],
    });
    expect(
      redactor.text(
        "The user's computer: Sam’s MacBook Air, macOS 27. Also DESKTOP-226IHOV and a MacBook Pro.",
      ),
    ).toMatchInlineSnapshot(
      `"The user's computer: [computer], macOS 27. Also [computer] and a MacBook Pro."`,
    );
  });

  it("takes a token out of a web address in a chat and keeps the rest of the address", () => {
    const [file] = createReportRedactor({ chatId: CHAT }).chatFiles([
      {
        content: JSON.stringify({
          output:
            "GET https://files.example.com/logs?page=2&token=tok_9f8e7d6c5b4a failed",
        }),
        name: "ses_1.mac.jsonl",
      },
    ]);
    expect(file?.content).toBe(
      '{"output":"GET https://files.example.com/logs?page=2&token=[secret: token] failed"}',
    );
  });

  it("takes other chats' ids and every address's query out of the app log", () => {
    const redactor = createReportRedactor({ chatId: CHAT });
    expect(
      redactor.log(
        [
          `did-fail-load targetId=2026-09-23-add-all-bills-from-this-statement-to/ses_01M37 url=https://mail.google.com/mail/u/0/data?token=abc123`,
          `opened ${CHAT} at [2026-10-27 13:24:43.886] for /Users/x/2026-11-12.png`,
        ].join("\n"),
      ),
    ).toMatchInlineSnapshot(`
      "did-fail-load targetId=[other chat]/ses_01M37 url=https://mail.google.com/mail/u/0/data?[query]
      opened 2026-10-20-dinner-party-menu-6d4a at [2026-10-27 13:24:43.886] for /Users/x/2026-11-12.png"
    `);
  });
});
