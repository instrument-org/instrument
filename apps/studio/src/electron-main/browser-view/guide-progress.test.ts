import { type Draft } from "@/shared/drafts";
import { type GuideProgress } from "@/shared/guides";
import { type ChatId } from "@instrument-org/workspace/electron";
import { beforeEach, describe, expect, it } from "vitest";

import {
  type GuidePlace,
  keepRequest,
  placeFor,
  progressFrom,
  requestIn,
  requestText,
  settle as settleIn,
  stepsOf,
  takeWaiting,
} from "./guide-progress";

const CHAT = "2026-12-08-pricing-comparison" as ChatId;
const COMPARE = "Compare pricing · Step 1 · Collect the plans";
const TABLE = "Compare pricing · Step 2 · Make the comparison";

const draft = (
  id: string,
  words: string,
  more: Partial<Draft> = {},
): Draft => ({
  createdAt: 1,
  id,
  updatedAt: 1,
  words,
  ...more,
});

const sent = (id: string, words: string, messageId = "m1"): Draft =>
  draft(id, words, {
    send: { chatId: CHAT, messageId, stage: "sent" },
  });

/** The drafts this process saw a request in, as main keeps them across snapshots. */
let seen = new Set<string>();
beforeEach(() => {
  seen = new Set();
});

const settle = (progress: GuideProgress, drafts: readonly Draft[]) =>
  settleIn(progress, drafts, seen);

/** A guide's progress with a request kept for each place, as a press leaves it. */
function asked(
  ...requests: [GuidePlace, { digest?: string; draft: string; quote: string }][]
): GuideProgress {
  const progress = progressFrom(undefined);
  for (const [place, request] of requests) {
    keepRequest(progress, place, { digest: "d", ...request });
  }
  return progress;
}

const one = { digest: "d", draft: "a", quote: COMPARE };

describe("a request waiting in a box", () => {
  it("reads unsent while its draft opens with its quote, edited or not", () => {
    const progress = asked([{ step: "collect" }, one]);
    expect(
      stepsOf(
        progress,
        [draft("a", requestText(COMPARE, "Find the plans"))],
        {},
      ),
    ).toEqual({ collect: { status: "unsent" } });
    expect(
      stepsOf(
        progress,
        [
          draft(
            "a",
            requestText(COMPARE, "Find the plans, yearly prices only"),
          ),
        ],
        {},
      ),
    ).toEqual({ collect: { status: "unsent" } });
  });

  it.each([
    ["the words under the quote deleted", `> ${COMPARE}\n\n`],
    ["the quote taken off", "Find the plans"],
    ["the person's own words put back", "my own half-written note"],
  ])("is forgotten with %s", (_name, words) => {
    const progress = asked([{ step: "collect" }, one]);
    const drafts = [draft("a", words)];
    expect(stepsOf(progress, drafts, {})).toEqual({
      collect: { status: "not-started" },
    });
    expect(settle(progress, drafts)).toEqual({ emptied: [], sent: [] });
    expect(progress.steps.collect).toEqual({});
  });

  it("is forgotten once a draft seen with it is gone", () => {
    const progress = asked([{ step: "collect" }, one]);
    settle(progress, [draft("a", requestText(COMPARE, "Find the plans"))]);
    expect(settle(progress, [])).toEqual({ emptied: [], sent: [] });
    expect(progress.steps.collect).toEqual({});
  });

  it("is kept while its draft has not reached this computer", () => {
    // Another device wrote the request; its draft's folder syncs later.
    const progress = asked([{ step: "collect" }, one]);
    expect(settle(progress, [])).toBeUndefined();
    expect(progress.steps.collect?.request).toEqual(one);
  });

  it("is answered as emptied only when its draft is left with no words at all", () => {
    const given = { ...one, files: [{ name: "prices.py", sha256: "ab" }] };
    const empty = asked([{ step: "collect" }, given]);
    expect(settle(empty, [draft("a", " \n")])).toEqual({
      emptied: [given],
      sent: [],
    });
    const own = asked([{ step: "collect" }, given]);
    expect(settle(own, [draft("a", "Find the plans")])).toEqual({
      emptied: [],
      sent: [],
    });
  });

  it("is found by the draft it waits in", () => {
    const progress = asked([{ step: "collect" }, one]);
    expect(requestIn(progress, "a")).toEqual(one);
    expect(requestIn(progress, "b")).toBeUndefined();
  });

  it("is left alone while nothing about it changed", () => {
    const progress = asked([{ step: "collect" }, one]);
    expect(
      settle(progress, [draft("a", requestText(COMPARE, "Find the plans"))]),
    ).toBeUndefined();
  });
});

