import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type FixtureMessage,
  writeMessagesDatabase,
} from "../../test/helpers/messages-database";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type RunResult } from "./backend";
import * as callList from "./call-list";
import * as safari from "./safari-library";
import * as mailAttachments from "./mail-attachments";
import * as messagesHistory from "./messages-history";
import * as voiceMemos from "./voice-memos-library";
import { appleDate, linksIn, sentMessageStatus } from "./messages-history";
import { handleKey, sameHandle } from "./messages-people";
import { MACOS_REFUSAL_META, macosRefusalIn } from "./refusal";
import { MESSAGES_APP } from "./script-apps";
import { createMacAppServer } from "./server";

const SCOTT = "+16155550100";
const ROBIN = "robin@example.com";
const SAM = "+16155550199";

const HANDLES = [SCOTT, ROBIN, SAM];
const CHATS = [
  { handles: [1] },
  { handles: [2] },
  { handles: [1, 2, 3], name: "Concert crew" },
];
const MESSAGES: FixtureMessage[] = [
  {
    at: "2026-09-01T12:00:00Z",
    body: "old one https://music.youtube.com/watch?v=old",
    chat: 1,
    from: 1,
    read: "2026-09-01T13:00:00Z",
  },
  {
    at: "2026-11-01T12:00:00Z",
    body: "this one slaps https://music.youtube.com/watch?v=abc123.",
    chat: 1,
    from: 1,
    read: "2026-11-01T12:01:00Z",
  },
  {
    at: "2026-11-01T12:05:00Z",
    chat: 1,
    edited: true,
    read: "2026-11-01T12:10:00Z",
    replyTo: 2,
    text: "love it",
  },
  {
    at: "2026-11-01T12:06:00Z",
    chat: 1,
    from: 1,
    reaction: { to: 3, type: 2000 },
  },
  {
    at: "2026-11-01T12:07:00Z",
    chat: 1,
    from: 1,
    reaction: { to: 3, type: 2001 },
  },
  {
    at: "2026-11-01T12:08:00Z",
    chat: 1,
    from: 1,
    reaction: { to: 3, type: 3001 },
  },
  {
    at: "2026-11-02T09:00:00Z",
    attachments: [
      {
        file: "~/Library/Messages/Attachments/ab/01/IMG_1.heic",
        mime: "image/heic",
        name: "IMG_1.heic",
      },
    ],
    body: "\uFFFC",
    chat: 1,
    from: 1,
  },
  { at: "2026-11-03T09:00:00Z", chat: 2, from: 2, text: "lunch?" },
  {
    at: "2026-11-04T20:00:00Z",
    body: "tickets are up https://example.com/tix",
    chat: 3,
    from: 3,
    read: "2026-11-04T20:00:30Z",
  },
  { at: "2026-11-04T20:01:00Z", chat: 3, unsent: true },
  {
    at: "2026-11-04T20:02:00Z",
    chat: 3,
    from: 2,
    reaction: { emoji: "🎟️", to: 9, type: 2006 },
  },
  {
    at: "2026-11-05T09:00:00Z",
    chat: 1,
    deleted: true,
    from: 1,
    text: "wrong chat, sorry",
  },
];

const CONTACTS = [
  {
    birthday: null,
    emails: [],
    jobTitle: null,
    name: "Scott Hill",
    nickname: null,
    organization: null,
    phones: [{ label: "mobile", value: "(615) 555-0100" }],
  },
  {
    birthday: null,
    emails: [{ label: "home", value: "Robin@Example.com" }],
    jobTitle: null,
    name: "Robin Park",
    nickname: "Rob",
    organization: null,
    phones: [],
  },
  {
    birthday: null,
    emails: [],
    jobTitle: null,
    name: "Camille Roux",
    nickname: null,
    organization: null,
    phones: [{ label: "mobile", value: "06 12 34 56 78" }],
  },
];

const ok = (stdout: string): RunResult => ({ exitCode: 0, stderr: "", stdout });

const dir = withTempDir("messages-history");
let database = "";

beforeEach(() => {
  database = path.join(dir.path, "chat.db");
  writeMessagesDatabase(database, {
    chats: CHATS,
    handles: HANDLES,
    messages: MESSAGES,
  });
});

