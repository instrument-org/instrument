import { describe, expect, it } from "vitest";

import { type StoreId } from "../../schemas/store-id";
import { isDeleted, isPurged, type MadeOver, type SeqsRead } from "./deletion";
import { type DeviceId } from "./device-id";
import { logFileName, logStem, settingsFileName } from "./file-names";
import { ChatFold, foldChat } from "./fold";
import { type LogRecord, recordLine, type SettingRecord } from "./record";
import {
  assistantMessage,
  at,
  DEVICE_A,
  DEVICE_B,
  header,
  messageId,
  messageRecord,
  partId,
  partRecord,
  sessionId,
  userMessage,
} from "./test-records";

const own = sessionId(1);

type RecordsFile =
  Parameters<typeof foldChat>[0] extends Iterable<infer F> ? F : never;

type Line = LogRecord | SettingRecord | string;

function file(name: string, lines: readonly Line[]): RecordsFile {
  const text = lines.map((line) =>
    typeof line === "string" ? `${line}\n` : recordLine(line),
  );
  return { bytes: Buffer.from(text.join("")), name };
}

/** A device's log of the chat's own session, whose writer had read `continues` of the others. */
function log(
  device: DeviceId,
  continues: Record<string, number>,
  lines: readonly Line[],
  generation = 1,
): RecordsFile {
  return file(logFileName(own, device, generation), [
    header(0, { device, id: own, continues }),
    ...lines,
  ]);
}

const asked = (seq: number, n: number, session: StoreId.Session = own) =>
  messageRecord(seq, userMessage(session, messageId(n), at(n)));

const answered = (seq: number, n: number) =>
  messageRecord(seq, assistantMessage(own, messageId(n), at(n)));

/** A delete by a device that had read `read` of the other logs, standing on the `archived` line made `archivedAt` seconds in. */
const deleted = (
  seq: number,
  { archivedAt = 50, read = {} }: { archivedAt?: number; read?: SeqsRead } = {},
): LogRecord => ({
  t: "delete",
  seq,
  at: at(60),
  archived: { at: at(archivedAt), wrote: true },
  read,
});

const putBack = (seq: number): LogRecord => ({
  t: "putBack",
  seq,
  at: at(0),
});

function archivedLines(
  device: DeviceId,
  ...lines: { seconds: number; value: boolean }[]
): RecordsFile {
  return file(
    settingsFileName(device),
    lines.map(({ seconds, value }, seq) => ({
      t: "set",
      seq,
      at: at(seconds),
      session: own,
      device,
      field: "archived",
      value,
    })),
  );
}

function ownSession(files: readonly RecordsFile[]) {
  const session = foldChat(files).sessions.find(({ id }) => id === own);
  if (!session) {
    throw new Error("The chat has no session of its own");
  }
  return session;
}

const A = logStem(DEVICE_A, 1);
const B = logStem(DEVICE_B, 1);