describe("a request the person sent", () => {
  it("reads working from the press of send, before its chat is listed", () => {
    const progress = asked([{ step: "collect" }, one]);
    const sending = draft("a", requestText(COMPARE, "Find the plans"), {
      send: { chatId: CHAT, stage: "sending" },
    });
    expect(stepsOf(progress, [sending], {})).toEqual({
      collect: { chat: CHAT, status: "working" },
    });
    expect(settle(progress, [sending])).toBeUndefined();
  });

  it("gives its step the chat, edited words and all, and is kept until its turn ends", () => {
    const progress = asked([{ step: "collect" }, one]);
    const message = sent("a", requestText(COMPARE, "Only the yearly plans"));
    expect(settle(progress, [message])).toEqual({
      emptied: [],
      sent: [{ chat: CHAT, step: "collect" }],
    });
    expect(progress.steps.collect).toEqual({
      chat: CHAT,
      checked: false,
      request: { ...one, message: "m1" },
      sentOrder: 1,
    });
    expect(settle(progress, [message])).toBeUndefined();
    // The chat's list still says where the turn before this one stood.
    expect(
      stepsOf(progress, [message], { [CHAT]: { chat: CHAT, status: "done" } }),
    ).toEqual({ collect: { chat: CHAT, sentOrder: 1, status: "working" } });
    expect(
      stepsOf(progress, [message], {
        [CHAT]: { chat: CHAT, status: "waiting" },
      }),
    ).toEqual({ collect: { chat: CHAT, sentOrder: 1, status: "waiting" } });

    expect(settle(progress, [])).toEqual({ emptied: [], sent: [] });
    expect(
      stepsOf(progress, [], { [CHAT]: { chat: CHAT, status: "done" } }),
    ).toEqual({ collect: { chat: CHAT, sentOrder: 1, status: "done" } });
  });

  it("waits in the box again when a Stop before any answer gives it back", () => {
    const progress = asked([{ step: "collect" }, one]);
    const words = requestText(COMPARE, "Find the plans");
    settle(progress, [sent("a", words)]);
    const back = [draft("a", words, { chatId: CHAT })];
    expect(settle(progress, back)).toBeUndefined();
    expect(
      stepsOf(progress, back, { [CHAT]: { chat: CHAT, status: "stopped" } }),
    ).toEqual({ collect: { chat: CHAT, sentOrder: 1, status: "unsent" } });
  });

  it("leaves the request the store holds as it was", () => {
    const stored = { steps: { collect: { request: { ...one } } } };
    const progress = progressFrom(stored);
    settle(progress, [sent("a", requestText(COMPARE, "Find the plans"))]);
    expect(stored.steps.collect.request).toEqual(one);
  });

  it("counts it again when it is sent again after being taken back", () => {
    const progress = asked([{ step: "collect" }, one]);
    const words = requestText(COMPARE, "Find the plans");
    settle(progress, [sent("a", words)]);
    settle(progress, [draft("a", words, { chatId: CHAT })]);
    expect(settle(progress, [sent("a", words, "m2")])).toEqual({
      emptied: [],
      sent: [{ chat: CHAT, step: "collect" }],
    });
    expect(progress.steps.collect?.sentOrder).toBe(2);
  });

  it("starts nothing when it was sent without its quote", () => {
    const progress = asked([{ step: "collect" }, one]);
    expect(settle(progress, [sent("a", "Something else entirely")])).toEqual({
      emptied: [],
      sent: [],
    });
    expect(progress.steps.collect).toEqual({});
  });

  it("makes the step whose chat it went to done", () => {
    const progress = progressFrom({ steps: { collect: { chat: CHAT } } });
    keepRequest(
      progress,
      { step: "table" },
      {
        digest: "d",
        draft: "b",
        quote: TABLE,
      },
    );
    settle(progress, [sent("b", requestText(TABLE, "Make the table"))]);
    expect(
      stepsOf(progress, [], { [CHAT]: { chat: CHAT, status: "working" } }),
    ).toEqual({
      collect: { chat: CHAT, status: "done" },
      table: { chat: CHAT, sentOrder: 1, status: "working" },
    });
  });
});

