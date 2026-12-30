import { describe, expect, it } from "vitest";

import { chatStatusOf } from "./chat-status";

const resting = {
  askedAt: undefined,
  failed: false,
  limited: false,
  ownTurn: false,
  spokeAt: 1,
  stopped: false,
  tasksAtWork: false,
  tasksOut: false,
  wakeOnItsWay: false,
};

describe("chatStatusOf", () => {
  it.each<
    [
      string,
      Partial<Parameters<typeof chatStatusOf>[0]>,
      ReturnType<typeof chatStatusOf>,
    ]
  >([
    [
      "nothing moving",
      {},
      { moving: false, ownWorking: false, status: "idle", working: false },
    ],
    [
      "its own turn under way",
      { ownTurn: true },
      { moving: true, ownWorking: true, status: "working", working: true },
    ],
    [
      "a task at work",
      { tasksAtWork: true },
      { moving: true, ownWorking: false, status: "working", working: true },
    ],
    [
      "a card a task raised while another works",
      { askedAt: 5, tasksAtWork: true },
      { moving: true, ownWorking: false, status: "waiting", working: true },
    ],
    [
      "a card its own turn raised, while that turn winds down",
      { askedAt: 5, ownTurn: true },
      { moving: true, ownWorking: true, status: "waiting", working: true },
    ],
    [
      "a card raised after a turn that ended",
      { askedAt: 5 },
      { moving: false, ownWorking: false, status: "waiting", working: false },
    ],
    [
      "an ask the user spoke past, while the turn they started runs",
      { askedAt: 3, ownTurn: true, spokeAt: 4 },
      { moving: true, ownWorking: true, status: "working", working: true },
    ],
    [
      "an ask the user spoke past, once that turn is over",
      { askedAt: 3, spokeAt: 4 },
      { moving: false, ownWorking: false, status: "waiting", working: false },
    ],
    [
      "a wake on its way",
      { wakeOnItsWay: true },
      { moving: true, ownWorking: false, status: "working", working: true },
    ],
    [
      "a turn that ended in an error",
      { failed: true },
      { moving: false, ownWorking: false, status: "failed", working: false },
    ],
    [
      "an ask over an error",
      { askedAt: 5, failed: true },
      { moving: false, ownWorking: false, status: "waiting", working: false },
    ],
    [
      "a turn stopped at a usage limit",
      { limited: true },
      { moving: false, ownWorking: false, status: "limited", working: false },
    ],
    [
      "an ask over a usage limit",
      { askedAt: 5, limited: true },
      { moving: false, ownWorking: false, status: "waiting", working: false },
    ],
    [
      "a turn the user stopped",
      { stopped: true },
      { moving: false, ownWorking: false, status: "stopped", working: false },
    ],
    [
      "the user's Stop after the turn's error",
      { failed: true, stopped: true },
      { moving: false, ownWorking: false, status: "stopped", working: false },
    ],
    [
      "a task still at work after the user stopped the chat's turn",
      { stopped: true, tasksAtWork: true },
      { moving: true, ownWorking: false, status: "working", working: true },
    ],
    [
      "a task on another computer after the chat's turn",
      { tasksOut: true },
      { moving: true, ownWorking: false, status: "working", working: false },
    ],
    [
      "a card still open after the user stopped the turn",
      { askedAt: 5, stopped: true },
      { moving: false, ownWorking: false, status: "waiting", working: false },
    ],
  ])("%s", (_name, over, expected) => {
    expect(chatStatusOf({ ...resting, ...over })).toEqual(expected);
  });
});