const clients: Client[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

async function call(
  tool: string,
  args: Record<string, unknown>,
  {
    contacts = "allowed",
    file = database,
  }: { contacts?: string; file?: string } = {},
) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMacAppServer(MESSAGES_APP, {
    helper: (helperArgs) =>
      Promise.resolve(
        helperArgs[0] === "access"
          ? ok(JSON.stringify({ kind: "contacts", status: contacts }))
          : ok(JSON.stringify(CONTACTS)),
      ),
    callHistoryDatabase: "/nonexistent/CallHistory.storedata",
    callList,
    safari,
    safariFolder: "/nonexistent/Safari",
    mailAttachments,
    mailSource: () => import("./mail-source"),
    messagesDatabase: file,
    messagesHistory,
    voiceMemos,
    voiceMemosRecordings: "/nonexistent/Recordings",
    script: () => Promise.reject(new Error("no scripts here")),
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  clients.push(client);
  return client.callTool({ arguments: args, name: tool });
}

interface Message {
  attachments: { id: number; mime: string; name: string }[];
  edited: boolean;
  from: string;
  fromName: null | string;
  id: number;
  links: string[];
  reactions: { from: string; fromName: null | string; reaction: string }[];
  read: null | string;
  replyTo: null | number;
  text: string;
  unsent: boolean;
}

async function messagesOf(tool: string, args: Record<string, unknown>) {
  const result = await call(tool, args);
  expect(result.isError).toBeFalsy();
  return (result.structuredContent as { messages: Message[] }).messages;
}

describe("search_messages", () => {
  it("reads a person's messages and the replies to them by name, newest first", async () => {
    const messages = await messagesOf("search_messages", {
      since: "2026-10-01",
      with: "scott",
    });
    expect(messages.map(({ id }) => id)).toEqual([7, 3, 2]);
    expect(messages[2]).toMatchObject({
      from: SCOTT,
      fromName: "Scott Hill",
      links: ["https://music.youtube.com/watch?v=abc123"],
      text: "this one slaps https://music.youtube.com/watch?v=abc123.",
    });
  });

  it("gives a message's reactions as they stand, its inline reply, edit and read", async () => {
    const [reply] = await messagesOf("search_messages", { text: "love it" });
    expect(reply).toMatchObject({
      edited: true,
      from: "me",
      reactions: [{ from: SCOTT, fromName: "Scott Hill", reaction: "loved" }],
      replyTo: 2,
      unsent: false,
    });
    expect(Date.parse(reply?.read ?? "")).toBe(
      Date.parse("2026-11-01T12:10:00Z"),
    );
  });

  it("gives an attachment by the id that copies it, with its name and type", async () => {
    const [message] = await messagesOf("search_messages", {
      has: "attachment",
    });
    expect(message?.attachments).toEqual([
      { id: 1, mime: "image/heic", name: "IMG_1.heic" },
    ]);
    expect(message?.text).toBe("");
  });

  it.each([
    [{ has: "link" }, [9, 2, 1]],
    [{ text: "SLAPS" }, [2]],
    [{ from_me: true }, [10, 3]],
    [{ chat: 2 }, [8]],
    [{ with: "(615) 555-0199" }, [9]],
    [{ with: "nobody@example.com" }, []],
    [{ text: "wrong chat" }, []],
    [{ since: "2026-08-01", until: "2026-10-01" }, [1]],
  ])("filters by %o", async (args, ids) => {
    const messages = await messagesOf("search_messages", args);
    expect(messages.map(({ id }) => id)).toEqual(ids);
  });

  it("refuses a date it can't read", async () => {
    const result = await call("search_messages", { since: "last fall" });
    expect(result.isError).toBe(true);
  });

  it.each([
    [{ since: "2026-10-06", until: "2026-10-06" }, "until is not after since"],
    [{ since: "2026-10-06", until: "2026-10-01" }, "until is not after since"],
    [{ chat: 99 }, "no conversation has the id 99"],
  ])("refuses %j, which no message could match", async (args, said) => {
    const result = await call("search_messages", args);
    expect(result).toMatchObject({
      content: [{ text: expect.stringContaining(said) }],
      isError: true,
    });
  });

  it("refuses a name no contact has", async () => {
    const result = await call("search_messages", { with: "Taylor" });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      expect.objectContaining({ text: expect.stringContaining("no contact") }),
    ]);
  });
});

