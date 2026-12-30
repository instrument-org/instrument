import {
  APICallError,
  generateText,
  simulateReadableStream,
  streamText,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { ACTIVITY_KIND } from "../local-records/device-files";
import {
  closeRecordsCopies,
  recordsCopyOf,
  settleRecordsCopies,
} from "../local-records/held-copies";
import { DeviceIdSchema } from "../records/device-id";
import { usePlaces } from "../../test/helpers/use-places";
import { closeWorkspaceDb } from "../workspace-db";
import { lineOf, rowOf } from "./log-file";
import { activityTelemetry } from "./record";
import { registerActivityTelemetry } from "./register-activity-telemetry";
import { type ActivityEntry } from "./schema";
import {
  activityCsv,
  clearOwnActivity,
  countOwnActivity,
  insertActivity,
  listActivity,
  removeOwnActivity,
} from "./store";

const SECRET = "the words nobody may keep";
const NEWEST_FIRST = { column: "startedAt", direction: "desc" } as const;
const DEVICE = DeviceIdSchema.parse("dev_A1B2C3D4");

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "activity-test-"));
  usePlaces({
    deviceId: DEVICE,
    rootDir: WorkspaceDirSchema.parse(dir),
    workspaceDbFile: AbsolutePathSchema.parse(path.join(dir, "workspace.db")),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(dir, "machine")),
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await settleRecordsCopies();
  closeRecordsCopies();
  closeWorkspaceDb();
  await fs.rm(dir, { force: true, recursive: true });
});

/** Every row, after the writes the recorder put off to the next tick. */
async function rows() {
  await new Promise((resolve) => setImmediate(resolve));
  return listActivity({
    filter: {},
    limit: 100,
    offset: 0,
    sort: NEWEST_FIRST,
  });
}

const usage = {
  inputTokens: { cacheRead: 30, cacheWrite: 5, noCache: 65, total: 100 },
  outputTokens: { reasoning: 8, text: 12, total: 20 },
};

function answering() {
  return new MockLanguageModelV4({
    doGenerate: () =>
      Promise.resolve({
        content: [{ text: SECRET, type: "text" }],
        finishReason: { raw: "stop", unified: "stop" },
        response: { id: "resp_1", modelId: "served-model" },
        usage,
        warnings: [],
      }),
    modelId: "asked-model",
  });
}

describe("recording through AI SDK telemetry", () => {
  it("writes one row per model call with its usage and the model that answered", async () => {
    await generateText({
      model: answering(),
      prompt: SECRET,
      telemetry: activityTelemetry({
        connection: { displayName: "Mine", id: "c1", type: "openrouter" },
        purpose: "chat-title",
      }),
    });

    const [row, ...rest] = await rows();
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      cacheReadTokens: 30,
      cacheWriteTokens: 5,
      connectionName: "Mine",
      connectionType: "openrouter",
      finishReason: "stop",
      inputTokens: 100,
      kind: "language",
      modelRequested: "asked-model",
      modelServed: "served-model",
      outputTokens: 20,
      purpose: "chat-title",
      reasoningTokens: 8,
      responseId: "resp_1",
      status: "finished",
      totalTokens: 120,
    });
    // Nothing anyone wrote reaches the record.
    expect(JSON.stringify(row)).not.toContain(SECRET);
  });

  it("records a failed call with its error", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: () => Promise.reject(new Error("upstream 529")),
    });
    await expect(
      generateText({
        maxRetries: 0,
        model,
        prompt: "hi",
        telemetry: activityTelemetry({ purpose: "chat-title" }),
      }),
    ).rejects.toThrow();

    expect(await rows()).toMatchObject([
      { error: "upstream 529", status: "failed" },
    ]);
  });

  it("records a call a usage limit refused as limited", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: () =>
        Promise.reject(
          new APICallError({
            message: "Usage limit reached",
            requestBodyValues: {},
            responseBody: JSON.stringify({
              error: { code: "usage-limit-exceeded" },
            }),
            statusCode: 429,
            url: "https://example.com",
          }),
        ),
    });
    await expect(
      generateText({
        maxRetries: 0,
        model,
        prompt: "hi",
        telemetry: activityTelemetry({ purpose: "chat" }),
      }),
    ).rejects.toThrow();

    expect(await rows()).toMatchObject([{ status: "limited" }]);
  });

  it("records a stream stopped partway as stopped, with no tokens", async () => {
    const controller = new AbortController();
    const model = new MockLanguageModelV4({
      doStream: () =>
        Promise.resolve({
          stream: simulateReadableStream({
            chunkDelayInMs: 50,
            chunks: [
              { id: "1", type: "text-start" },
              { delta: "a", id: "1", type: "text-delta" },
              { delta: "b", id: "1", type: "text-delta" },
            ],
          }),
        }),
    });
    const result = streamText({
      abortSignal: controller.signal,
      model,
      prompt: "hi",
      telemetry: activityTelemetry({ purpose: "chat" }),
    });
    for await (const part of result.fullStream) {
      if (part.type === "text-delta") {
        controller.abort();
      }
    }

    expect(await rows()).toMatchObject([
      { inputTokens: null, status: "stopped", totalTokens: null },
    ]);
  });

  it("records a call that names no purpose as Other, once", async () => {
    registerActivityTelemetry();
    await generateText({ model: answering(), prompt: "hi" });
    await generateText({
      model: answering(),
      prompt: "hi",
      telemetry: activityTelemetry({ purpose: "chat-title" }),
    });

    expect((await rows()).map((row) => row.purpose).sort()).toEqual([
      "chat-title",
      "other",
    ]);
  });
});

