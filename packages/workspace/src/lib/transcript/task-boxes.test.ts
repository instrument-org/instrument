import { describe, expect, it } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { taskBoxesOf, type TaskRow } from "./task-boxes";
import { type TurnRow } from "./turns-of";

const task = (sessionId?: StoreId.Session, from?: StoreId.Message): TaskRow => {
  const step = StoreId.newPartId();
  return {
    ...(from && { from }),
    id: step,
    kind: "task",
    ...(sessionId && { sessionId }),
    startedAt: new Date("2026-11-08T09:00:00Z"),
    step,
  };
};

const between = (): TurnRow => ({
  id: StoreId.newPartId(),
  kind: "videos",
  videos: [],
});

describe("taskBoxesOf", () => {
  it("boxes tasks that follow one another, one still starting among them", () => {
    const rows = [task(StoreId.newSessionId()), task()];
    expect(taskBoxesOf(rows)).toEqual([
      {
        id: rows[0]?.id,
        rowIds: new Set(rows.map((row) => row.id)),
        tasks: rows,
      },
    ]);
  });

  it("ends a box at anything drawn between, and leaves a task alone its card", () => {
    const [a, b, c] = [1, 2, 3].map(() => task(StoreId.newSessionId()));
    if (!a || !b || !c) {
      throw new Error("three tasks");
    }
    expect(taskBoxesOf([a, b, between(), c]).map((box) => box.tasks)).toEqual([
      [a, b],
    ]);
  });

  it("counts a task sent more work once, by its newest row", () => {
    const again = StoreId.newSessionId();
    const first = task(again);
    const sent = task(again, StoreId.newMessageId());
    expect(taskBoxesOf([first, sent])).toEqual([]);
    const other = task(StoreId.newSessionId());
    const [box] = taskBoxesOf([first, other, sent]);
    expect(box?.tasks).toEqual([sent, other]);
    expect(box?.rowIds).toEqual(new Set([first.id, other.id, sent.id]));
  });
});