describe("read_conversation", () => {
  it.each([
    [{ after: 1, around: 3, before: 1 }, [2, 3, 7]],
    [{ with: "Rob" }, [8]],
    [{ before: 5, chat: 3 }, [9, 10]],
    [{ after: 1, at: "2026-11-01T12:04:00Z", before: 1, with: SCOTT }, [2, 3]],
  ])("reads %o oldest first", async (args, ids) => {
    const messages = await messagesOf("read_conversation", args);
    expect(messages.map(({ id }) => id)).toEqual(ids);
  });

  it.each([
    [{ before: 1, chat: 3 }, [10], true],
    [{ before: 2, chat: 3 }, [9, 10], false],
  ])(
    "says when the conversation goes back further: %o",
    async (args, ids, isCut) => {
      const result = await call("read_conversation", args);
      const { messages, more } = result.structuredContent as {
        messages: Message[];
        more?: string;
      };
      expect(messages.map(({ id }) => id)).toEqual(ids);
      expect(more?.includes("older ones") ?? false).toBe(isCut);
    },
  );

  it("gives an emoji reaction and an unsent message", async () => {
    const [tickets, unsent] = await messagesOf("read_conversation", {
      chat: 3,
    });
    expect(tickets?.reactions).toEqual([
      { from: ROBIN, fromName: "Robin Park", reaction: "🎟️" },
    ]);
    expect(unsent).toMatchObject({ from: "me", text: "", unsent: true });
  });

  it("asks which conversation", async () => {
    const result = await call("read_conversation", {});
    expect(result.isError).toBe(true);
  });
});

describe("list_conversations", () => {
  it("lists conversations most recently active first, with names, last messages and unread", async () => {
    const result = await call("list_conversations", {});
    expect(result.structuredContent).toMatchObject({
      conversations: [
        {
          awaitingReply: false,
          id: 3,
          lastMessage: { from: "me", text: "" },
          link: null,
          messages: 2,
          name: "Concert crew",
          participants: [
            { handle: SCOTT, name: "Scott Hill" },
            { handle: ROBIN, name: "Robin Park" },
            { handle: SAM, name: null },
          ],
          unread: 0,
        },
        {
          awaitingReply: true,
          id: 2,
          lastMessage: { from: ROBIN, fromName: "Robin Park", text: "lunch?" },
          link: `imessage://${ROBIN}`,
          unread: 1,
        },
        {
          awaitingReply: true,
          id: 1,
          link: `imessage://${SCOTT}`,
          messages: 4,
          unread: 1,
        },
      ],
    });
  });

  it.each([
    [{ with: "Scott Hill" }, [3, 1]],
    [{ name: "concert" }, [3]],
    [{ awaiting_reply: true }, [2, 1]],
    [{ since: "2026-11-03" }, [3, 2]],
  ])("filters by %o", async (args, ids) => {
    const result = await call("list_conversations", args);
    const { conversations } = result.structuredContent as {
      conversations: { id: number }[];
    };
    expect(conversations.map(({ id }) => id)).toEqual(ids);
  });
});

describe("without Contacts", () => {
  it("names nobody and says why", async () => {
    const result = await call("list_conversations", {}, { contacts: "denied" });
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result.structuredContent)).not.toContain(
      "Scott Hill",
    );
    expect(result.content).toEqual([
      expect.objectContaining({
        text: expect.stringContaining("Contacts is denied for Instrument"),
      }),
    ]);
  });

  it("refuses a name and asks for a number or email", async () => {
    const result = await call(
      "search_messages",
      { with: "Scott" },
      { contacts: "not-asked" },
    );
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      expect.objectContaining({
        text: expect.stringContaining("Pass their phone number or email"),
      }),
    ]);
  });
});