describe("isDeleted", () => {
  // Every record is stamped at the same few moments whoever read what, so no
  // row can pass by the order of its times.
  it.each<{ deleted: boolean; files: RecordsFile[]; what: string }>([
    {
      what: "nothing deleted",
      deleted: false,
      files: [log(DEVICE_A, {}, [asked(1, 1)])],
    },
    {
      what: "a delete that had read every message",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2, { read: { [B]: 1 } })]),
        log(DEVICE_B, {}, [asked(1, 2)]),
      ],
    },
    {
      what: "a message its own log had just before it, not yet read back",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2, { read: { [A]: 0 } })]),
      ],
    },
    {
      what: "a message the delete had not read",
      deleted: false,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2, { read: { [B]: 1 } })]),
        log(DEVICE_B, {}, [asked(1, 2), asked(2, 3)]),
      ],
    },
    {
      what: "a message sent in the deleted chat on the same computer",
      deleted: false,
      files: [log(DEVICE_A, {}, [asked(1, 1), deleted(2), asked(3, 2)])],
    },
    {
      what: "a put back",
      deleted: false,
      files: [log(DEVICE_A, {}, [asked(1, 1), deleted(2), putBack(3)])],
    },
    {
      what: "a put back and a delete made without seeing each other",
      deleted: false,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2), deleted(3)]),
        log(DEVICE_B, { [A]: 2 }, [putBack(1)]),
      ],
    },
    {
      what: "deleted again over a put back",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2)]),
        log(DEVICE_B, {}, [putBack(1), deleted(2, { read: { [A]: 2 } })]),
      ],
    },
    {
      what: "two deletes, neither of which had read everything",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2)]),
        log(DEVICE_B, {}, [asked(1, 2), deleted(2)]),
      ],
    },
    {
      what: "a reply that came in after the delete",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2)]),
        log(DEVICE_B, { [A]: 1 }, [answered(1, 2)]),
      ],
    },
    {
      what: "a background process ending after the delete",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [
          asked(1, 1),
          deleted(2),
          asked(3, 2),
          partRecord(4, {
            data: {
              events: [
                {
                  command: "sleep 9",
                  durationMs: 9000,
                  exitCode: 1,
                  id: "bg_1",
                  logFilePath: "bg_1.log",
                  status: "failed",
                },
              ],
            },
            metadata: {
              createdAt: at(2),
              id: partId(1),
              messageId: messageId(2),
              sessionId: own,
            },
            type: "data-jobEvent",
          }),
        ]),
      ],
    },
    {
      what: "a later version of a message the delete had read",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2), asked(3, 1)]),
        log(DEVICE_B, { [A]: 3 }, [asked(1, 1)]),
      ],
    },
    {
      what: "a retracted message the delete had not read",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [
          asked(1, 1),
          deleted(2),
          asked(3, 2),
          { t: "retract", seq: 4, at: at(0), messages: [messageId(2)] },
        ]),
      ],
    },
    {
      what: "an older build's Unarchive",
      deleted: false,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2, { archivedAt: 50 })]),
        archivedLines(DEVICE_A, { seconds: 50, value: true }),
        archivedLines(DEVICE_B, { seconds: 51, value: false }),
      ],
    },
    {
      what: "an Unarchive before the line the delete stands on",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2, { archivedAt: 50 })]),
        archivedLines(DEVICE_B, { seconds: 49, value: false }),
      ],
    },
    {
      what: "archived again after an older build's Unarchive",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2, { archivedAt: 50 })]),
        archivedLines(
          DEVICE_B,
          { seconds: 51, value: false },
          { seconds: 52, value: true },
        ),
      ],
    },
    {
      what: "a message of the person's in a shape this build cannot read",
      deleted: false,
      files: [
        log(DEVICE_A, {}, [
          asked(1, 1),
          deleted(2),
          '{"t":"message","seq":3,"message":{"role":"user"}}',
        ]),
      ],
    },
    {
      what: "a reply in a shape this build cannot read",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [
          asked(1, 1),
          deleted(2),
          '{"t":"message","seq":3,"message":{"role":"assistant"}}',
        ]),
      ],
    },
    {
      what: "a put back in a shape this build cannot read",
      deleted: false,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2), '{"t":"putBack","seq":3}']),
      ],
    },
    {
      what: "a record of a type this build does not know",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2), '{"t":"later","seq":3}']),
      ],
    },
    {
      what: "a log with a header this build cannot read",
      deleted: false,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2, { read: { [B]: 9 } })]),
        file(logFileName(own, DEVICE_B), ['{"t":"session","seq":0}']),
      ],
    },
    {
      what: "a log whose header names another",
      deleted: false,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2, { read: { [B]: 9 } })]),
        file(logFileName(own, DEVICE_B), [
          header(0, { device: DEVICE_A, id: own }),
        ]),
      ],
    },
    {
      what: "a log whose header a crash cut short",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2)]),
        file(logFileName(own, DEVICE_B), ['{"t":"sess']),
      ],
    },
    {
      what: "a message in a log whose header a crash cut short",
      deleted: false,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2)]),
        file(logFileName(own, DEVICE_B), ['{"t":"sess', asked(1, 2)]),
      ],
    },
    {
      what: "a message to a task",
      deleted: true,
      files: [
        log(DEVICE_A, {}, [asked(1, 1), deleted(2)]),
        file(logFileName(sessionId(2), DEVICE_A), [
          header(0, { device: DEVICE_A, id: sessionId(2), parent: own }),
          asked(1, 2, sessionId(2)),
        ]),
      ],
    },
  ])("is $deleted over $what", ({ deleted: expected, files }) => {
    expect(isDeleted(ownSession(files))).toBe(expected);
    // The same whichever file is read first.
    expect(isDeleted(ownSession(files.toReversed()))).toBe(expected);
  });

  it("takes in a line it cannot read as the line arrives", () => {
    const { bytes, name } = log(DEVICE_A, {}, [
      asked(1, 1),
      deleted(2),
      '{"t":"putBack","seq":3}',
    ]);
    const fold = new ChatFold();
    const answers = [
      bytes.lastIndexOf(0x0a, bytes.length - 2) + 1,
      bytes.length,
    ].map((size) => {
      fold.add(name, bytes.subarray(0, size), 0);
      return fold.chat().sessions.map((session) => isDeleted(session));
    });

    expect(answers).toEqual([[true], [false]]);
  });

  /**
   * The deleting computer holds B's second log and only the start of its
   * first. The second's header says B had read all of the first, which the
   * deleting computer's own header passes on, though nobody there saw
   * "message 3".
   */
  it("keeps a chat with a message still on its way when it was deleted", () => {
    const first = log(DEVICE_B, {}, [asked(1, 2), asked(2, 3)]);
    const second = log(DEVICE_B, { [A]: 1, [B]: 2 }, [asked(1, 4)], 2);
    const ownLog = log(DEVICE_A, {}, [asked(1, 1)]);
    const arrived = new ChatFold();
    arrived.add(ownLog.name, ownLog.bytes, 0);
    arrived.add(second.name, second.bytes, 0);
    const cut = first.bytes.lastIndexOf(0x0a, first.bytes.length - 2) + 1;
    arrived.add(first.name, first.bytes.subarray(0, cut), 0);
    const deleting = log(
      DEVICE_A,
      arrived.continuesFor(own),
      [deleted(1, { read: arrived.seqsRead(own) })],
      2,
    );
    const here = ownSession([
      ownLog,
      { ...first, bytes: first.bytes.subarray(0, cut) },
      second,
      deleting,
    ]);
    const everywhere = ownSession([ownLog, first, second, deleting]);

    expect([isDeleted(here), isDeleted(everywhere)]).toEqual([true, false]);
  });
});