describe("the store", () => {
  const entry = (over: Partial<ActivityEntry>): ActivityEntry => ({
    kind: "language",
    purpose: "chat",
    startedAt: Date.UTC(2026, 9, 10, 10),
    status: "finished",
    ...over,
  });

  beforeEach(() => {
    insertActivity(
      entry({
        chatId: "c-lisbon",
        inputTokens: 900,
        modelRequested: "sonnet",
        outputTokens: 100,
      }),
    );
    insertActivity(
      entry({
        chatId: "c-lisbon",
        inputTokens: 400,
        kind: "decision",
        modelServed: "clef-flash",
        purpose: "emoji-suggestion",
        startedAt: Date.UTC(2026, 9, 10, 11),
      }),
    );
    insertActivity(
      entry({
        inputTokens: 5000,
        kind: "decision",
        modelServed: "clef",
        purpose: "settings-search",
        surface: "settings",
        startedAt: Date.UTC(2026, 9, 9),
      }),
    );
  });

  it("sorts by any column, keeping rows with nothing to sort by last", async () => {
    const byTokens = await listActivity({
      filter: {},
      limit: 10,
      offset: 0,
      sort: { column: "totalTokens", direction: "desc" },
    });
    expect(byTokens.map((row) => row.totalTokens)).toEqual([5000, 1000, 400]);
    const byModel = await listActivity({
      filter: {},
      limit: 10,
      offset: 0,
      sort: { column: "model", direction: "asc" },
    });
    expect(byModel.map((row) => row.modelServed ?? row.modelRequested)).toEqual(
      ["clef", "clef-flash", "sonnet"],
    );
  });

  it("exports what the filters show as CSV", async () => {
    const [header, row, ...rest] = (
      await activityCsv({ purpose: ["settings-search"] })
    ).split("\n");
    expect(rest).toEqual([""]);
    expect(header?.split(",").length).toBe(row?.split(",").length);
    // The request id is generated, so the line is compared without it.
    expect(row?.replace(/,[0-9A-Z]{26},/, ",<id>,")).toMatchInlineSnapshot(
      `"2026-10-09T00:00:00.000Z,,finished,decision,settings-search,,,settings,dev_A1B2C3D4,,,clef,,5000,,,,,5000,,,<id>,"`,
    );
  });
});

