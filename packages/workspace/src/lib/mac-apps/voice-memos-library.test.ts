import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { withTempDir } from "../../test/helpers/temp-dir";
import {
  audioFile,
  m4aTrack,
  qtaTrack,
  transcriptJson,
  writeVoiceMemosRecordings,
} from "../../test/helpers/voice-memos-recordings";
import * as callList from "./call-list";
import * as safari from "./safari-library";
import * as mailAttachments from "./mail-attachments";
import * as messagesHistory from "./messages-history";
import { macosRefusalIn } from "./refusal";
import { createMacAppServer } from "./server";
import { VOICE_MEMOS_APP } from "./voice-memos-app";
import * as voiceMemos from "./voice-memos-library";

const dir = withTempDir("voice-memos");
const clients: Client[] = [];
let recordings = "";

/** Seven recordings, oldest first, so their ids run against the order they are listed in. */
beforeEach(() => {
  recordings = path.join(dir.path, "Recordings");
  writeVoiceMemosRecordings(recordings, [
    {
      at: "2026-09-01T15:00:00Z",
      audio: audioFile(
        m4aTrack(
          transcriptJson([
            ["Order", 0.5, 0.9],
            [" twelve", 0.9, 1.4],
            [" trays", 1.4, 1.8],
            [" of", 1.8, 1.9],
            [" basil.", 1.9, 2.4],
            [" Call", 65, 65.3],
            [" the", 65.3, 65.4],
            [" Café", 65.4, 66],
          ]),
        ),
      ),
      duration: 70.04,
      folder: "Garden",
      title: "Spring planting",
    },
    {
      at: "2026-09-02T15:00:00Z",
      audio: audioFile(
        qtaTrack(
          transcriptJson(
            [
              ["Paint", 1, 1.5],
              [" the shed", 1.5, 2],
            ],
            "inline",
          ),
        ),
      ),
      file: "shed.qta",
      label: "2026-09-02T15:00:00Z",
      title: "Shed",
    },
    {
      at: "2026-09-03T15:00:00Z",
      audio: audioFile(),
      folder: "Garden",
      title: "Notes: 9/3",
    },
    { at: "2026-09-04T15:00:00Z", title: "On the phone only" },
    {
      at: "2026-09-05T15:00:00Z",
      audio: audioFile(m4aTrack(transcriptJson([["Basil", 0, 1]]))),
      deleted: true,
      title: "Thrown away",
    },
    { at: "2026-09-06T15:00:00Z", audio: Buffer.alloc(0), label: "Old label" },
    {
      at: "2026-09-07T15:00:00Z",
      audio: audioFile(m4aTrack(JSON.stringify({ attributedString: "" }))),
      title: "Silence",
    },
  ]);
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

async function call(
  tool: string,
  args: Record<string, unknown>,
  folder = recordings,
) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMacAppServer(VOICE_MEMOS_APP, {
    callHistoryDatabase: "/nonexistent/CallHistory.storedata",
    callList,
    safari,
    safariFolder: "/nonexistent/Safari",
    mailAttachments,
    mailSource: () => import("./mail-source"),
    messagesDatabase: "/nonexistent/chat.db",
    messagesHistory,
    script: () => Promise.reject(new Error("no scripts here")),
    voiceMemos,
    voiceMemosRecordings: folder,
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  clients.push(client);
  const result = await client.callTool({ arguments: args, name: tool });
  const [content] = result.content as { text: string }[];
  return {
    meta: result._meta,
    refused: result.isError === true,
    structured: result.structuredContent,
    text: content?.text ?? "",
  };
}

interface Found {
  id: number;
  onThisMac: boolean;
  passage: null | string;
  title: null | string;
  transcript: boolean | null;
}

async function find(args: Record<string, unknown> = {}) {
  const { refused, structured, text } = await call("find_recordings", args);
  expect(refused ? text : undefined).toBeUndefined();
  return structured as { more?: string; recordings: Found[] };
}

const idsOf = ({ recordings: found }: { recordings: Found[] }) =>
  found.map(({ id }) => id);

describe("find_recordings", () => {
  it("lists every recording but the deleted, newest first, and what is known of each", async () => {
    const { recordings: found } = await find();
    expect(
      found.map(({ id, onThisMac, title, transcript }) => [
        id,
        title,
        onThisMac,
        transcript,
      ]),
    ).toEqual([
      [7, "Silence", true, true],
      [6, "Old label", false, null],
      [4, "On the phone only", false, null],
      [3, "Notes: 9/3", true, false],
      [2, "Shed", true, true],
      [1, "Spring planting", true, true],
    ]);
    const first = found.at(-1) as Found & { date: string };
    expect(first).toMatchObject({ duration: 70, folder: "Garden" });
    expect(Date.parse(first.date)).toBe(Date.parse("2026-09-01T15:00:00Z"));
  });

  it("finds words across the title and what was said, with the passage and its time", async () => {
    const { more, recordings: found } = await find({ words: "planting cafe" });
    expect(found).toMatchObject([{ id: 1, passage: "[1:05] Call the Café" }]);
    expect(more).toContain("3 more had no transcript");
  });

  it.each([
    [{ folder: "garden" }, [3, 1]],
    [{ has_transcript: true }, [7, 2, 1]],
    [{ has_transcript: false }, [6, 4, 3]],
    [{ from: "2026-09-02T00:00:00Z", to: "2026-09-03T15:00:00Z" }, [2]],
  ])("narrows by %j", async (args, ids) => {
    expect(idsOf(await find(args))).toEqual(ids);
  });

  it("refuses dates that end before they start", async () => {
    await expect(
      call("find_recordings", { from: "2026-09-05", to: "2026-09-04" }),
    ).resolves.toMatchObject({
      refused: true,
      text: expect.stringContaining("to is not after from"),
    });
  });

  it("includes the whole of the last day", async () => {
    const day = new Date("2026-09-02T15:00:00Z");
    const two = (n: number) => String(n).padStart(2, "0");
    const to = `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
    expect(idsOf(await find({ to }))).toEqual([2, 1]);
  });

  it("names the folders there are when it is asked for another", async () => {
    const result = await call("find_recordings", { folder: "Work" });
    expect(result).toMatchObject({
      refused: true,
      text: expect.stringContaining('"Garden"'),
    });
  });

  it("says when the limit cut the list", async () => {
    const found = await find({ limit: 2 });
    expect(idsOf(found)).toEqual([7, 6]);
    expect(found.more).toContain("larger limit");
  });

  it("reads a database from before titles, folders and Recently Deleted", async () => {
    const old = path.join(dir.path, "Old");
    mkdirSync(old);
    const database = new DatabaseSync(path.join(old, "CloudRecordings.db"));
    database.exec(`
      CREATE TABLE ZCLOUDRECORDING (Z_PK INTEGER PRIMARY KEY, ZCUSTOMLABEL VARCHAR);
      INSERT INTO ZCLOUDRECORDING VALUES (1, 'First');
    `);
    database.close();
    const { structured } = await call("find_recordings", {}, old);
    expect(structured).toMatchObject({
      recordings: [{ date: null, folder: null, id: 1, title: "First" }],
    });
  });
});

describe("read_transcript", () => {
  it("gives an .m4a's words as passages split at a pause", async () => {
    const { structured, text } = await call("read_transcript", { id: 1 });
    expect(text.split("\n").slice(2)).toEqual([
      "[0:00] Order twelve trays of basil.",
      "[1:05] Call the Café",
    ]);
    expect(structured).toMatchObject({
      language: "en_US",
      passages: [{ start: 0.5 }, { start: 65 }],
      recording: { id: 1, title: "Spring planting" },
    });
  });

  it("finds a .qta's transcript by its metadata key", async () => {
    const { text } = await call("read_transcript", { id: 2 });
    expect(text).toContain("[0:01] Paint the shed");
  });

  it("says when Voice Memos heard no speech", async () => {
    const { refused, text } = await call("read_transcript", { id: 7 });
    expect(refused).toBe(false);
    expect(text).toContain("heard no speech");
  });

  it.each([
    [3, ["no transcript", "export_recordings", "local-ml"]],
    [4, ["only in iCloud"]],
    [6, ["only in iCloud"]],
    [5, ["no recording has the id 5"]],
  ])("refuses %i in words that say what to do", async (id, said) => {
    const { refused, text } = await call("read_transcript", { id });
    expect(refused).toBe(true);
    for (const each of said) {
      expect(text).toContain(each);
    }
  });

  it.each([
    ["cut short", (whole: Buffer) => whole.subarray(0, whole.length - 40)],
    ["not audio", () => Buffer.from("just some text, long enough to read")],
    ["a transcript that isn't JSON", () => audioFile(m4aTrack("{oops"))],
  ])("sends a file that is %s to be transcribed", async (_what, damage) => {
    const file = path.join(recordings, "1.m4a");
    writeFileSync(file, damage(readFileSync(file)));
    const { refused, text } = await call("read_transcript", { id: 1 });
    expect(refused).toBe(true);
    expect(text).toContain("export_recordings");
    expect((await find({ folder: "Garden" })).recordings[1]).toMatchObject({
      onThisMac: true,
      transcript: null,
    });
  });
});

describe("export_recordings", () => {
  it("copies the audio under its title, numbering a name already there", async () => {
    const to = path.join(dir.path, "out");
    mkdirSync(to);
    writeFileSync(path.join(to, "Shed.qta"), "the person's own");
    const { structured } = await call("export_recordings", {
      ids: [2, 3],
      to,
    });
    expect(structured).toEqual({
      copied: [
        { id: 2, path: path.join(to, "Shed 2.qta") },
        { id: 3, path: path.join(to, "Notes 9 3.m4a") },
      ],
    });
    expect(readFileSync(path.join(to, "Shed.qta"), "utf8")).toBe(
      "the person's own",
    );
    expect(
      readFileSync(path.join(to, "Shed 2.qta")).equals(
        readFileSync(path.join(recordings, "shed.qta")),
      ),
    ).toBe(true);
  });

  it("copies nothing when one of them is only in iCloud", async () => {
    const to = path.join(dir.path, "out");
    mkdirSync(to);
    const result = await call("export_recordings", { ids: [1, 4], to });
    expect(result).toMatchObject({
      refused: true,
      text: expect.stringContaining("only in iCloud"),
    });
    expect(readdirSync(to)).toEqual([]);
  });

  it("stays in the recordings folder whatever path the database has", async () => {
    const elsewhere = path.join(dir.path, "Elsewhere");
    writeFileSync(path.join(dir.path, "private.m4a"), "not a recording");
    writeVoiceMemosRecordings(elsewhere, [
      { at: "2026-09-01T15:00:00Z", file: "../private.m4a", title: "Out" },
    ]);
    const result = await call(
      "export_recordings",
      { ids: [1], to: dir.path },
      elsewhere,
    );
    expect(result).toMatchObject({
      refused: true,
      text: expect.stringContaining("only in iCloud"),
    });
  });
});

describe("reaching the recordings", () => {
  it("says so where Voice Memos never ran", async () => {
    const result = await call(
      "find_recordings",
      {},
      path.join(dir.path, "missing"),
    );
    expect(result).toMatchObject({
      refused: true,
      text: expect.stringContaining("never been opened"),
    });
  });

  it("names the folder to open when the database can't be", async () => {
    const blocked = path.join(dir.path, "Blocked", "Recordings");
    mkdirSync(path.join(blocked, "CloudRecordings.db"), { recursive: true });
    const { meta, refused } = await call("find_recordings", {}, blocked);
    expect(refused).toBe(true);
    expect(macosRefusalIn(meta)).toEqual({
      bundleId: "com.apple.VoiceMemos",
      folder: path.join(dir.path, "Blocked"),
      reason: "denied",
    });
  });
});
