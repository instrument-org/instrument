import { describe, expect, it } from "vitest";

import { type AskRecord } from "../../schemas/ask";
import { type SessionMessage } from "../../schemas/session/message";
import { MID_TURN_NOTE } from "../chat/mid-turn";
import { logFileName } from "./file-names";
import { foldChat } from "./fold";
import { type LogRecord, recordLine } from "./record";
import { type Unsequenced } from "./record-writer";
import { type SessionTurn, sessionTurns, startsAgain } from "./session-turns";
import {
  assistantMessage,
  at,
  DEVICE_A,
  DEVICE_B,
  header,
  messageId,
  partId,
  sessionId,
  toolPart,
  userMessage,
} from "./test-records";

const SESSION = sessionId(1);

type Written = Unsequenced<LogRecord>;

/** A message of the person's, or notes a turn begins with. */
const sent = (
  n: number,
  seconds: number,
  metadata: { sentWith?: number; turnAsk?: string } = {},
): Written => {
  const { sentWith, turnAsk } = metadata;
  const message = userMessage(SESSION, messageId(n), at(seconds));
  return {
    at: at(seconds),
    message: {
      ...message,
      metadata: {
        createdAt: at(seconds),
        sessionId: SESSION,
        ...(sentWith === undefined ? {} : { sentWith: messageId(sentWith) }),
        ...(turnAsk === undefined ? {} : { turnAsk }),
      },
      role: "user",
    },
    t: "message",
  };
};

/** A reply finished a second after it began, unless `more` says otherwise. */
const replied = (
  n: number,
  seconds: number,
  more: Partial<SessionMessage.Assistant["metadata"]> = {},
): Written => ({
  at: at(seconds),
  message: assistantMessage(SESSION, messageId(n), at(seconds), {
    finishedAt: at(seconds + 1),
    ...more,
  }),
  t: "message",
});

/** A message sent while the turn worked, which joined it. */
const joined = (n: number, seconds: number): Written[] => [
  sent(n, seconds),
  {
    at: at(seconds),
    part: {
      data: { text: MID_TURN_NOTE },
      metadata: {
        createdAt: at(seconds),
        id: partId(n),
        messageId: messageId(n),
        sessionId: SESSION,
      },
      type: "data-intent",
    },
    t: "part",
  },
];

const step = { finishReason: "tool-calls" } as const;

const began = (n: number, seconds: number, ask?: string): Written => ({
  at: at(seconds),
  ...(ask === undefined ? {} : { ask }),
  t: "turnBegan",
  turn: messageId(n),
});

const ended = (n: number, seconds: number, how: string): Written => ({
  at: at(seconds),
  how,
  t: "turnEnded",
  turn: messageId(n),
});

const stopped = (seconds: number, turn?: number): Written => ({
  at: at(seconds),
  by: "person",
  t: "stop",
  ...(turn === undefined ? {} : { turn: messageId(turn) }),
});

/** An ask of a device to run the turn of message `n`. */
const askedTo = (id: string, device: string, n: number): Written => ({
  ask: {
    at: at(0),
    device: device === "a" ? DEVICE_A : DEVICE_B,
    from: DEVICE_A,
    id,
    kind: "turn",
    turn: { message: messageId(n) },
  },
  at: at(0),
  t: "deviceAsk",
});

function foldOf(logs: { a?: Written[]; b?: Written[] }) {
  const files = [
    { device: DEVICE_A, written: logs.a ?? [] },
    { device: DEVICE_B, written: logs.b ?? [] },
  ].map(({ device, written }) => ({
    bytes: Buffer.from(
      [
        header(0, { device, id: SESSION }),
        ...written.map((record, index) => ({ ...record, seq: index + 1 })),
      ]
        .map(recordLine)
        .join(""),
    ),
    name: logFileName(SESSION, device),
  }));
  return foldChat(files);
}

function turnsIn(logs: Parameters<typeof foldOf>[0]): SessionTurn[] {
  return sessionTurns(foldOf(logs), SESSION);
}