describe("an older macOS's database", () => {
  it("reads it without the columns later releases added", async () => {
    const older = path.join(dir.path, "older.db");
    writeMessagesDatabase(older, {
      chats: CHATS,
      handles: HANDLES,
      messages: MESSAGES,
      older: true,
    });
    const result = await call(
      "search_messages",
      { text: "love it" },
      { file: older },
    );
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      messages: [{ edited: false, id: 3, replyTo: null, unsent: false }],
    });
  });
});

describe("reaching the history", () => {
  it("says there is none where Messages never ran", async () => {
    const result = await call(
      "list_conversations",
      {},
      { file: path.join(dir.path, "missing.db") },
    );
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      expect.objectContaining({
        text: expect.stringContaining("never been signed in"),
      }),
    ]);
  });

  it("names the folder to choose when macOS keeps the history closed", async () => {
    // A folder at the database's path fails to open past the look for it, as
    // a file macOS refuses does.
    const result = await call("list_conversations", {}, { file: dir.path });
    expect(result.isError).toBe(true);
    expect(result._meta?.[MACOS_REFUSAL_META]).toEqual({
      bundleId: "com.apple.MobileSMS",
      folder: path.dirname(dir.path),
      reason: "denied",
    });
  });
});

describe("the pieces", () => {
  it.each([
    [SCOTT, "16155550100"],
    ["+1 (615) 555-0100", "16155550100"],
    ["06 12 34 56 78", "612345678"],
    ["+16155550100(smsft)", "16155550100"],
    ["Robin@Example.com ", "robin@example.com"],
    ["urn:biz:2c9f1a07-11aa-4e2b", "urn:biz:2c9f1a07-11aa-4e2b"],
  ])("handleKey(%s) is %s", (handle, key) => {
    expect(handleKey(handle)).toBe(key);
  });

  it.each([
    ["+33 6 12 34 56 78", "06 12 34 56 78", true],
    ["+1 615 555 0100", "(615) 555-0100", true],
    ["+16155550100(smsft)", "+16155550100", true],
    ["Robin@Example.com", "robin@example.com", true],
    ["12345", "12345", true],
    ["12345", "+44 12345", false],
    ["+16155550100", "+16155550199", false],
    ["robin@example.com", "rob@example.com", false],
  ])("sameHandle(%s, %s) is %s", (a, b, same) => {
    expect(sameHandle(handleKey(a), handleKey(b))).toBe(same);
  });

  it("finds each link once, without trailing punctuation", () => {
    expect(
      linksIn(
        "try https://a.example/x?y=1, then (https://b.example/z). https://a.example/x?y=1",
      ),
    ).toEqual(["https://a.example/x?y=1", "https://b.example/z"]);
  });

  it("reads milliseconds since 2001 as a local time with its offset", () => {
    expect(appleDate(0)).toBeNull();
    const read = appleDate(815_000_000_000) ?? "";
    expect(read).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    expect(Date.parse(read)).toBe(Date.parse("2026-10-29T20:53:20Z"));
  });
});

