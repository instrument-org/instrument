import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { writeCallHistory } from "../../test/helpers/call-history";
import { withTempDir } from "../../test/helpers/temp-dir";
import { systemBackend } from "./backend";
import { PHONE_APP } from "./phone-app";
import { macosRefusalIn } from "./refusal";
import { createMacAppServer } from "./server";

const dir = withTempDir("call-list");
const open: { close: () => unknown }[] = [];
let list = "";

const keptOpen = (database: DatabaseSync) => {
  open.push(database);
};

beforeEach(() => {
  list = path.join(dir.path, "CallHistoryDB", "CallHistory.storedata");
  keptOpen(
    writeCallHistory(list, [
      {
        answered: true,
        at: "2026-09-01T15:00:00Z",
        name: "Rosa Lind",
        number: "+16155550142",
        seconds: 600.4,
      },
      { at: "2026-09-02T15:00:00Z", number: "+16155550142" },
      // Outgoing calls are stored as unanswered, picked up or not.
      {
        at: "2026-09-03T15:00:00Z",
        number: "(615) 555-0142",
        outgoing: true,
        seconds: 90,
      },
      {
        at: "2026-09-08T15:00:00Z",
        number: "+14155550199",
        numberAsBytes: true,
      },
      {
        answered: true,
        at: "2026-09-08T16:00:00Z",
        number: "theo@example.com",
        seconds: 1200,
        service: "com.apple.FaceTime",
      },
      { at: "2026-09-09T15:00:00Z", service: "com.example.calls" },
    ]),
  );
});

afterEach(async () => {
  await Promise.all(open.splice(0).map((each) => each.close()));
});