/** Each turn on a line: whose, of which message, where it stands, how it ended, how many replies. */
function read(logs: Parameters<typeof foldOf>[0]): string[] {
  return turnsIn(logs).map(
    ({ device, ended: end, message, replies, standing }) =>
      [
        device === DEVICE_A ? "a" : "b",
        Number(message.slice(-3)),
        standing,
        ...(end ? [end.how] : []),
        `+${replies.length}`,
      ].join(" "),
  );
}

describe("turns their devices wrote down", () => {
  it("are at work from their begin until their end, whatever their replies say", () => {
    const open = [sent(1, 0), began(1, 1), replied(2, 2)];
    expect(read({ a: open })).toEqual(["a 1 atWork +1"]);
    expect(read({ a: [...open, ended(1, 9, "finished")] })).toEqual([
      "a 1 over finished +1",
    ]);
  });

  it("are over however a newer build says they ended", () => {
    expect(
      read({ a: [sent(1, 0), began(1, 1), ended(1, 2, "handedOver")] }),
    ).toEqual(["a 1 over handedOver +0"]);
  });

  it("take in what joined them, and what was sent together to begin them", () => {
    expect(
      read({
        a: [
          sent(1, 0),
          sent(2, 1, { sentWith: 1 }),
          began(2, 2),
          replied(3, 3, step),
          // A wake's note, which says nothing of the turn it joined.
          sent(4, 5),
          replied(5, 6),
          ended(2, 8, "finished"),
        ],
      }),
    ).toEqual(["a 2 over finished +2"]);
  });

  it("read what was stored before a request, marked as joining or not", () => {
    const follow = [
      sent(1, 0, { turnAsk: "one" }),
      began(1, 1),
      sent(2, 2, { turnAsk: "two" }),
      replied(3, 3),
      ended(1, 5, "finished"),
    ];
    expect(turnsIn({ a: follow }).map(({ joined: asks }) => asks)).toEqual([
      ["two"],
    ]);
    // Sent once the last reply was under way, it waits for the next turn.
    const late = [
      sent(1, 0, { turnAsk: "one" }),
      began(1, 1),
      replied(2, 2),
      sent(3, 3, { turnAsk: "two" }),
      ended(1, 5, "finished"),
    ];
    expect(turnsIn({ a: late }).map(({ joined: asks }) => asks)).toEqual([
      undefined,
    ]);
  });

  it("read what waited with the message they began from, once they reply", () => {
    const waiting = [
      sent(1, 0, { turnAsk: "one" }),
      began(1, 1, "one"),
      ended(1, 2, "stopped"),
      sent(2, 3, { turnAsk: "two" }),
      sent(3, 4, { turnAsk: "three" }),
      began(3, 5, "three"),
    ];
    const newest = (logs: Written[]) => turnsIn({ a: logs }).at(-1);
    expect(newest(waiting)).not.toHaveProperty("joined");
    expect(newest([...waiting, replied(4, 6)])).toMatchObject({
      ask: "three",
      joined: ["two"],
    });
  });

  it("read one stored as they began, which is no turn of its own", () => {
    expect(
      read({
        a: [
          sent(1, 0),
          sent(2, 1),
          began(1, 2),
          replied(3, 3),
          ended(1, 5, "finished"),
        ],
      }),
    ).toEqual(["a 1 over finished +1"]);
  });

  it("hold what a stop kept from them, and not what a newer message or a quit left waiting", () => {
    const waiting = [
      sent(1, 0, { turnAsk: "one" }),
      began(1, 1),
      replied(2, 2, step),
      sent(3, 4, { turnAsk: "two" }),
    ];
    const heldIn = (logs: Written[]) => turnsIn({ a: logs })[0]?.held;
    expect(heldIn([...waiting, stopped(5, 1), ended(1, 6, "stopped")])).toEqual(
      ["two"],
    );
    expect(heldIn([...waiting, ended(1, 6, "stopped")])).toBeUndefined();
  });

  it("are one for each time a message was tried", () => {
    expect(
      read({
        a: [
          sent(1, 0),
          began(1, 1),
          replied(2, 2),
          ended(1, 4, "failed"),
          began(1, 10),
          replied(3, 11),
          ended(1, 13, "finished"),
        ],
      }),
    ).toEqual(["a 1 over failed +1", "a 1 over finished +1"]);
  });

  it("are each device's own, whose records in between say nothing of another's", () => {
    expect(
      read({
        a: [sent(1, 0), began(1, 1), replied(2, 2, step), replied(5, 6, step)],
        b: [sent(3, 3), began(3, 4), replied(4, 5), ended(3, 7, "finished")],
      }),
    ).toEqual(["a 1 atWork +2", "b 3 over finished +1"]);
  });

  it("take a reply by the last begun by then, where the device's clock was set back", () => {
    expect(
      read({
        a: [
          sent(1, 60),
          began(1, 61),
          sent(2, 10),
          began(2, 11),
          replied(3, 90),
          ended(2, 95, "finished"),
        ],
      }),
    ).toEqual(["a 1 over cutOff +0", "a 2 over finished +1"]);
  });

  // Every record written reads every turn again, so a look at when
  // each turn began for each message grows with the square of a chat's length.
  it("have when they began read no more for more messages", () => {
    let reads = 0;
    class CountedDate extends Date {
      override getTime() {
        reads += 1;
        return super.getTime();
      }
      override valueOf() {
        reads += 1;
        return super.valueOf();
      }
    }
    const readsFor = (replies: number) => {
      const turns = [1, 2, 3, 4];
      const chat = foldOf({
        a: turns.flatMap((n) => [
          sent(n * 100, n * 100),
          began(n * 100, n * 100 + 1),
          ...Array.from({ length: replies }, (_, reply) =>
            replied(n * 100 + reply + 1, n * 100 + reply + 2),
          ),
          ended(n * 100, n * 100 + 99, "finished"),
        ]),
      });
      const counted = {
        sessions: chat.sessions.map((session) => ({
          ...session,
          turnRecords: session.turnRecords?.map((record) =>
            record.t === "turnBegan"
              ? { ...record, at: new CountedDate(record.at) }
              : record,
          ),
        })),
      };
      reads = 0;
      expect(
        sessionTurns(counted, SESSION).map((turn) => turn.replies.length),
      ).toEqual(turns.map(() => replies));
      return reads;
    };
    expect(readsFor(20)).toBe(readsFor(1));
  });

  it("are closed by the device's next one, where a crash left one open", () => {
    expect(
      read({ a: [sent(1, 0), began(1, 1), sent(2, 20), began(2, 21)] }),
    ).toEqual(["a 1 over cutOff +0", "a 2 atWork +0"]);
  });

  it("are read from an end whose begin is missing", () => {
    const missing = [sent(1, 0), replied(2, 1), ended(1, 5, "finished")];
    expect(read({ a: missing })).toEqual(["a 1 over finished +1"]);
    expect(
      read({ a: [...missing, sent(3, 9), ended(3, 12, "limit")] }),
    ).toEqual(["a 1 over finished +1", "a 3 over limit +0"]);
  });

  it("stand beside those an older build ran after them", () => {
    expect(
      read({
        a: [
          sent(1, 0),
          began(1, 1),
          ended(1, 5, "finished"),
          sent(2, 9),
          replied(3, 10),
        ],
      }),
    ).toEqual(["a 1 over finished +0", "a 2 over finished +1"]);
    // Trying the same message again there leaves nothing that says a turn began.
    expect(
      read({
        a: [
          sent(1, 0),
          replied(2, 1),
          sent(3, 3),
          began(3, 4),
          ended(3, 5, "failed"),
          replied(4, 9, step),
        ],
      }),
    ).toEqual(["a 1 over finished +1", "a 3 over failed +0"]);
  });

  it("are the newest where their message has not arrived", () => {
    expect(
      read({
        a: [sent(1, 0), began(1, 1), ended(1, 2, "finished")],
        b: [began(9, 1)],
      }),
    ).toEqual(["a 1 over finished +0", "b 9 atWork +0"]);
  });

  it("come before their device's next where their message is not the session's", () => {
    // A task that could not start names the message of the chat's it was for.
    expect(
      read({
        a: [
          began(9, 1),
          ended(9, 2, "failed"),
          sent(1, 10),
          began(1, 11),
          sent(2, 20),
          began(2, 21),
        ],
      }),
    ).toEqual(["a 9 over failed +0", "a 1 over cutOff +0", "a 2 atWork +0"]);
  });

  it("rest on a card until the device begins another or is stopped", () => {
    const onCard = [sent(1, 0), began(1, 1), ended(1, 4, "card")];
    expect(read({ a: onCard })).toEqual(["a 1 onCard card +0"]);
    expect(read({ a: [...onCard, stopped(30, 1)] })).toEqual([
      "a 1 over stopped +0",
    ]);
    expect(read({ a: [...onCard, sent(2, 40), began(2, 41)] })).toEqual([
      "a 1 over card +0",
      "a 2 atWork +0",
    ]);
    // What another device begins or stops leaves the card where it is.
    expect(
      read({ a: onCard, b: [sent(2, 40), began(2, 41), stopped(50)] }),
    ).toEqual(["a 1 onCard card +0", "b 2 atWork +0"]);
  });

  it("wait to start again when asked for and cut off with no reply", () => {
    const asked = [
      askedTo("ask-1", "a", 1),
      sent(1, 0),
      sent(2, 1, { turnAsk: "ask-1" }),
      began(2, 2, "ask-1"),
    ];
    const cutOff = turnsIn({ a: [...asked, ended(2, 60, "cutOff")] });
    expect(cutOff).toMatchObject([{ ask: "ask-1", standing: "atWork" }]);
    expect(cutOff.map(startsAgain)).toEqual([true]);
    expect(
      read({ a: [...asked, replied(3, 3), ended(2, 60, "cutOff")] }),
    ).toEqual(["a 2 over cutOff +1"]);
    expect(read({ a: [...asked, ended(2, 60, "stopped")] })).toEqual([
      "a 2 over stopped +0",
    ]);
    expect(read({ a: [...asked, sent(3, 70), began(3, 71)] })).toEqual([
      "a 2 over cutOff +0",
      "a 3 atWork +0",
    ]);
  });

  it("go with a message taken out", () => {
    expect(
      read({
        a: [
          sent(1, 0),
          began(1, 1),
          { at: at(2), messages: [messageId(1)], t: "retract" },
          ended(1, 3, "stopped"),
        ],
      }),
    ).toEqual([]);
  });
});

