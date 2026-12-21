import { describe, expect, it } from "vitest";

import { type AskAnswer, type AskRecord } from "../../schemas/ask";
import { DeviceIdSchema } from "../../schemas/device-id";
import { StoreId } from "../../schemas/store-id";
import { askStates, movedPastOf } from "./ask-states";
import { answerableElsewhere } from "./asks";

const owner = DeviceIdSchema.parse("dev_0WNER000");
const phone = DeviceIdSchema.parse("dev_PH0NE000");
const laptop = DeviceIdSchema.parse("dev_1APT0P00");
const own = StoreId.newSessionId();
const task = StoreId.newSessionId();
const at = (minute: number) => new Date(Date.UTC(2026, 9, 31, 12, minute));
const NOW = at(10).getTime();

function folder(stage: AskRecord["stage"] = { is: "open" }): AskRecord {
  return {
    askedAt: at(0),
    askers: [
      { at: at(0), sessionId: task },
      { at: at(1), sessionId: own },
    ],
    device: owner,
    id: "pantry",
    kind: "permission",
    on: "folder",
    stage,
    target: "/Users/me/Pantry",
  };
}

const yes = (device: typeof owner, minute: number): AskAnswer => ({
  ask: "pantry",
  at: at(minute),
  device,
  given: { decision: "allowed", kind: "permission" },
});
const no = (device: typeof owner, minute: number): AskAnswer => ({
  ask: "pantry",
  at: at(minute),
  device,
  given: { decision: "declined", kind: "permission" },
});

/** Each state as a line a reader can compare at a glance. */
function seen(...args: Parameters<typeof askStates>) {
  return askStates(...args).map(({ askers, live, pending }) => ({
    askers: askers.map((asker) => (asker.sessionId === own ? "own" : "task")),
    live,
    pending: pending && `${pending.device} ${JSON.stringify(pending)}`,
  }));
}