describe("the log in the workspace", () => {
  const OTHER = DeviceIdSchema.parse("dev_Z9Y8X7W6");

  const entry = (over: Partial<ActivityEntry>): ActivityEntry => ({
    kind: "language",
    purpose: "chat",
    startedAt: Date.UTC(2026, 9, 10, 10),
    status: "finished",
    ...over,
  });

  /** A row as another device would have logged it. */
  const theirs = (id: string, startedAt = Date.UTC(2026, 9, 12)) =>
    lineOf({
      cacheReadTokens: null,
      cacheWriteTokens: null,
      chatId: "c-kyoto",
      connectionName: "Anthropic",
      connectionType: "anthropic",
      costUsd: null,
      device: OTHER,
      durationMs: 600,
      error: null,
      finishReason: "stop",
      firstOutputMs: null,
      id,
      imageQuality: null,
      inputTokens: 1401,
      kind: "language",
      modelRequested: "claude-haiku-5-5",
      modelServed: null,
      outputTokens: 18,
      purpose: "chat-title",
      reasoningTokens: null,
      responseId: "msg_1",
      sessionId: null,
      startedAt,
      status: "finished",
      surface: null,
      totalTokens: 1419,
      trigger: null,
    });

  it("keeps an image's quality through its line", () => {
    const row = rowOf(theirs("01MIMAGE"), OTHER);
    if (!row) {
      throw new Error("the line did not read back");
    }
    const line = lineOf({ ...row, imageQuality: "low", kind: "image" });
    expect(line).toContain('"imageQuality":"low"');
    expect(rowOf(line, OTHER)?.imageQuality).toBe("low");
    expect(rowOf(theirs("01MTEXT"), OTHER)?.imageQuality).toBeNull();
  });

  it("reads a page check an earlier build logged as Other", () => {
    const line = JSON.stringify({
      ...JSON.parse(theirs("01MCHECK")),
      purpose: "page-check",
    });
    expect(rowOf(line, OTHER)?.purpose).toBe("other");
  });

  /** A device's file for the month in the local copy, or with `folder` in the workspace. */
  const fileOf = (device: string, month: string, where = "local") =>
    path.join(
      ...(where === "folder"
        ? [dir, ".instrument", "devices"]
        : [dir, "machine", "records", "devices"]),
      device,
      "activity",
      `${month}.jsonl`,
    );

  /** Another device's lines, as its sync engine brings them into the workspace. */
  async function writeTheirs(month: string, contents: string) {
    const file = fileOf(OTHER, month, "folder");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.appendFile(file, contents);
  }

  const copy = () => {
    const records = recordsCopyOf({ device: DEVICE, rootDir: dir });
    if (!records) {
      throw new Error("The workspace has no local copy");
    }
    return records;
  };

  /** Every row, once the local copy took in what the workspace has. */
  const ids = async () => {
    await copy().takeIn([ACTIVITY_KIND]);
    return (
      await listActivity({
        filter: {},
        limit: 100,
        offset: 0,
        sort: NEWEST_FIRST,
      })
    ).map((row) => `${row.device ?? "none"}:${row.id}`);
  };

  it("appends each request to this device's file for its month, without the connection's id, and sends it", async () => {
    insertActivity(
      entry({
        connectionName: "Anthropic",
        connectionType: "anthropic",
        inputTokens: 10,
        outputTokens: 2,
      }),
    );

    const [line] = (await fs.readFile(fileOf(DEVICE, "2026-10"), "utf8"))
      .trim()
      .split("\n");
    expect(JSON.parse(line ?? "")).toMatchObject({
      at: "2026-10-10T10:00:00.000Z",
      connection: { name: "Anthropic", type: "anthropic" },
      kind: "language",
      purpose: "chat",
      status: "finished",
      tokens: { input: 10, output: 2, total: 12 },
    });
    expect(line).not.toContain("connectionId");
    expect(line).not.toContain("null");

    await settleRecordsCopies();
    expect(await fs.readFile(fileOf(DEVICE, "2026-10", "folder"))).toEqual(
      await fs.readFile(fileOf(DEVICE, "2026-10")),
    );
  });

  it.each([
    [
      "the last moment of October",
      Date.UTC(2026, 9, 31, 23, 59, 59),
      "2026-10",
    ],
    ["the first of November", Date.UTC(2026, 10, 1), "2026-11"],
  ])("files a request at %s under %s", async (_when, startedAt, month) => {
    insertActivity(entry({ startedAt }));

    expect(await fs.readdir(path.dirname(fileOf(DEVICE, month)))).toEqual([
      `${month}.jsonl`,
    ]);
  });

  it("reads every device's files into the index, and rebuilds it from them", async () => {
    insertActivity(entry({}));
    await writeTheirs("2026-10", theirs("01THEIRS0000000000000000A"));
    await writeTheirs(
      "2026-09",
      theirs("01THEIRS0000000000000000B", Date.UTC(2026, 8, 1)),
    );

    expect(await ids()).toHaveLength(3);
    expect((await ids()).filter((id) => id.startsWith(OTHER))).toEqual([
      `${OTHER}:01THEIRS0000000000000000A`,
      `${OTHER}:01THEIRS0000000000000000B`,
    ]);

    // As at a relaunch: a look's take-in left running would open the
    // database again while it is being removed, and fail that open.
    await settleRecordsCopies();
    closeRecordsCopies();
    closeWorkspaceDb();
    await fs.rm(path.join(dir, "workspace.db"));

    expect(await ids()).toHaveLength(3);
  });

  it("reads only what a file gained, once per line", async () => {
    await writeTheirs("2026-10", theirs("01THEIRS0000000000000000A"));
    expect(await ids()).toHaveLength(1);

    await writeTheirs("2026-10", theirs("01THEIRS0000000000000000B"));
    // A sync engine's second copy of a line already read changes nothing.
    await writeTheirs("2026-10", theirs("01THEIRS0000000000000000A"));

    expect((await ids()).toSorted()).toEqual([
      `${OTHER}:01THEIRS0000000000000000A`,
      `${OTHER}:01THEIRS0000000000000000B`,
    ]);
  });

  it.runIf(process.platform === "darwin")(
    "downloads another device's file kept in the cloud only in the background, and reads it once it is here",
    async () => {
      await writeTheirs("2026-10", theirs("01THEIRS0000000000000000A"));
      const stat = fsSync.promises.stat;
      // Contents and no blocks on disk: a file only in the cloud.
      vi.spyOn(fsSync.promises, "stat").mockImplementation(async (file) =>
        Object.assign(await stat(file), { blocks: 0 }),
      );
      // Its download takes until it is let go.
      const readFile = fsSync.promises.readFile;
      let arrive = () => undefined as void;
      const arrived = new Promise<void>((resolve) => {
        arrive = resolve;
      });
      vi.spyOn(fsSync.promises, "readFile").mockImplementation(
        async (file, options) => {
          if (String(file) === fileOf(OTHER, "2026-10", "folder")) {
            await arrived;
          }
          return readFile(file, options);
        },
      );

      expect(await ids()).toEqual([]);
      arrive();
      await copy().fetched();
      expect(await ids()).toEqual([`${OTHER}:01THEIRS0000000000000000A`]);
    },
  );

  it("clears this device's requests from a time and leaves another device's", async () => {
    insertActivity(entry({ startedAt: Date.UTC(2026, 8, 20) }));
    insertActivity(entry({ startedAt: Date.UTC(2026, 9, 10) }));
    insertActivity(entry({ startedAt: Date.UTC(2026, 9, 20) }));
    insertActivity(entry({ startedAt: Date.UTC(2026, 10, 2) }));
    await writeTheirs(
      "2026-10",
      theirs("01THEIRS0000000000000000A", Date.UTC(2026, 9, 25)),
    );
    expect(await countOwnActivity(Date.UTC(2026, 9, 15))).toBe(2);
    await settleRecordsCopies();

    expect(await clearOwnActivity(Date.UTC(2026, 9, 15))).toEqual({
      removed: 2,
    });

    expect(await countOwnActivity()).toBe(2);
    expect(await ids()).toHaveLength(3);
    await settleRecordsCopies();
    // The workspace's copies say what the local ones do: sending replaced
    // them rather than taking the cleared lines back.
    for (const where of ["local", "folder"]) {
      expect(
        await fs.readdir(path.dirname(fileOf(DEVICE, "2026-10", where))),
      ).toEqual(["2026-09.jsonl", "2026-10.jsonl"]);
      expect(
        (await fs.readFile(fileOf(DEVICE, "2026-10", where), "utf8"))
          .trim()
          .split("\n"),
      ).toHaveLength(1);
    }
    // The index read again from the files says the same.
    // Sending is done first: it keeps its positions in the database.
    await settleRecordsCopies();
    closeWorkspaceDb();
    await fs.rm(path.join(dir, "workspace.db"));
    expect(await ids()).toHaveLength(3);

    await clearOwnActivity();
    expect(await ids()).toEqual([`${OTHER}:01THEIRS0000000000000000A`]);
  });

  it("removes this device's requests by id and leaves another device's", async () => {
    insertActivity(entry({ startedAt: Date.UTC(2026, 9, 10) }));
    insertActivity(entry({ startedAt: Date.UTC(2026, 9, 20) }));
    await writeTheirs("2026-10", theirs("01THEIRS0000000000000000A"));
    const [first, second] = (await ids()).filter((id) => !id.startsWith(OTHER));
    const idOf = (key: string | undefined) => key?.split(":").at(-1) ?? "";

    expect(
      await removeOwnActivity([idOf(first), "01THEIRS0000000000000000A"]),
    ).toEqual({ removed: 1 });

    const left = [`${OTHER}:01THEIRS0000000000000000A`, second].toSorted();
    expect((await ids()).toSorted()).toEqual(left);
    // The index read again from the files says the same, once sending,
    // which keeps its positions in the database, is done.
    await settleRecordsCopies();
    closeWorkspaceDb();
    await fs.rm(path.join(dir, "workspace.db"));
    expect((await ids()).toSorted()).toEqual(left);
  });

  it("leaves a last line with no newline yet until it is whole", async () => {
    const line = theirs("01THEIRS0000000000000000B");
    await writeTheirs(
      "2026-10",
      theirs("01THEIRS0000000000000000A") + line.slice(0, 40),
    );
    expect(await ids()).toEqual([`${OTHER}:01THEIRS0000000000000000A`]);

    await writeTheirs("2026-10", line.slice(40));

    expect(await ids()).toHaveLength(2);
  });

  /** One of this device's lines, as the workspace folder has it from an earlier launch or build. */
  async function writeMineInFolder(month: string, contents: string) {
    const file = fileOf(DEVICE, month, "folder");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.appendFile(file, contents);
  }

  it.each([
    ["clear", () => clearOwnActivity()],
    [
      "removal",
      async () => {
        const mine = (await ids()).map((id) => id.split(":").at(-1) ?? "");
        return removeOwnActivity(mine);
      },
    ],
  ])(
    "changes nothing in a %s when a month of this device's can't be read",
    async (_what, change) => {
      insertActivity(entry({ startedAt: Date.UTC(2026, 8, 10) }));
      insertActivity(entry({ startedAt: Date.UTC(2026, 9, 10) }));
      await settleRecordsCopies();
      const before = await ids();
      const september = fileOf(DEVICE, "2026-09");
      const read = fsSync.readFileSync;
      // `as`: a wrapper has one signature, and a read an overload for each
      // shape it answers.
      const refused = ((file: string, options: "utf8") => {
        if (file === september) {
          throw Object.assign(new Error("refused"), { code: "EACCES" });
        }
        return read(file, options);
      }) as typeof fsSync.readFileSync;
      vi.spyOn(fsSync, "readFileSync").mockImplementation(refused);

      await expect(change()).rejects.toThrow("refused");

      vi.restoreAllMocks();
      expect(await ids()).toEqual(before);
      expect(fsSync.existsSync(fileOf(DEVICE, "2026-10"))).toBe(true);
    },
  );

  it("clears a month of this device's that only the workspace folder has, and it stays cleared", async () => {
    await writeMineInFolder("2026-09", theirs("01MINE00000000000000000SEP"));
    insertActivity(entry({ startedAt: Date.UTC(2026, 9, 10) }));

    await clearOwnActivity();
    await settleRecordsCopies();

    expect(await ids()).toEqual([]);
    expect(fsSync.existsSync(fileOf(DEVICE, "2026-09", "folder"))).toBe(false);
  });

  it("clears the lines the workspace folder has of this month, written before this launch took them in", async () => {
    await writeMineInFolder("2026-10", theirs("01MINE00000000000000000OLD"));
    // The launch's first request lands in the local copy before the folder's file is taken in.
    insertActivity(entry({ startedAt: Date.UTC(2026, 9, 20) }));

    await clearOwnActivity();
    await settleRecordsCopies();

    expect(await ids()).toEqual([]);
    expect(fsSync.existsSync(fileOf(DEVICE, "2026-10", "folder"))).toBe(false);
  });

  it("follows another device clearing its file: shorter, then gone", async () => {
    await writeTheirs(
      "2026-10",
      theirs("01THEIRS0000000000000000A") + theirs("01THEIRS0000000000000000B"),
    );
    expect(await ids()).toHaveLength(2);

    await fs.writeFile(
      fileOf(OTHER, "2026-10", "folder"),
      theirs("01THEIRS0000000000000000A"),
    );
    expect(await ids()).toEqual([`${OTHER}:01THEIRS0000000000000000A`]);

    await fs.rm(fileOf(OTHER, "2026-10", "folder"));
    expect(await ids()).toEqual([]);
    expect(fsSync.existsSync(fileOf(OTHER, "2026-10"))).toBe(false);
  });
});
