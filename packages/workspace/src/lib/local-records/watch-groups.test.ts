import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { watchGroups } from "./watch-groups";

const watched = vi.hoisted(() => ({
  tell: (_event: string, _filename: string) => undefined as unknown,
}));

vi.mock("../watcher-worker/client", () => ({
  watch: (_dir: string, _options: unknown, listener: typeof watched.tell) => {
    watched.tell = listener;
    return { close: vi.fn(), on: vi.fn(), unref: vi.fn() };
  },
}));
vi.mock("../watched-folder-gone", () => ({ watchedFolderGone: () => false }));
vi.mock("./real-timers", () => ({
  realClearTimeout: clearTimeout,
  realSetTimeout: (run: () => void) => {
    queueMicrotask(run);
    return { unref: () => undefined };
  },
}));

const told: string[][] = [];
let stop: () => void;

beforeEach(() => {
  told.length = 0;
  stop = watchGroups("/chats", (groups) => told.push([...groups]), {
    makes: false,
    passesOver: (name) => name === "arriving.json",
  });
});
afterEach(() => {
  stop();
});

it("says nothing of a file it passes over", async () => {
  watched.tell("change", "one/arriving.json");
  watched.tell("change", "two\\arriving.json");
  await Promise.resolve();
  expect(told).toEqual([]);
  watched.tell("change", "one/log.jsonl");
  watched.tell("rename", "three");
  await Promise.resolve();
  expect(told).toEqual([["one", "three"]]);
});