describe("askStates", () => {
  it("takes the first answer in log order, whichever device gave it", () => {
    const [state] = askStates({
      answers: [yes(phone, 5), no(laptop, 2)],
      asks: [folder()],
      now: NOW,
    });
    expect(state?.pending).toEqual({
      at: at(5),
      decision: "allowed",
      device: phone,
      kind: "permission",
    });
  });

  it("passes over a spent answer to the next one given", () => {
    const [state] = askStates({
      answers: [yes(phone, 5), no(laptop, 2)],
      asks: [{ ...folder(), spent: [{ at: at(5), device: phone }] }],
      now: NOW,
    });
    expect(state?.pending).toMatchObject({ decision: "declined" });
  });

  it("has nothing pending once an answer is taken, but a later no on its own computer", () => {
    const taken = folder({
      answer: {
        at: at(5),
        decision: "allowed",
        device: phone,
        kind: "permission",
      },
      is: "taken",
    });
    expect(
      askStates({
        answers: [yes(phone, 5), yes(laptop, 6)],
        asks: [taken],
        now: NOW,
      })[0]?.pending,
    ).toBeUndefined();
    expect(
      askStates({
        answers: [yes(phone, 5), no(laptop, 6)],
        asks: [taken],
        now: NOW,
      })[0]?.pending,
    ).toBeUndefined();
    // The no that counts is given where the system's prompt is.
    expect(
      askStates({
        answers: [yes(phone, 5), no(owner, 6)],
        asks: [taken],
        now: NOW,
      })[0]?.pending,
    ).toMatchObject({ decision: "declined", device: owner });
  });

  it("takes a yes to an admin command only from its own computer, and nothing once it runs", () => {
    const admin = (stage: AskRecord["stage"] = { is: "open" }): AskRecord => ({
      askedAt: at(0),
      askers: [{ at: at(1), sessionId: own }],
      device: owner,
      id: "pantry",
      kind: "permission",
      on: "admin",
      stage,
      target: "systemsetup -settimezone America/New_York",
    });
    const always: AskAnswer = {
      ...yes(owner, 3),
      given: { decision: "always", kind: "permission" },
    };
    const pendingOf = (ask: AskRecord, answers: AskAnswer[]) =>
      askStates({ answers, asks: [ask], now: NOW })[0]?.pending;
    // Another device's yes and an Always allow are passed over; its no is not.
    expect(pendingOf(admin(), [yes(phone, 2), always])).toBeUndefined();
    expect(pendingOf(admin(), [yes(phone, 2), no(phone, 4)])).toMatchObject({
      decision: "declined",
      device: phone,
    });
    expect(pendingOf(admin(), [yes(phone, 2), yes(owner, 5)])).toMatchObject({
      decision: "allowed",
      device: owner,
    });
    // Waiting on the system's prompt, not even its own computer's no is taken.
    const waiting = admin({
      allowed: "allowed",
      answer: { at: at(5), device: owner },
      is: "waiting",
      on: "admin-prompt",
    });
    expect(pendingOf(waiting, [yes(owner, 5), no(owner, 6)])).toBeUndefined();
  });

  it("takes stopped askers off, and an ask nobody is left on stops being live", () => {
    const stop = (sessionId: typeof own, minute: number): AskAnswer => ({
      ask: "pantry",
      at: at(9),
      device: phone,
      given: { askers: [{ at: at(minute), sessionId }], kind: "stopped" },
    });
    expect(seen({ answers: [stop(task, 0)], asks: [folder()], now: NOW }))
      .toMatchInlineSnapshot(`
      [
        {
          "askers": [
            "own",
          ],
          "live": true,
          "pending": undefined,
        },
      ]
    `);
    // A Stop naming an entry from another moment names a different ask.
    expect(
      seen({ answers: [stop(own, 7)], asks: [folder()], now: NOW })[0]?.askers,
    ).toMatchInlineSnapshot(`
        [
          "task",
          "own",
        ]
      `);
    expect(
      seen({
        answers: [stop(task, 0), stop(own, 1)],
        asks: [folder()],
        now: NOW,
      }),
    ).toMatchInlineSnapshot(`
      [
        {
          "askers": [],
          "live": false,
          "pending": undefined,
        },
      ]
    `);
  });

  it("reads a closed ask as not live, whatever answers came after", () => {
    expect(
      seen({
        answers: [no(phone, 9)],
        asks: [
          folder({
            is: "closed",
            outcome: { kind: "left" },
            woken: true,
          }),
        ],
        now: NOW,
      }),
    ).toMatchObject([{ live: false, pending: undefined }]);
  });

  it("takes no answer given longer ago than an ask stays fresh, and keeps the newest as given while away", () => {
    const [state] = askStates({
      answers: [yes(phone, 1), no(laptop, 2)],
      asks: [folder()],
      now: at(30).getTime(),
    });
    expect(state?.pending).toBeUndefined();
    expect(state?.away).toMatchObject({ decision: "declined", device: laptop });
    // A fresh answer given since is taken over a stale one before it.
    const [later] = askStates({
      answers: [yes(phone, 1), no(laptop, 25)],
      asks: [folder()],
      now: at(30).getTime(),
    });
    expect(later?.pending).toMatchObject({ device: laptop });
    expect(later?.away).toBeUndefined();
  });

  it("lets what the person wrote since move past an open question", () => {
    const asked = StoreId.newMessageId();
    const question: AskRecord = {
      askedAt: at(0),
      askers: [{ at: at(0), partId: StoreId.newPartId(), sessionId: own }],
      device: owner,
      id: "q",
      kind: "question",
      messageId: asked,
      partId: StoreId.newPartId(),
      questions: ["Which pantry?"],
      stage: { is: "open" },
    };
    expect(
      askStates({
        answers: [],
        asks: [question, folder()],
        movedPast: { typed: StoreId.newMessageId() },
        now: NOW,
      }).map(({ ask, live }) => `${ask.kind} ${String(live)}`),
    ).toMatchInlineSnapshot(`
      [
        "question false",
        "permission true",
      ]
    `);
  });

  it("lets a message written after a permission the chat asked move it past, not one a task or a command waits on", () => {
    const card = (
      askers: Extract<AskRecord, { kind: "permission" }>["askers"],
    ): AskRecord => ({
      askedAt: at(2),
      askers,
      device: owner,
      id: "page",
      kind: "permission",
      on: "page",
      page: { title: "Recipes", url: "https://example.com/login" },
      stage: { is: "open" },
      target: "tab_1",
    });
    const chats = [{ at: at(2), sessionId: own }];
    const live = (
      movedPast: Parameters<typeof askStates>[0]["movedPast"],
      ask = card(chats),
    ) =>
      askStates({
        answers: [],
        asks: [ask],
        movedPast: { session: own, ...movedPast },
        now: NOW,
      })[0]?.live;
    const typed = StoreId.newMessageId();
    const after = { typed, typedAt: at(3) };
    expect({
      commandWaits: live(after, card([{ ...chats[0]!, waits: true }])),
      stoppedAfter: live({ stoppedAt: at(3) }),
      taskAsked: live(after, card([{ at: at(2), sessionId: task }])),
      typedAfter: live(after),
      typedBefore: live({ typed, typedAt: at(1) }),
    }).toMatchInlineSnapshot(`
      {
        "commandWaits": true,
        "stoppedAfter": false,
        "taskAsked": true,
        "typedAfter": false,
        "typedBefore": true,
      }
    `);
  });

  it("lets a message or Stop after a run card move it past, and takes its Run from any device", () => {
    const card: AskRecord = {
      askedAt: at(2),
      askers: [{ at: at(2), sessionId: own }],
      command: "python3 add_to_cart.py",
      device: owner,
      id: "cart",
      kind: "run",
      reason: "Adds the 3 items you picked to your cart.",
      stage: { is: "open" },
      title: "Add 3 items to your cart",
    };
    const state = (movedPast: Parameters<typeof askStates>[0]["movedPast"]) =>
      askStates({
        answers: [],
        asks: [card],
        movedPast: { session: own, ...movedPast },
        now: NOW,
      })[0];
    const typed = StoreId.newMessageId();
    expect({
      answerableElsewhere: answerableElsewhere(state({})!),
      stoppedAfter: state({ stoppedAt: at(3) })?.live,
      typedAfter: state({ typed, typedAt: at(3) })?.live,
      typedBefore: state({ typed, typedAt: at(1) })?.live,
    }).toMatchInlineSnapshot(`
      {
        "answerableElsewhere": true,
        "stoppedAfter": false,
        "typedAfter": false,
        "typedBefore": true,
      }
    `);
  });

  it("lets the message carrying what the person picked move a pick card past, answerable only on its computer", () => {
    const asked = StoreId.newMessageId();
    const pick: AskRecord = {
      askedAt: at(0),
      askers: [{ at: at(0), partId: StoreId.newPartId(), sessionId: own }],
      device: owner,
      id: "p",
      kind: "pick",
      messageId: asked,
      of: "files",
      partId: StoreId.newPartId(),
      stage: { is: "open" },
      what: "your signed lease",
    };
    const states = (typed: StoreId.Message) =>
      askStates({ answers: [], asks: [pick], movedPast: { typed }, now: NOW });
    const [up] = states(asked);
    expect(up?.live).toBe(true);
    expect(up && answerableElsewhere(up)).toBe(false);
    expect(states(StoreId.newMessageId())[0]?.live).toBe(false);
  });

  it.each([
    ["carries an app change", { carried: true }, true],
    ["is an app's own note", {}, false],
  ])(
    "counts a message that %s as what the person wrote past a card",
    (_, carried, wrote) => {
      const sessionId = own;
      const id = StoreId.newMessageId();
      const metadata = () => ({
        createdAt: at(2),
        id: StoreId.newPartId(),
        messageId: id,
        sessionId,
      });
      const { typed } = movedPastOf(
        [
          {
            id,
            metadata: { createdAt: at(2), sessionId },
            parts: [
              ...(wrote
                ? [
                    {
                      metadata: metadata(),
                      text: "Here they are",
                      type: "text" as const,
                    },
                  ]
                : []),
              {
                data: { apps: {}, events: [], ...carried },
                metadata: metadata(),
                type: "data-appEvent" as const,
              },
            ],
            role: "user",
          },
        ],
        undefined,
      );
      expect(typed === id).toBe(wrote);
    },
  );

  it("marks a question written past as answered in the reply, and one stopped past as not", () => {
    const question: AskRecord = {
      askedAt: at(0),
      askers: [{ at: at(0), partId: StoreId.newPartId(), sessionId: own }],
      device: owner,
      id: "q",
      kind: "question",
      messageId: StoreId.newMessageId(),
      partId: StoreId.newPartId(),
      questions: ["Which pantry?"],
      stage: { is: "open" },
    };
    const typed = StoreId.newMessageId();
    const replied = (
      movedPast: Parameters<typeof askStates>[0]["movedPast"],
      ask: AskRecord = question,
    ) =>
      askStates({ answers: [], asks: [ask], movedPast, now: NOW }).map(
        (state) => state.replied ?? false,
      );
    expect({
      // Asked mid-turn and never on show, so the message answered nothing.
      held: replied({ typed }, { ...question, held: true }),
      stopped: replied({ stoppedAt: at(1) }),
      stoppedThenTyped: replied({ stoppedAt: at(1), typed, typedAt: at(2) }),
      typed: replied({ typed }),
      typedThenStopped: replied({ stoppedAt: at(3), typed, typedAt: at(2) }),
    }).toMatchInlineSnapshot(`
      {
        "held": [
          false,
        ],
        "stopped": [
          false,
        ],
        "stoppedThenTyped": [
          false,
        ],
        "typed": [
          true,
        ],
        "typedThenStopped": [
          true,
        ],
      }
    `);
  });

  it.each([
    { name: "a later turn's set, from another computer", set: "second" },
    { name: "a question an earlier build asked later", set: undefined },
  ])("leaves a question behind once a later message asks $name", ({ set }) => {
    const question = (
      id: string,
      device: typeof owner,
      messageId: StoreId.Message,
      ofSet: string | undefined,
    ): AskRecord => ({
      askedAt: at(0),
      askers: [{ at: at(0), sessionId: own }],
      device,
      id,
      kind: "question",
      messageId,
      partId: StoreId.newPartId(),
      questions: [id],
      ...(ofSet && { set: ofSet }),
      stage: { is: "open" },
    });
    const earlier = StoreId.newMessageId();
    const sameTurn = StoreId.newMessageId();
    const later = StoreId.newMessageId();

    expect(
      askStates({
        answers: [],
        asks: [
          question("planet", owner, earlier, "first"),
          question("moon", owner, sameTurn, "first"),
          question("again", laptop, later, set),
        ],
        now: NOW,
      }).map(({ ask, live }) => [ask.id, live]),
    ).toEqual([
      ["planet", false],
      ["moon", false],
      ["again", true],
    ]);
    expect(
      askStates({
        answers: [],
        asks: [
          question("planet", owner, earlier, "first"),
          question("moon", owner, sameTurn, "first"),
        ],
        now: NOW,
      }).map(({ ask, live }) => [ask.id, live]),
    ).toEqual([
      ["planet", true],
      ["moon", true],
    ]);
  });
});