async function call(
  tool: string,
  args: Record<string, unknown> = {},
  file = list,
) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMacAppServer(PHONE_APP, {
    ...systemBackend(undefined),
    callHistoryDatabase: file,
    script: () => Promise.reject(new Error("no scripts here")),
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  open.push(client);
  const result = await client.callTool({ arguments: args, name: tool });
  const [content] = result.content as { text: string }[];
  return {
    meta: result._meta,
    refused: result.isError === true,
    structured: result.structuredContent as {
      calls?: {
        date: string;
        missed: boolean | null;
        name: null | string;
        number: null | string;
      }[];
      groups?: Record<string, unknown>[];
      list?: Record<string, unknown>;
      more?: string;
      total?: Record<string, unknown>;
    },
    text: content?.text ?? "",
  };
}

/** The days of September the calls that match were on, newest first. */
async function days(args: Record<string, unknown>) {
  const { refused, structured, text } = await call("find_calls", args);
  expect(refused ? text : undefined).toBeUndefined();
  return structured.calls?.map(({ date }) =>
    new Date(date).toISOString().slice(8, 10),
  );
}

describe("find_calls", () => {
  it("reads calls still in the write-ahead log, newest first, as the list means them", async () => {
    const { structured } = await call("find_calls");
    expect(
      structured.calls?.map(({ date, ...rest }) => ({
        ...rest,
        at: new Date(date).toISOString(),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "at": "2026-09-09T15:00:00.000Z",
          "direction": "incoming",
          "missed": true,
          "name": null,
          "number": null,
          "seconds": 0,
          "service": "com.example.calls",
        },
        {
          "at": "2026-09-08T16:00:00.000Z",
          "direction": "incoming",
          "missed": false,
          "name": null,
          "number": "theo@example.com",
          "seconds": 1200,
          "service": "FaceTime",
        },
        {
          "at": "2026-09-08T15:00:00.000Z",
          "direction": "incoming",
          "missed": true,
          "name": null,
          "number": "+14155550199",
          "seconds": 0,
          "service": "Phone",
        },
        {
          "at": "2026-09-03T15:00:00.000Z",
          "direction": "outgoing",
          "missed": false,
          "name": "Rosa Lind",
          "number": "(615) 555-0142",
          "seconds": 90,
          "service": "Phone",
        },
        {
          "at": "2026-09-02T15:00:00.000Z",
          "direction": "incoming",
          "missed": true,
          "name": "Rosa Lind",
          "number": "+16155550142",
          "seconds": 0,
          "service": "Phone",
        },
        {
          "at": "2026-09-01T15:00:00.000Z",
          "direction": "incoming",
          "missed": false,
          "name": "Rosa Lind",
          "number": "+16155550142",
          "seconds": 600,
          "service": "Phone",
        },
      ]
    `);
    expect(structured.list).toMatchObject({ calls: 6 });
  });

  it.each([
    ["missed calls", { missed: true }, ["09", "08", "02"]],
    ["every other call", { missed: false }, ["08", "03", "01"]],
    ["outgoing calls", { direction: "outgoing" }, ["03"]],
    [
      "a number however it is spelled",
      { with: "615-555-0142" },
      ["03", "02", "01"],
    ],
    [
      "a name, on its unnamed calls too",
      { with: "lind rosa" },
      ["03", "02", "01"],
    ],
    ["an email", { with: "theo@example.com" }, ["08"]],
    ["a length", { max_seconds: 600, min_seconds: 60 }, ["03", "01"]],
    ["a service", { service: "facetime" }, ["08"]],
    [
      "days, the last included",
      { from: "2026-09-02", to: "2026-09-03" },
      ["03", "02"],
    ],
  ])("filters by %s", async (_by, args, expected) => {
    expect(await days(args)).toEqual(expected);
  });

  it.each([
    [{ from: "2026-09-03", to: "2026-09-02" }, "to is not after from"],
    [
      { from: "2026-09-02T14:30", to: "2026-09-02T14:30" },
      "to is not after from",
    ],
    [{ to: "2026-09" }, "to is a date, as 2026-10-06"],
    [{ max_seconds: 60, min_seconds: 600 }, "max_seconds is less than"],
  ])("refuses %j, which no call could match", async (args, said) => {
    expect(await call("find_calls", args)).toMatchObject({
      refused: true,
      text: expect.stringContaining(said),
    });
  });

  it("says when the list starts after the date asked from", async () => {
    const early = await call("find_calls", { from: "2026-01-01" });
    expect(early.structured.more).toContain("only goes back to 2026-09-01");
    const within = await call("find_calls", { from: "2026-09-02" });
    expect(within.structured.more).toBeUndefined();
  });

  it("points to Contacts when a name could be behind a bare number", async () => {
    const { structured } = await call("find_calls", { with: "Theo" });
    expect(structured.calls).toEqual([]);
    expect(structured.more).toContain("2 more calls have a number and no name");
    expect(structured.more).toContain("search_contacts");
  });
});

describe("total_calls", () => {
  it("totals every matching call, one person's together however they are spelled", async () => {
    const { structured } = await call("total_calls", { by: "person" });
    expect(structured.total).toEqual({
      calls: 6,
      incoming: 5,
      missed: 3,
      outgoing: 1,
      seconds: 1890,
    });
    expect(structured.groups?.[0]).toEqual({
      calls: 3,
      group: "Rosa Lind",
      incoming: 2,
      missed: 1,
      number: "(615) 555-0142",
      outgoing: 1,
      seconds: 690,
    });
    expect(structured.groups).toHaveLength(4);
  });

  it("keeps the total whole when the groups are cut", async () => {
    const { structured } = await call("total_calls", { by: "month", limit: 1 });
    expect(structured.total).toMatchObject({ calls: 6 });
    const cut = await call("total_calls", { by: "person", limit: 1 });
    expect(cut.structured.groups).toHaveLength(1);
    expect(cut.structured.total).toMatchObject({ calls: 6 });
    expect(cut.structured.more).toContain("first 1 of 4 groups");
  });

  it("puts weekdays in the week's order", async () => {
    const { structured } = await call("total_calls", { by: "weekday" });
    expect(
      structured.groups?.map(({ calls, group }) => [group, calls]),
    ).toEqual([
      ["Tuesday", 3],
      ["Wednesday", 2],
      ["Thursday", 1],
    ]);
  });
});

describe("a call list in another shape", () => {
  const without = (...columns: string[]) => {
    const file = path.join(
      dir.path,
      columns.join("-"),
      "CallHistory.storedata",
    );
    keptOpen(
      writeCallHistory(
        file,
        [{ answered: true, at: "2026-09-01T15:00:00Z", name: "Rosa Lind" }],
        { without: columns },
      ),
    );
    return file;
  };

  it("says what a missing column would have told, and answers the rest", async () => {
    const { refused, structured } = await call(
      "find_calls",
      {},
      without("ZANSWERED"),
    );
    expect(refused).toBe(false);
    expect(structured.calls).toMatchObject([
      { missed: null, name: "Rosa Lind" },
    ]);
    expect(structured.more).toContain("doesn't record whether it was answered");
  });

  it("refuses a filter whose column is missing", async () => {
    const result = await call(
      "find_calls",
      { missed: true },
      without("ZORIGINATED"),
    );
    expect(result).toMatchObject({
      refused: true,
      text: expect.stringContaining("so missed can't be used"),
    });
  });

  it("says it can't be read where the calls' table is gone, with no folder to open", async () => {
    const file = path.join(dir.path, "changed.storedata");
    const changed = new DatabaseSync(file);
    changed.exec("CREATE TABLE ZCALL (Z_PK INTEGER PRIMARY KEY)");
    keptOpen(changed);
    const result = await call("find_calls", {}, file);
    expect(result).toMatchObject({
      meta: undefined,
      refused: true,
      text: expect.stringContaining("can't read yet"),
    });
  });
});

describe("reaching the call list", () => {
  it("says so where no call was ever made", async () => {
    const result = await call(
      "find_calls",
      {},
      path.join(dir.path, "missing", "CallHistory.storedata"),
    );
    expect(result).toMatchObject({
      refused: true,
      text: expect.stringContaining("has no call list"),
    });
  });

  it("names the folder to open when macOS refuses the database", async () => {
    const blocked = path.join(dir.path, "Blocked", "CallHistory.storedata");
    mkdirSync(blocked, { recursive: true });
    const { meta, refused } = await call("total_calls", {}, blocked);
    expect(refused).toBe(true);
    expect(macosRefusalIn(meta)).toEqual({
      bundleId: "com.apple.mobilephone",
      folder: path.dirname(blocked),
      reason: "denied",
    });
  });
});