describe("a chat brought back after a delete", () => {
  it.each<{ archived: boolean; files: RecordsFile[]; what: string }>([
    {
      what: "not archived, where the delete did that for older builds",
      archived: false,
      files: [
        log(DEVICE_A, {}, [
          asked(1, 1),
          deleted(2, { archivedAt: 50 }),
          asked(3, 2),
        ]),
        archivedLines(DEVICE_A, { seconds: 50, value: true }),
      ],
    },
    {
      what: "archived, where it was before the delete",
      archived: true,
      files: [
        log(DEVICE_A, {}, [
          asked(1, 1),
          {
            t: "delete",
            seq: 2,
            at: at(60),
            archived: { at: at(50), wrote: false },
            read: {},
          },
          asked(3, 2),
        ]),
        archivedLines(DEVICE_A, { seconds: 50, value: true }),
      ],
    },
    {
      what: "archived, once the person archives it",
      archived: true,
      files: [
        log(DEVICE_A, {}, [
          asked(1, 1),
          deleted(2, { archivedAt: 50 }),
          asked(3, 2),
        ]),
        archivedLines(
          DEVICE_A,
          { seconds: 50, value: true },
          { seconds: 51, value: true },
        ),
      ],
    },
  ])("is $what", ({ archived, files }) => {
    const session = ownSession(files);

    expect(isDeleted(session)).toBe(false);
    expect(session.settings.archived?.value).toBe(archived);
    // The settings can arrive before the log that says who archived it.
    expect(ownSession(files.toReversed()).settings).toEqual(session.settings);
  });
});

describe("a purge of the chat", () => {
  const purge = (read: Record<string, number>): MadeOver => ({ read });
  const over = (
    session: ReturnType<typeof ownSession>,
    purges: readonly MadeOver[],
  ) => ({
    deleted: isDeleted(session, purges),
    purged: isPurged(session, purges),
  });

  it("deletes the chat, and removes it only where the purges had read everything themselves", () => {
    const session = ownSession([
      log(DEVICE_A, {}, [asked(1, 1), deleted(2)]),
      log(DEVICE_B, { [A]: 1 }, [asked(1, 2)]),
    ]);

    expect(over(session, [])).toEqual({ deleted: false, purged: false });
    expect(over(session, [purge({ [A]: 1 })])).toEqual({
      deleted: false,
      purged: false,
    });
    // The delete in the copy had read the rest.
    expect(over(session, [purge({ [B]: 1 })])).toEqual({
      deleted: true,
      purged: false,
    });
    expect(over(session, [purge({ [A]: 1 }), purge({ [B]: 1 })])).toEqual({
      deleted: true,
      purged: true,
    });
  });

  it("is undone by an Unarchive newer than the line it stands on", () => {
    const session = ownSession([
      log(DEVICE_A, {}, [asked(1, 1)]),
      archivedLines(DEVICE_A, { seconds: 51, value: false }),
    ]);

    expect(over(session, [{ archivedAt: at(50), read: { [A]: 1 } }])).toEqual({
      deleted: false,
      purged: false,
    });
    expect(over(session, [{ archivedAt: at(51), read: { [A]: 1 } }])).toEqual({
      deleted: true,
      purged: true,
    });
  });
});