describe("where a press writes its request", () => {
  const waiting = [draft("a", requestText(COMPARE, "Find the plans"))];

  it("is a new chat's box for a first step, and the chat of the step it continues after", () => {
    expect(
      placeFor(progressFrom(undefined), [], {
        digest: "d",
        place: { step: "collect" },
        quote: COMPARE,
      }),
    ).toEqual({ isAgain: false, waitingElsewhere: [] });
    expect(
      placeFor(progressFrom({ steps: { collect: { chat: CHAT } } }), [], {
        continues: "collect",
        digest: "d",
        place: { step: "table" },
        quote: TABLE,
      }),
    ).toEqual({ chat: CHAT, isAgain: false, waitingElsewhere: [] });
  });

  it("is the chat a step went to when it is pressed again", () => {
    expect(
      placeFor(progressFrom({ steps: { collect: { chat: CHAT } } }), [], {
        digest: "d",
        place: { step: "collect" },
        quote: COMPARE,
      }),
    ).toEqual({ chat: CHAT, isAgain: false, waitingElsewhere: [] });
  });

  it("is the same request again for a second press, however the person edited it", () => {
    const progress = asked([{ step: "collect" }, one]);
    const ask = { digest: "d", place: { step: "collect" }, quote: COMPARE };
    expect(placeFor(progress, waiting, ask)).toEqual({
      draft: "a",
      isAgain: true,
      waitingElsewhere: [],
    });
    expect(
      placeFor(
        progress,
        [draft("a", requestText(COMPARE, "Only the yearly plans"))],
        ask,
      ),
    ).toEqual({ draft: "a", isAgain: true, waitingElsewhere: [] });
  });

  it("takes the place of the request waiting there for another button of the step", () => {
    expect(
      placeFor(asked([{ step: "collect" }, one]), waiting, {
        digest: "other words",
        place: { step: "collect" },
        quote: COMPARE,
      }),
    ).toEqual({ draft: "a", isAgain: false, waitingElsewhere: [] });
  });

  it("takes the place of another step's request, which is then not started", () => {
    const progress = asked([{ step: "collect" }, one]);
    expect(
      placeFor(progress, waiting, {
        continues: "collect",
        digest: "d",
        place: { step: "table" },
        quote: TABLE,
      }),
    ).toEqual({ draft: "a", isAgain: false, waitingElsewhere: [] });
    keepRequest(
      progress,
      { step: "table" },
      {
        digest: "d",
        draft: "a",
        quote: TABLE,
      },
    );
    expect(
      stepsOf(progress, [draft("a", requestText(TABLE, "Make the table"))], {}),
    ).toEqual({
      collect: { status: "not-started" },
      table: { status: "unsent" },
    });
  });

  it("names the draft of another box a request waits in, to take it out of", () => {
    const progress = progressFrom({ steps: { collect: { chat: CHAT } } });
    keepRequest(progress, { step: "collect" }, one);
    const table = {
      continues: "collect",
      digest: "d",
      place: { step: "table" },
      quote: TABLE,
    };
    const words = requestText(COMPARE, "Find the plans");
    expect(
      placeFor(
        progress,
        [draft("a", words, { chatId: "2026-12-08-other" as ChatId })],
        table,
      ),
    ).toEqual({ chat: CHAT, isAgain: false, waitingElsewhere: ["a"] });
    expect(
      placeFor(progress, [draft("a", words, { chatId: CHAT })], table),
    ).toEqual({ chat: CHAT, draft: "a", isAgain: false, waitingElsewhere: [] });
  });
});

