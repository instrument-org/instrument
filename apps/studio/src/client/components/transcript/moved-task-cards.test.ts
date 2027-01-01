import {
  ChatIdSchema,
  type ChildTask,
  StoreId,
  type Turn,
  type TurnRow,
} from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { withoutMovedCards } from "./moved-task-cards";

const NOW = new Date("2026-12-06T15:00:00Z");
const [menu, prices] = [StoreId.newSessionId(), StoreId.newSessionId()];
const [start, send, sendAgain] = [
  StoreId.newMessageId(),
  StoreId.newMessageId(),
  StoreId.newMessageId(),
];

/** The menu task, with a stretch from each message, each handed on or not. */
const menuTask = (
  ...slices: [from: StoreId.Message, handedOn: boolean][]
): ChildTask => ({
  chatId: ChatIdSchema.parse("menu-chat"),
  createdAt: NOW,
  handle: "t1",
  id: menu,
  slices: slices.map(([from, handedOn]) => ({
    endedAt: NOW,
    from,
    ...(handedOn && { handedOn: true as const }),
    startedAt: NOW,
  })),
  status: { kind: "running", line: "Reading the menu" },
  stoppable: true,
  title: "Menu",
  updatedAt: NOW,
  working: true,
});

const ids = {
  first: StoreId.newPartId(),
  prices: StoreId.newPartId(),
  second: StoreId.newPartId(),
  third: StoreId.newPartId(),
};

const card = (
  name: keyof typeof ids,
  sessionId: StoreId.Session,
  from?: StoreId.Message,
): TurnRow => ({
  ...(from && { from }),
  id: ids[name],
  kind: "task",
  sessionId,
  startedAt: NOW,
  step: ids[name],
});

const turnOf = (...rows: TurnRow[]): Turn => ({
  apps: [],
  files: [],
  foldedRowIds: new Set(),
  id: StoreId.newMessageId(),
  imageModels: [],
  inherited: false,
  phase: "done",
  projects: [],
  queued: false,
  replies: [],
  rows,
  sites: [],
  sources: [],
  startedAt: NOW,
  workedMs: 0,
});

const cardsLeft = (turns: Turn[], task: ChildTask) =>
  withoutMovedCards(turns, [task], new WeakMap()).map((turn) =>
    turn.rows.map(
      (row) => Object.entries(ids).find(([, id]) => id === row.id)?.[0],
    ),
  );

describe("withoutMovedCards", () => {
  it("leaves only the last card of a task sent more work mid-step twice", () => {
    const turns = [
      turnOf(card("first", menu)),
      turnOf(card("second", menu, send)),
      turnOf(card("third", menu, sendAgain)),
    ];
    const task = menuTask([start, true], [send, true], [sendAgain, false]);
    expect(cardsLeft(turns, task)).toEqual([[], [], ["third"]]);
  });

  it("keeps the card of work that had finished before the send", () => {
    const turns = [
      turnOf(card("first", menu)),
      turnOf(card("second", menu, send)),
      turnOf(card("third", menu, sendAgain)),
    ];
    const task = menuTask([start, false], [send, true], [sendAgain, false]);
    expect(cardsLeft(turns, task)).toEqual([["first"], [], ["third"]]);
  });

  it("keeps a card with no later one drawn to take its place", () => {
    const task = menuTask([start, true], [send, false]);
    expect(cardsLeft([turnOf(card("first", menu))], task)).toEqual([["first"]]);
  });

  it("keeps a box's place for a task its later card in the same box stands for", () => {
    const turns = [
      turnOf(
        card("first", menu),
        card("prices", prices),
        card("second", menu, send),
      ),
    ];
    const task = menuTask([start, true], [send, false]);
    expect(cardsLeft(turns, task)).toEqual([["first", "prices", "second"]]);
  });

  it("keeps each turn's object from one read to the next", () => {
    const turns = [
      turnOf(card("first", menu)),
      turnOf(card("second", menu, send)),
    ];
    const cache = new WeakMap<Turn, Turn>();
    const read = () =>
      withoutMovedCards(turns, [menuTask([start, true], [send, false])], cache);
    const [moved, stays] = read();
    const again = read();
    expect(again[0]).toBe(moved);
    expect(again[1]).toBe(stays);
    expect(stays).toBe(turns[1]);
  });
});
