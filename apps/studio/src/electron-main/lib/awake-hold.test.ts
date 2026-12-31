import { type ChatId } from "@instrument-org/workspace/schemas";
import { expect, it, vi } from "vitest";

import { type KnownFacts } from "./agent-facts";
import { awakeHoldReader } from "./awake-hold";

/** The power-save blockers held now, by id, each with its type. */
const held = vi.hoisted(() => new Map<number, string>());
vi.mock("electron", () => {
  let nextBlocker = 1;
  return {
    powerSaveBlocker: {
      start: (type: string) => {
        const id = nextBlocker++;
        held.set(id, type);
        return id;
      },
      stop: (id: number) => {
        held.delete(id);
      },
    },
  };
});

const facts = (chats: string[], runs: string[] = []): KnownFacts => ({
  atWork: {
    chats: chats.map((id) => ({ id: id as ChatId, title: id })),
    pages: [],
  },
  schedules: {
    any: true,
    here: true,
    underWay: runs.map((chatId) => ({ chatId: chatId as ChatId })),
    waiting: [],
  },
});
const hears = (...told: Parameters<typeof facts>) => {
  awakeHoldReader.facts?.(facts(...told));
  return [...held.values()];
};

it("holds the system awake, and not its screen, while a chat works or a scheduled run is under way", () => {
  expect(hears([])).toEqual([]);
  expect(hears(["pricing"])).toEqual(["prevent-app-suspension"]);
  expect(hears(["pricing", "garden"])).toHaveLength(1);
  // The last chat settles, or stops to ask the person something.
  expect(hears([])).toEqual([]);

  // A scheduled run outlasts its chat's turn.
  expect(hears(["news"], ["news"])).toHaveLength(1);
  expect(hears([], ["news"])).toHaveLength(1);
  expect(hears([])).toEqual([]);

  hears(["garden"]);
  awakeHoldReader.ended?.(facts(["garden"]), {
    cutOff: true,
    pid: 4242,
    reason: "crashed",
    run: 1,
  });
  expect(held.size).toBe(0);
});

it("lets go of a chat long offline, its scheduled run included, until it is back", () => {
  const { atWork, schedules } = facts(["news"], ["news"]);
  awakeHoldReader.facts?.({
    atWork: {
      ...atWork,
      chats: atWork.chats.map((chat) => ({ ...chat, offline: true })),
    },
    schedules,
  });
  expect(held.size).toBe(0);
  expect(hears(["news"], ["news"])).toHaveLength(1);
  expect(hears([])).toEqual([]);
});
