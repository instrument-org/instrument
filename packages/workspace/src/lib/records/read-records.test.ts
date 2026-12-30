import { describe, expect, it } from "vitest";

import { FILE_START } from "./read-lines";
import { readLog, readSettings } from "./read-records";
import { type LogRecord, type SettingRecord, recordLine } from "./record";
import {
  at,
  DEVICE_A,
  header,
  messageId,
  messageRecord,
  sessionId,
  userMessage,
} from "./test-records";

const session = sessionId(1);

function message(seq: number): LogRecord {
  return messageRecord(seq, userMessage(session, messageId(seq), at(seq)));
}

function bytes(...lines: string[]): Uint8Array {
  return Buffer.from(lines.join(""));
}

const HEADER = recordLine(header(0, { device: DEVICE_A, id: session }));

describe("readLog", () => {
  it("takes whole lines and leaves a torn last line for the next read", () => {
    const second = recordLine(message(2));
    const file = bytes(HEADER, recordLine(message(1)), second.slice(0, 30));

    const first = readOrThrow(file);
    expect(first).toMatchObject({
      cursor: { lastSeq: 1, offset: file.length - 30 },
      skipped: 0,
    });

    const grown = bytes(HEADER, recordLine(message(1)), second);
    expect(
      readOrThrow(grown.subarray(first.cursor.offset), first.cursor),
    ).toMatchObject({
      cursor: { lastSeq: 2, offset: grown.length },
      records: [{ offset: first.cursor.offset, record: message(2) }],
      skipped: 0,
    });
  });

  it("counts and skips a torn line that got its newline", () => {
    const torn = recordLine(message(2)).slice(0, 25);
    const read = readLog(
      bytes(
        HEADER,
        recordLine(message(1)),
        `${torn}\n`,
        recordLine(message(3)),
      ),
    );

    expect(read).toMatchObject({ kind: "read", skipped: 1 });
    expect(seqs(read)).toEqual([0, 1, 3]);
  });

  // A torn line begins a record, as a crash leaves it; the tail of one is
  // what a read handed bytes from the middle of a line sees.
  it("says where a skipped line begins inside a record, and not where a torn one begins", () => {
    const whole = recordLine(message(2));
    const torn = `${whole.slice(0, 25)}\n`;
    const before = bytes(HEADER, recordLine(message(1)), torn);
    const read = readOrThrow(
      bytes(
        HEADER,
        recordLine(message(1)),
        torn,
        whole.slice(25),
        recordLine(message(3)),
      ),
    );

    expect(read.skipped).toBe(2);
    expect(read.midRecord).toEqual([before.length]);
  });

  it.each([
    ["a line that is not JSON", "not json\n"],
    ["a line that is not a record", '{"t":"later","seq":9}\n'],
    ["a repeated seq", recordLine(message(1))],
    ["an older seq", recordLine(message(0))],
    [
      "a second header",
      recordLine(header(5, { device: DEVICE_A, id: session })),
    ],
    ["a mark", recordLine(mark(5))],
    ["a blank line", "\n"],
  ])("counts and skips %s", (_name, line) => {
    const read = readLog(
      bytes(HEADER, recordLine(message(1)), line, recordLine(message(6))),
    );

    expect(read).toMatchObject({ kind: "read", skipped: 1 });
    expect(seqs(read)).toEqual([0, 1, 6]);
  });

  it("skips an ask of a kind this build no longer has, and reads the rest of the chat", () => {
    // A tab card as beta.134 wrote it, a kind since retired.
    const retired = `${JSON.stringify({
      ask: {
        askedAt: at(5).toISOString(),
        askers: [
          {
            at: at(5).toISOString(),
            partId: "prt_01M6Y5FP4NNJZY4VPT470HN94B",
            reason: "To pick up the cart.",
            sessionId: session,
          },
        ],
        device: DEVICE_A,
        id: "ask_01M6Y5FP4NNJZY4VPT470HN94C",
        kind: "permission",
        on: "tab",
        page: {
          title: "Amazon.com Shopping Cart",
          url: "https://www.amazon.com/gp/cart/view.html",
        },
        stage: { is: "open" },
        target: "tab_01M6Y5FP4NNJZY4VPT470HN94A",
      },
      at: at(5).toISOString(),
      seq: 5,
      t: "ask",
    })}\n`;

    const read = readLog(
      bytes(HEADER, recordLine(message(1)), retired, recordLine(message(6))),
    );

    expect(read).toMatchObject({ kind: "read", skipped: 1 });
    expect(seqs(read)).toEqual([0, 1, 6]);
  });

  it("counts the seq of a newer build's record it can't read as taken, for a writer to go on from", () => {
    const newer = `${JSON.stringify({ at: at(2).toISOString(), seq: 2, t: "from-a-newer-build" })}\n`;

    const read = readLog(bytes(HEADER, recordLine(message(1)), newer));

    expect(read).toMatchObject({
      cursor: { lastSeq: 1 },
      highestSeq: 2,
      skipped: 1,
      unread: [{ seq: 2, value: { t: "from-a-newer-build" } }],
    });
  });

  it("counts and skips a line that is not UTF-8", () => {
    const file = Buffer.concat([
      bytes(HEADER),
      Buffer.from([0xff, 0xfe, 0x0a]),
      bytes(recordLine(message(1))),
    ]);

    expect(readLog(file)).toMatchObject({ kind: "read", skipped: 1 });
  });

  it.each([
    ["a message", bytes(recordLine(message(0)), HEADER)],
    ["a line that is not JSON", bytes("{oops\n", HEADER)],
    ["a blank line", bytes("\n", HEADER)],
  ])("refuses a file that starts with %s", (_name, file) => {
    expect(readLog(file)).toMatchObject({
      kind: "refused",
      reason: "no-session-header",
    });
  });

  it.each([
    ["an empty file", bytes()],
    ["a header still arriving", bytes(HEADER.slice(0, 20))],
  ])("reads nothing yet from %s", (_name, file) => {
    expect(readLog(file)).toEqual({
      cursor: FILE_START,
      highestSeq: -1,
      kind: "read",
      midRecord: [],
      records: [],
      skipped: 0,
      unread: [],
    });
  });

  it("reads on from a cursor without asking for the header again", () => {
    const head = bytes(HEADER, recordLine(message(1)));
    const rest = bytes(recordLine(message(1)), recordLine(message(2)));

    const read = readLog(rest, { lastSeq: 1, offset: head.length });

    expect(read).toMatchObject({
      cursor: { lastSeq: 2, offset: head.length + rest.length },
      kind: "read",
      skipped: 1,
    });
    expect(seqs(read)).toEqual([2]);
  });
});

describe("readSettings", () => {
  it("takes marks and skips anything else", () => {
    const read = readSettings(
      bytes(recordLine(mark(0)), HEADER, recordLine(mark(1)), "{"),
    );

    expect(read).toMatchObject({ skipped: 1 });
    expect(read.records.map(({ record }) => record.seq)).toEqual([0, 1]);
  });
});

function readOrThrow(...args: Parameters<typeof readLog>) {
  const read = readLog(...args);
  if (read.kind !== "read") {
    throw new Error("The log was refused");
  }
  return read;
}

function seqs(read: ReturnType<typeof readLog>): number[] {
  return read.kind === "read"
    ? read.records.map(({ record }) => record.seq)
    : [];
}

function mark(seq: number): SettingRecord {
  return {
    t: "set",
    seq,
    at: at(seq),
    session,
    field: "starred",
    value: true,
    device: DEVICE_A,
  };
}