describe("a step with choices", () => {
  const CAT = "Draw an animal · Step 1 · A cat";
  const DOG = "Draw an animal · Step 1 · A dog";
  const cat = { choice: "cat", step: "draw" };
  const dog = { choice: "dog", step: "draw" };

  it("says where each choice stands, and stands where the furthest along does", () => {
    const progress = asked([cat, { draft: "a", quote: CAT }]);
    const catSent = sent("a", requestText(CAT, "Draw a cat"));
    settle(progress, [catSent]);
    keepRequest(progress, dog, { digest: "d", draft: "b", quote: DOG });
    const working = { [CHAT]: { chat: CHAT, status: "working" as const } };
    const dogWaiting = draft("b", requestText(DOG, "Draw a dog"), {
      chatId: CHAT,
    });
    expect(stepsOf(progress, [catSent, dogWaiting], working)).toEqual({
      draw: {
        chat: CHAT,
        choices: {
          cat: { chat: CHAT, sentOrder: 1, status: "working" },
          dog: { status: "unsent" },
        },
        sentOrder: 1,
        status: "unsent",
      },
    });

    // Sent while the cat is drawn, the dog is queued in the same chat, which
    // is its from here: the cat's turn is still running, and the cat is done.
    // The step has the order of the dog, the later sent.
    const both = [
      sent("a", requestText(CAT, "Draw a cat")),
      sent("b", requestText(DOG, "Draw a dog")),
    ];
    settle(progress, both);
    expect(stepsOf(progress, both, working)).toEqual({
      draw: {
        chat: CHAT,
        choices: {
          cat: { chat: CHAT, sentOrder: 1, status: "done" },
          dog: { chat: CHAT, sentOrder: 2, status: "working" },
        },
        sentOrder: 2,
        status: "working",
      },
    });
  });

  it("reads unsent for a choice waiting in the box under a step marked done", () => {
    const progress = progressFrom({
      steps: { draw: { chat: CHAT, checked: true, choices: { cat: {} } } },
    });
    keepRequest(progress, dog, { digest: "d", draft: "b", quote: DOG });
    expect(
      stepsOf(progress, [draft("b", requestText(DOG, "Draw a dog"))], {}).draw
        ?.status,
    ).toBe("unsent");
  });

  it("swaps one choice's waiting request for another's, under the same name too", () => {
    const progress = asked([cat, { draft: "a", quote: CAT }]);
    const drafts = [draft("a", requestText(CAT, "Draw a cat"))];
    expect(
      placeFor(progress, drafts, { digest: "d", place: dog, quote: CAT }),
    ).toEqual({ draft: "a", isAgain: false, waitingElsewhere: [] });
    keepRequest(progress, dog, { digest: "d", draft: "a", quote: CAT });
    expect(progress.steps.draw?.choices).toEqual({
      cat: {},
      dog: { request: { digest: "d", draft: "a", quote: CAT } },
    });
  });
});

it("keeps a step a page names __proto__ as any other", () => {
  const progress = progressFrom(
    JSON.parse('{"steps":{"__proto__":{"chat":"c"}}}'),
  );
  keepRequest(progress, { step: "__proto__" }, one);
  expect(Object.keys(progress.steps)).toEqual(["__proto__"]);
  expect(
    Object.keys(
      stepsOf(
        progress,
        [draft("a", requestText(COMPARE, "Find the plans"))],
        {},
      ),
    ),
  ).toEqual(["__proto__"]);
  expect(JSON.stringify(progress)).toContain(
    '"__proto__":{"chat":"c","request"',
  );
});

describe("clearing a guide", () => {
  it("takes out only the requests still waiting unsent in a box", () => {
    const progress = asked(
      [{ step: "plans" }, one],
      [{ step: "table" }, { draft: "b", quote: TABLE }],
    );
    const drafts = [
      draft("a", requestText(COMPARE, "Find each plan's price.")),
      sent("b", requestText(TABLE, "Make the table.")),
    ];

    expect(takeWaiting(progress, drafts)).toEqual([one]);
    expect(requestIn(progress, "a")).toBeUndefined();
    expect(requestIn(progress, "b")).toMatchObject({ draft: "b" });
  });
});
