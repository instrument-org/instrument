import { describe, expect, it } from "vitest";

import {
  closeSetUpLine,
  NO_TURNS,
  pressSetUpLine,
  type SetUpLineTurns,
  showSetUpLine,
} from "./set-up-line-turns";

const DAY = 24 * 60 * 60 * 1000;
const START = new Date(2026, 0, 5, 12).getTime();
const READY = ["slack", "notion", "linear", "figma", "asana"];

/** New tabs opened one after another at `now`: what each names, and the record after. */
function newTabs(
  count: number,
  { now = START, ready = READY, turns = NO_TURNS } = {},
) {
  const named: string[] = [];
  let after: SetUpLineTurns = turns;
  for (let tab = 0; tab < count; tab++) {
    const shown = showSetUpLine(after, { held: [], now, ready });
    named.push(shown.names.join(" "));
    after = shown.turns;
  }
  return { named, turns: after };
}

/** One new tab on each of `count` days from the first. */
function days(count: number, ready = READY) {
  let turns: SetUpLineTurns = NO_TURNS;
  for (let day = 0; day < count; day++) {
    ({ turns } = newTabs(1, { now: START + day * DAY, ready, turns }));
  }
  return turns;
}

describe("showSetUpLine", () => {
  it("names the next two in each new tab, around again once all are named", () => {
    expect(newTabs(4).named).toEqual([
      "slack notion",
      "linear figma",
      "asana slack",
      "notion linear",
    ]);
  });

  it("names a service that turns up later before going around again", () => {
    const { turns } = newTabs(3);
    expect(newTabs(1, { ready: [...READY, "zoom"], turns }).named).toEqual([
      "zoom notion",
    ]);
  });

  it("keeps what a tab names, less one set up since, until none is left", () => {
    const { turns } = newTabs(1);
    const show = (ready: string[]) =>
      showSetUpLine(turns, { held: ["slack", "notion"], now: START, ready })
        .names;
    expect(show(READY)).toEqual(["slack", "notion"]);
    expect(show(["notion", "linear"])).toEqual(["notion"]);
    expect(show(["linear", "figma"])).toEqual(["linear", "figma"]);
  });

  it("is put away for 30 days on the day after five with no press, then starts again", () => {
    const sixth = START + 5 * DAY;
    const { named, turns } = newTabs(2, { now: sixth, turns: days(5) });
    expect(named).toEqual(["", ""]);
    expect(newTabs(1, { now: sixth + 29 * DAY, turns }).named).toEqual([""]);
    expect(newTabs(1, { now: sixth + 30 * DAY, turns }).named).toEqual([
      "slack notion",
    ]);
  });

  it("stays past five days while a service is yet to be named", () => {
    const many = Array.from({ length: 12 }, (_, at) => `app-${at}`);
    expect(
      newTabs(1, { now: START + 5 * DAY, ready: many, turns: days(5, many) })
        .named,
    ).toEqual(["app-10 app-11"]);
  });

  it("counts its days again from a press", () => {
    const turns = pressSetUpLine(days(5));
    expect(newTabs(1, { now: START + 5 * DAY, turns }).named).toEqual([
      "slack notion",
    ]);
  });
});

describe("closeSetUpLine", () => {
  it("hides the line for 30 days and goes on from where it was, then for 90", () => {
    const once = closeSetUpLine(newTabs(1).turns, START);
    expect(newTabs(1, { now: START + 29 * DAY, turns: once }).named).toEqual([
      "",
    ]);
    const back = START + 30 * DAY;
    expect(newTabs(1, { now: back, turns: once }).named).toEqual([
      "linear figma",
    ]);
    const again = closeSetUpLine(once, back);
    expect(newTabs(1, { now: back + 89 * DAY, turns: again }).named).toEqual([
      "",
    ]);
    expect(newTabs(1, { now: back + 90 * DAY, turns: again }).named).toEqual([
      "linear figma",
    ]);
  });
});
