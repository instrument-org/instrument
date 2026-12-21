import { describe, expect, it } from "vitest";

import { createBusyPageWatch } from "./busy-page-watch";

const MINUTE = 60_000;

/**
 * Plays reads a minute apart of one page alone in process 7, each the
 * percent of a core it used over that minute, and returns whether the page
 * was busy after each. The first read only starts the count.
 */
function play(percents: number[]) {
  const watch = createBusyPageWatch();
  const pages = new Map([[7, [1]]]);
  let cpuSeconds = 100;
  watch.observe([{ cpuSeconds, percent: 0, pid: 7 }], pages, 0);
  return percents.map((percent, index) => {
    cpuSeconds += (percent / 100) * 60;
    return watch
      .observe(
        [{ cpuSeconds, percent: 0, pid: 7 }],
        pages,
        (index + 1) * MINUTE,
      )
      .has(1);
  });
}

describe("createBusyPageWatch", () => {
  it("marks a page after two minutes at 80% of a core or more, and not after one", () => {
    expect(play([95, 80, 100])).toEqual([false, true, true]);
  });

  it("never marks a page that stays just under the line", () => {
    expect(play([79, 79, 79, 79])).toEqual([false, false, false, false]);
  });

  it("drops the mark after one read under the line, and counts again from there", () => {
    expect(play([90, 90, 40, 90, 90])).toEqual([
      false,
      true,
      false,
      false,
      true,
    ]);
  });

  it("reads the whole minute from CPU time, so a short percent read in between does not count", () => {
    const watch = createBusyPageWatch();
    const pages = new Map([[7, [1]]]);
    // Electron's own percent says 100 each time (a spike just before the
    // read), while the CPU time says 5 seconds a minute.
    for (const minute of [0, 1, 2, 3]) {
      const busy = watch.observe(
        [{ cpuSeconds: minute * 5, percent: 100, pid: 7 }],
        pages,
        minute * MINUTE,
      );
      expect(busy.size).toBe(0);
    }
  });

  it("marks no page of a process that draws several", () => {
    const watch = createBusyPageWatch();
    const pages = new Map([[7, [1, 2]]]);
    const busy = [0, 1, 2, 3].map((minute) =>
      watch.observe(
        [{ cpuSeconds: minute * 60, percent: 0, pid: 7 }],
        pages,
        minute * MINUTE,
      ),
    );
    expect(busy.map((each) => each.size)).toEqual([0, 0, 0, 0]);
  });

  it("starts a page over once its process stops drawing it alone or it is forgotten", () => {
    const watch = createBusyPageWatch();
    const alone = new Map([[7, [1]]]);
    const shared = new Map([[7, [1, 2]]]);
    const read = (minute: number, pages: Map<number, number[]>) =>
      watch
        .observe(
          [{ cpuSeconds: minute * 60, percent: 0, pid: 7 }],
          pages,
          minute * MINUTE,
        )
        .has(1);
    expect([
      read(0, alone),
      read(1, alone),
      read(2, shared),
      read(3, alone),
    ]).toEqual([false, false, false, false]);
    expect(read(4, alone)).toBe(true);
    watch.forget(1);
    expect(read(5, alone)).toBe(false);
  });
});