describe("edge cases on a real history's shapes", () => {
  let edges = "";

  beforeEach(() => {
    edges = path.join(dir.path, "edges.db");
    writeMessagesDatabase(edges, {
      chats: [
        { handles: [1] },
        { handles: [2] },
        { handles: [3] },
        { handles: [1, 2], name: "50% club" },
        { handles: [1, 3], name: "500 club" },
      ],
      handles: ["+33612345678", "12345", "+15551230000(smsft)"],
      messages: [
        { at: "2026-11-01T12:00:00Z", chat: 1, from: 1, text: "bonjour" },
        { at: "2026-11-01T13:00:00Z", chat: 2, from: 2, text: "code 1234" },
        { at: "2026-11-01T14:00:00Z", chat: 3, from: 3, text: "tagged" },
        { at: "2019-01-01T12:00:00Z", chat: 1, from: 1, text: "old" },
        {
          at: "2026-11-02T12:00:00Z",
          attachments: [
            {
              file: "~/Library/Messages/Attachments/ab/01/AB12.pluginPayloadAttachment",
              mime: "",
              name: "AB12.pluginPayloadAttachment",
            },
          ],
          chat: 1,
          from: 1,
          text: "https://example.com/a",
        },
        { at: "2026-11-03T12:00:00Z", chat: 4, from: 2, text: "deal" },
        { at: "2026-11-04T12:00:00Z", chat: 5, from: 3, text: "other deal" },
        { at: "2026-11-05T12:00:00Z", chat: 5, unsent: "summary" },
        {
          at: "2026-10-01T12:00:00Z",
          chat: 4,
          text: "I can’t make it to the café",
        },
      ],
    });
    // Older macOS stored dates in seconds.
    const older = new DatabaseSync(edges);
    older.exec(
      "UPDATE message SET date = date / 1000000000 WHERE ROWID = 4; UPDATE chat_message_join SET message_date = message_date / 1000000000 WHERE message_id = 4",
    );
    older.close();
  });

  async function idsOf(tool: string, args: Record<string, unknown>) {
    const result = await call(tool, args, { file: edges });
    expect(result.isError).toBeFalsy();
    return (result.structuredContent as { messages: Message[] }).messages.map(
      ({ id }) => id,
    );
  }

  it.each([
    [{ with: "Camille Roux" }, [5, 1, 4]],
    [{ with: "06 12 34 56 78" }, [5, 1, 4]],
    [{ with: "12345" }, [6, 2]],
    [{ with: "+1 555 123 0000" }, [7, 3]],
    [{ chat: 1, since: "2026-01-01" }, [5, 1]],
    [{ chat: 1, until: "2020-01-01" }, [4]],
    [{ has: "attachment" }, []],
    [{ text: "can't make it" }, [9]],
    [{ text: "CAFE" }, [9]],
    [{ with: "Camille Roúx" }, [5, 1, 4]],
  ])("search_messages finds %o", async (args, ids) => {
    expect(await idsOf("search_messages", args)).toEqual(ids);
  });

  it("reads an unsend macOS 15 records only in the message's summary", async () => {
    const result = await call(
      "read_conversation",
      { chat: 5 },
      { file: edges },
    );
    const { messages } = result.structuredContent as { messages: Message[] };
    expect(messages.map(({ id, unsent }) => ({ id, unsent }))).toEqual([
      { id: 7, unsent: false },
      { id: 8, unsent: true },
    ]);
  });

  it("keeps a link's preview out of the attachments and the link in", async () => {
    const result = await call(
      "search_messages",
      { has: "link" },
      { file: edges },
    );
    const [message] = (result.structuredContent as { messages: Message[] })
      .messages;
    expect(message?.links).toEqual(["https://example.com/a"]);
    expect(message?.attachments).toEqual([]);
  });

  it("reads around an old message stored in seconds", async () => {
    expect(
      await idsOf("read_conversation", { after: 1, around: 4, before: 0 }),
    ).toEqual([4, 1]);
  });

  it("matches a group's name literally", async () => {
    const result = await call(
      "list_conversations",
      { name: "50%" },
      { file: edges },
    );
    const { conversations } = result.structuredContent as {
      conversations: { id: number }[];
    };
    expect(conversations.map(({ id }) => id)).toEqual([4]);
  });

  it("refuses more than 500 at once", async () => {
    const result = await call(
      "search_messages",
      { limit: 501 },
      { file: edges },
    );
    expect(result.isError).toBe(true);
  });

  it("tells a damaged database from a refused one", async () => {
    const damaged = path.join(dir.path, "damaged.db");
    writeFileSync(
      damaged,
      "not a database at all, just some words".repeat(200),
    );
    const result = await call("list_conversations", {}, { file: damaged });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      expect.objectContaining({
        text: expect.stringContaining("could not be read just now"),
      }),
    ]);
  });
});

