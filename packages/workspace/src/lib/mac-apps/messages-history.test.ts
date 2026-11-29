import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { writeMessagesDatabase } from "../../test/helpers/messages-database";
import { withTempDir } from "../../test/helpers/temp-dir";
import { MESSAGES_APP } from "./script-apps";
import { createMacAppServer } from "./server";
import {
  appleDate,
  isHandle,
  linksIn,
  messagesAccessRefusal,
} from "./messages-history";

const SCOTT = "+16155550100";
const ROBIN = "robin@example.com";
const SAM = "+16155550199";

const dir = withTempDir("messages-history");
let database = "";

beforeEach(() => {
  database = path.join(dir.path, "chat.db");
  writeMessagesDatabase(database, {
    chats: [
      { handles: [1] },
      { handles: [2] },
      { handles: [1, 2, 3], name: "Concert crew" },
    ],
    handles: [SCOTT, ROBIN, SAM],
    messages: [
      {
        at: "2026-09-01T12:00:00Z",
        body: "old one https://music.youtube.com/watch?v=old",
        chat: 1,
        from: 1,
      },
      {
        at: "2026-11-01T12:00:00Z",
        body: "this one slaps https://music.youtube.com/watch?v=abc123.",
        chat: 1,
        from: 1,
      },
      { at: "2026-11-01T12:05:00Z", chat: 1, text: "love it" },
      {
        at: "2026-11-01T12:06:00Z",
        chat: 1,
        from: 1,
        reaction: true,
        text: "Loved “love it”",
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
      },
    ],
  });
});

const clients: Client[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

async function call(
  tool: string,
  args: Record<string, unknown>,
  file = database,
  macosVersion = "27.3",
) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMacAppServer(MESSAGES_APP, {
    macosVersion,
    messagesDatabase: file,
    script: () => Promise.reject(new Error("no scripts here")),
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  clients.push(client);
  return client.callTool({ arguments: args, name: tool });
}

describe("search_messages", () => {
  it("reads someone's messages and the replies to them, newest first, with links and files", async () => {
    const result = await call("search_messages", {
      handle: "(615) 555-0100",
      since: "2026-10-01",
    });
    expect(result.isError).toBeFalsy();
    const { messages } = result.structuredContent as {
      messages: {
        attachments: unknown[];
        from: string;
        links: string[];
        text: string;
      }[];
    };
    expect(
      messages.map(({ attachments, from, links, text }) => ({
        attachments: attachments.length,
        from,
        links,
        text,
      })),
    ).toEqual([
      { attachments: 1, from: SCOTT, links: [], text: "" },
      { attachments: 0, from: "me", links: [], text: "love it" },
      {
        attachments: 0,
        from: SCOTT,
        links: ["https://music.youtube.com/watch?v=abc123"],
        text: "this one slaps https://music.youtube.com/watch?v=abc123.",
      },
    ]);
  });

  it("gives an attachment's file from the home folder", async () => {
    const result = await call("search_messages", {
      chat: 1,
      limit: 1,
      until: "2026-11-03",
    });
    const { messages } = result.structuredContent as {
      messages: { attachments: { file: string; mime: string }[] }[];
    };
    expect(messages[0]?.attachments[0]?.file).toMatch(
      /^\/.+\/Library\/Messages\/Attachments\/ab\/01\/IMG_1\.heic$/,
    );
    expect(messages[0]?.attachments[0]?.mime).toBe("image/heic");
  });

  it.each([
    [
      { text: "SLAPS" },
      ["this one slaps https://music.youtube.com/watch?v=abc123."],
    ],
    [{ from_me: true }, ["love it"]],
    [{ chat: 2 }, ["lunch?"]],
    [{ handle: "nobody@example.com" }, []],
    [
      { since: "2026-08-01", until: "2026-10-01" },
      ["old one https://music.youtube.com/watch?v=old"],
    ],
  ])("filters by %o", async (args, texts) => {
    const result = await call("search_messages", args);
    const { messages } = result.structuredContent as {
      messages: { text: string }[];
    };
    expect(messages.map(({ text }) => text)).toEqual(texts);
  });

  it("refuses a date it can't read", async () => {
    const result = await call("search_messages", { since: "last fall" });
    expect(result.isError).toBe(true);
  });
});

describe("list_conversations", () => {
  it("lists conversations most recently active first", async () => {
    const result = await call("list_conversations", {});
    expect(result.structuredContent).toMatchObject({
      conversations: [
        {
          id: 3,
          messages: 1,
          name: "Concert crew",
          participants: [SCOTT, ROBIN, SAM],
        },
        { id: 2, messages: 1, name: null, participants: [ROBIN] },
        { id: 1, messages: 5, name: null, participants: [SCOTT] },
      ],
    });
  });

  it.each([
    [{ handle: "615-555-0100" }, [3, 1]],
    [{ name: "concert" }, [3]],
  ])("filters by %o", async (args, ids) => {
    const result = await call("list_conversations", args);
    const { conversations } = result.structuredContent as {
      conversations: { id: number }[];
    };
    expect(conversations.map(({ id }) => id)).toEqual(ids);
  });
});

describe("reaching the history", () => {
  it("says there is none where Messages never ran", async () => {
    const result = await call(
      "list_conversations",
      {},
      path.join(dir.path, "missing.db"),
    );
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      expect.objectContaining({
        text: expect.stringContaining("never been signed in"),
      }),
    ]);
  });

  it("says what the person does when the file can't be read", async () => {
    const result = await call("list_conversations", {}, dir.path);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      expect.objectContaining({
        text: expect.stringContaining("Files & Folders"),
      }),
    ]);
  });

  it.each([
    ["27.3", "Files & Folders", "Full Disk Access"],
    ["28.0", "Files & Folders", "Full Disk Access"],
    ["26.6.2", "Full Disk Access", "Files & Folders"],
    ["27.0.1", "Full Disk Access", "Files & Folders"],
  ])("on macOS %s names %s alone", (version, named, left) => {
    const words = messagesAccessRefusal(version);
    expect(words).toContain(named);
    expect(words).not.toContain(left);
  });

  it("names both ways where the version is unknown", () => {
    const words = messagesAccessRefusal(undefined);
    expect(words).toContain("Files & Folders");
    expect(words).toContain("Full Disk Access");
  });
});

describe("the pieces", () => {
  it.each([
    [SCOTT, "6155550100", true],
    [SCOTT, "+1 (615) 555-0100", true],
    [SCOTT, "555-0100", false],
    [ROBIN, "Robin@Example.com", true],
    [ROBIN, "+16155550100", false],
  ])("isHandle(%s, %s) is %s", (stored, named, expected) => {
    expect(isHandle(stored, named)).toBe(expected);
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