describe("turns of a build that wrote none down", () => {
  const question: AskRecord = {
    askedAt: at(2),
    askers: [{ at: at(2), partId: partId(2), sessionId: SESSION }],
    device: DEVICE_A,
    id: partId(2),
    kind: "question",
    messageId: messageId(2),
    partId: partId(2),
    questions: ["Which shelves?"],
    stage: { is: "open" },
  };

  it.each<[string, Written[], string]>([
    ["finished on a reply", [replied(2, 1)], "over finished +1"],
    ["still between steps", [replied(2, 1, step)], "atWork +1"],
    [
      "partway through a reply",
      [replied(2, 1, { finishedAt: undefined })],
      "atWork +1",
    ],
    ["not begun", [], "atWork +0"],
    [
      "at rest on a question",
      [replied(2, 1, step), { ask: question, at: at(2), t: "ask" }],
      "onCard card +1",
    ],
    [
      // Its call is still under way, whatever the reply says.
      "on a question held for its turn to end",
      [
        replied(2, 1, step),
        { ask: { ...question, held: true }, at: at(2), t: "ask" },
      ],
      "atWork +1",
    ],
    [
      "going on from an answered question",
      [
        replied(2, 1, step),
        {
          ask: {
            ...question,
            stage: {
              is: "closed",
              outcome: { kind: "left" },
              woken: true,
            },
          },
          at: at(3),
          t: "ask",
        },
      ],
      "atWork +1",
    ],
    [
      "past a question an earlier step left open",
      [
        replied(2, 1, step),
        { ask: question, at: at(2), t: "ask" },
        replied(3, 3, step),
      ],
      "atWork +2",
    ],
    [
      "with a call still running beside its question",
      [
        replied(2, 1, step),
        {
          at: at(2),
          part: toolPart({
            createdAt: at(2),
            id: partId(3),
            message: messageId(2),
            session: SESSION,
            state: "input-available",
          }),
          t: "part",
        },
        { ask: question, at: at(2), t: "ask" },
      ],
      "atWork +1",
    ],
    [
      "sent more after it was stopped",
      [replied(2, 1, step), stopped(3), ...joined(3, 5)],
      "atWork +1",
    ],
    [
      "stopped between steps",
      [replied(2, 1, step), stopped(5)],
      "over stopped +1",
    ],
    [
      "stopped partway through a reply",
      [
        replied(2, 1, {
          error: { kind: "aborted", message: "Aborted", reason: "manual" },
        }),
      ],
      "over stopped +1",
    ],
    [
      "timed out",
      [
        replied(2, 1, {
          error: { kind: "aborted", message: "Aborted", reason: "timeout" },
        }),
      ],
      "over failed +1",
    ],
  ])("one %s", (_, written, reads) => {
    expect(read({ a: [sent(1, 0), ...written] })).toEqual([`a 1 ${reads}`]);
  });

  it("each is over once the device goes on to another", () => {
    expect(
      read({
        a: [sent(1, 0), replied(2, 1, step), sent(3, 9), replied(4, 10)],
      }),
    ).toEqual(["a 1 over cutOff +1", "a 3 over finished +1"]);
    // The next one written down by a newer build.
    expect(
      read({ a: [sent(1, 0), replied(2, 1, step), sent(3, 9), began(3, 10)] }),
    ).toEqual(["a 1 over cutOff +1", "a 3 atWork +0"]);
  });

  it("each ended as it did, whatever stopped one after it", () => {
    const first = [sent(1, 0), replied(2, 1)];
    const second = [sent(3, 9), replied(4, 10, step)];
    expect(read({ a: [...first, ...second, stopped(12)] })).toEqual([
      "a 1 over finished +1",
      "a 3 over stopped +1",
    ]);
    // Stopped itself, by a build that names what a stop ended or one that doesn't.
    for (const stop of [stopped(5), stopped(12, 1)]) {
      expect(
        read({ a: [sent(1, 0), replied(2, 1, step), ...second, stop] }),
      ).toEqual([
        "a 1 over stopped +1",
        stop.at > at(9) ? "a 3 over stopped +1" : "a 3 atWork +1",
      ]);
    }
  });

  it("a message asked of another device begins none where it was written", () => {
    expect(read({ a: [sent(1, 0), askedTo("ask-1", "b", 1)] })).toEqual([]);
    // Unless a stop there names it: that device had begun it.
    expect(
      read({ a: [sent(1, 0), stopped(3, 1), askedTo("ask-1", "b", 1)] }),
    ).toEqual(["a 1 over stopped +0"]);
  });

  it("an error reply with no notes is the end of the turn asked for", () => {
    const failed = replied(2, 5, {
      error: { kind: "unknown", message: "No such model" },
      finishReason: "error",
      synthetic: true,
    });
    expect(
      turnsIn({ a: [sent(1, 0), askedTo("ask-1", "b", 1)], b: [failed] }),
    ).toMatchObject([
      {
        ask: "ask-1",
        device: DEVICE_B,
        ended: { how: "failed" },
        message: messageId(1),
      },
    ]);
    // A task that could not start, whose log holds nothing else.
    expect(read({ b: [failed] })).toEqual(["b 2 over failed +1"]);
  });
});