describe("a message just sent", () => {
  it.each([
    ["(615) 555-0100", "love it", "2026-11-01T12:00:00Z", true],
    [SCOTT, "love it", "2026-11-01T12:06:00Z", false],
    [ROBIN, "love it", "2026-11-01T12:00:00Z", false],
    [SCOTT, "love", "2026-11-01T12:00:00Z", false],
  ])(
    "is found in the conversation with %s by its text %j since %s: %s",
    (to, text, since, found) => {
      const opened = new DatabaseSync(database, { readOnly: true });
      try {
        expect(
          sentMessageStatus(opened, { since: new Date(since), text, to }) !==
            null,
        ).toBe(found);
      } finally {
        opened.close();
      }
    },
  );

  /** What the send script was handed, by the last `send`. */
  let sentValues: string[][] = [];

  /**
   * send_message on a server whose script, when `writes`, puts the sent
   * message in the history with that error, sent and delivered.
   */
  async function send(
    writes:
      | false
      | { delivered?: 1; error?: number; sent?: 1; service?: string },
    to = ROBIN,
    file = database,
    sms?: true,
  ) {
    sentValues = [];
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMacAppServer(MESSAGES_APP, {
      callHistoryDatabase: "/nonexistent/CallHistory.storedata",
      callList,
      safari,
      safariFolder: "/nonexistent/Safari",
      mailAttachments,
      mailSource: () => import("./mail-source"),
      messagesDatabase: file,
      messagesHistory,
      voiceMemos,
      voiceMemosRecordings: "/nonexistent/Recordings",
      script: (_script, values) => {
        sentValues.push(values);
        if (writes) {
          const history = new DatabaseSync(database);
          const nanos =
            BigInt(Math.round(Date.now() / 1000 - 978_307_200)) *
            1_000_000_000n;
          const row = history
            .prepare(
              "INSERT INTO message (guid, text, date, is_from_me, error, is_sent, is_delivered, service) VALUES ('sent', ?, ?, 1, ?, ?, ?, ?)",
            )
            .run(
              values[2] ?? "",
              nanos,
              writes.error ?? 0,
              writes.sent ?? 0,
              writes.delivered ?? 0,
              writes.service ?? "iMessage",
            );
          history
            .prepare("INSERT INTO chat_message_join VALUES (?, ?, ?)")
            .run(values[0] === SCOTT ? 1 : 2, row.lastInsertRowid, nanos);
          history.close();
        }
        return Promise.resolve(ok(""));
      },
    }).connect(serverSide);
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(clientSide);
    clients.push(client);
    return client.callTool({
      arguments: { sms, text: "Running late", to },
      name: "send_message",
    });
  }

  it("refuses a name, before anything runs", async () => {
    const result = await send(false, "Scott");
    expect(result.isError).toBe(true);
    expect(sentValues).toEqual([]);
  });

  it("sends to the history's spelling of a number written without its country code", async () => {
    await send({ delivered: 1, sent: 1 }, "(615) 555-0100");
    expect(sentValues[0]?.[0]).toBe(SCOTT);
  });

  it("refuses a number that ends more than one in the history", async () => {
    const ambiguous = path.join(dir.path, "ambiguous.db");
    writeMessagesDatabase(ambiguous, {
      chats: [{ handles: [1] }, { handles: [2] }],
      handles: ["+16155550100", "+446155550100"],
      messages: [],
    });
    const result = await send(false, "615 555 0100", ambiguous);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("+446155550100");
    expect(sentValues).toEqual([]);
  });

  it("says it was delivered once the history says so", async () => {
    const result = await send({ delivered: 1, sent: 1 });
    expect(result.structuredContent).toEqual({
      inHistory: true,
      note: `Delivered to ${ROBIN} by iMessage.`,
      service: "iMessage",
      sms: false,
      status: "delivered",
      to: ROBIN,
    });
  });

  it("says it went as a text when Messages sent an iMessage as one", async () => {
    const result = await send({ delivered: 1, sent: 1, service: "RCS" });
    expect(result.structuredContent).toMatchObject({
      note: expect.stringContaining("as a text (RCS), though"),
      service: "RCS",
    });
  });

  // A chat that began as SMS says SMS through every iMessage since.
  it.each<[string, Omit<FixtureMessage, "at" | "chat">[], null | string]>([
    ["they last wrote by iMessage", [{ from: 1 }], "iMessage"],
    [
      "they last wrote by text",
      [{ from: 1 }, { from: 1, service: "RCS" }],
      "RCS",
    ],
    [
      "only the person's own went by text",
      [{ from: 1 }, { service: "RCS" }],
      "iMessage",
    ],
    ["nobody has written back", [{ service: "SMS" }], "SMS"],
    ["an iMessage failed since", [{ from: 1 }, { error: 22 }], null],
  ])(
    "knows the service of a chat labeled SMS where %s",
    (_name, messages, service) => {
      const file = path.join(dir.path, "labeled.db");
      writeMessagesDatabase(file, {
        chats: [{ handles: [1], service: "SMS" }],
        handles: [ROBIN],
        messages: messages.map((message, index) => ({
          text: "hi",
          ...message,
          at: `2026-11-01T12:0${index}:00Z`,
          chat: 1,
        })),
      });
      const opened = new DatabaseSync(file, { readOnly: true });
      try {
        const [chat] = messagesHistory.listConversations(
          { database: opened, people: { available: false, why: "" } },
          { limit: 1 },
        );
        expect(chat?.service).toBe(service);
      } finally {
        opened.close();
      }
    },
  );

  it("sends no text where the conversation is iMessage", async () => {
    const result = await send(false, ROBIN, database, true);
    expect(JSON.stringify(result.content)).toContain("nothing was sent");
    expect(sentValues).toEqual([]);
  });

  it("sends a text to someone who writes by text", async () => {
    const history = new DatabaseSync(database);
    history.exec("UPDATE message SET service = 'SMS'");
    history.close();
    await send(
      { delivered: 1, sent: 1, service: "SMS" },
      ROBIN,
      database,
      true,
    );
    expect(sentValues[0]?.[1]).toBe("sms");
  });

  // A failed send still writes its row, with its error set.
  it("refuses a send Messages marked failed", async () => {
    const result = await send({ error: 22 });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("couldn't send it");
  });

  it("says sent, not yet delivered, when delivery doesn't come in time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const sending = send({ sent: 1 });
      await vi.advanceTimersByTimeAsync(10_000);
      const result = await sending;
      expect(result.structuredContent).toMatchObject({ status: "sent" });
      expect(JSON.stringify(result.content)).toContain("not yet delivered");
    } finally {
      vi.useRealTimers();
    }
  });

  // On macOS 26 Messages can report a send it never made.
  it("says it may not have gone when it never turns up", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const sent = send(false);
      await vi.advanceTimersByTimeAsync(10_000);
      const result = await sent;
      // A call hands the agent the data alone where there is some.
      expect(result.structuredContent).toMatchObject({
        inHistory: false,
        note: expect.stringContaining("may not have gone"),
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("export_attachments", () => {
  let attachments = "";
  let history = "";
  let to = "";

  /** One message with an attachment for each file, numbered from 1 in order. */
  function writeAttachments(files: string[]) {
    writeMessagesDatabase(history, {
      chats: [{ handles: [1] }],
      handles: [SCOTT],
      messages: files.map((file, index) => ({
        at: `2026-11-0${index + 1}T12:00:00Z`,
        attachments: [{ file, mime: "", name: path.basename(file) }],
        chat: 1,
        deleted: file.includes("deleted"),
        from: 1,
      })),
    });
  }

  beforeEach(() => {
    const messages = path.join(dir.path, "Messages");
    attachments = path.join(messages, "Attachments");
    history = path.join(messages, "chat.db");
    to = path.join(dir.path, "out");
    mkdirSync(path.join(attachments, "ab"), { recursive: true });
    mkdirSync(to);
  });

  async function copy(ids: number[]) {
    const result = await call(
      "export_attachments",
      { ids, to },
      { file: history },
    );
    return {
      meta: result._meta,
      refused: result.isError === true,
      structured: result.structuredContent,
      text: JSON.stringify(result.content),
    };
  }

  it("copies the original under its name, numbering a name already there", async () => {
    const photo = path.join(attachments, "ab", "IMG_1.heic");
    const plan = path.join(attachments, "ab", "Plan v1.2.pdf");
    writeFileSync(photo, "a photo");
    writeFileSync(plan, "a plan");
    writeFileSync(path.join(to, "IMG_1.heic"), "the person's own");
    writeAttachments([photo, plan]);
    const { structured } = await copy([1, 2]);
    expect(structured).toEqual({
      copied: [
        { id: 1, path: path.join(to, "IMG_1 2.heic") },
        { id: 2, path: path.join(to, "Plan v1.2.pdf") },
      ],
      notCopied: [],
    });
    expect(readFileSync(path.join(to, "IMG_1.heic"), "utf8")).toBe(
      "the person's own",
    );
    expect(readFileSync(path.join(to, "IMG_1 2.heic"), "utf8")).toBe("a photo");
  });

  // What has macOS check a program or an installer before it first opens.
  it.skipIf(process.platform !== "darwin")(
    "keeps macOS's mark of a file that came from someone else",
    async () => {
      const mark = "0081;00000000;Messages;";
      const marked = ["Marked.pdf", "Read-only.pdf"];
      const files = [...marked, "Plain.pdf"].map((name) =>
        path.join(attachments, "ab", name),
      );
      const xattr = (...args: string[]) =>
        execFileSync("/usr/bin/xattr", args, { encoding: "utf8" }).trim();
      for (const file of files) {
        writeFileSync(file, "a plan");
        if (marked.includes(path.basename(file))) {
          xattr("-w", "com.apple.quarantine", mark, file);
        }
      }
      chmodSync(path.join(attachments, "ab", "Read-only.pdf"), 0o444);
      writeAttachments(files);
      await copy([1, 2, 3]);
      for (const name of marked) {
        expect(xattr("-p", "com.apple.quarantine", path.join(to, name))).toBe(
          mark,
        );
      }
      expect(xattr(path.join(to, "Plain.pdf"))).not.toContain("quarantine");
    },
  );

  it("copies what is on this Mac and names what is only in iCloud", async () => {
    const photo = path.join(attachments, "ab", "IMG_1.heic");
    writeFileSync(photo, "a photo");
    writeAttachments([photo, path.join(attachments, "ab", "IMG_2.heic")]);
    const some = await copy([1, 2]);
    expect(some.structured).toEqual({
      copied: [{ id: 1, path: path.join(to, "IMG_1.heic") }],
      notCopied: [{ id: 2, why: expect.stringContaining("only in iCloud") }],
    });
    expect(some.text).toContain("IMG_2.heic");
    expect(await copy([2])).toMatchObject({
      refused: true,
      text: expect.stringContaining("only in iCloud"),
    });
  });

  // The names come from other people's messages, and the history is a file
  // like any other.
  it("copies nothing from outside the attachments folder, by path or by link", async () => {
    const own = path.join(dir.path, "private.txt");
    writeFileSync(own, "the person's own");
    // A junction, the one link Windows makes without a privilege.
    symlinkSync(dir.path, path.join(attachments, "out"), "junction");
    writeAttachments([
      own,
      path.join(attachments, "..", "..", "gone.txt"),
      path.join(attachments, "out", "private.txt"),
    ]);
    expect((await copy([1, 2, 3])).text.split("isn't a file in")).toHaveLength(
      4,
    );
    expect(readdirSync(to)).toEqual([]);
  });

  it("knows no link preview, deleted message or id it never gave", async () => {
    const files = ["AB12.pluginPayloadAttachment", "deleted.pdf"].map((name) =>
      path.join(attachments, "ab", name),
    );
    for (const file of files) {
      writeFileSync(file, "not for copying");
    }
    writeAttachments(files);
    for (const id of [1, 2, 9]) {
      expect(await copy([id])).toMatchObject({
        refused: true,
        text: expect.stringContaining(`no attachment has the id ${id}`),
      });
    }
    expect(readdirSync(to)).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "names the Attachments folder as the one to open when macOS refuses it",
    async () => {
      writeAttachments([path.join(attachments, "ab", "IMG_1.heic")]);
      chmodSync(attachments, 0o000);
      try {
        const { meta, refused } = await copy([1]);
        expect(refused).toBe(true);
        expect(macosRefusalIn(meta)).toEqual({
          bundleId: "com.apple.MobileSMS",
          folder: attachments,
          reason: "denied",
        });
      } finally {
        chmodSync(attachments, 0o700);
      }
    },
  );
});
