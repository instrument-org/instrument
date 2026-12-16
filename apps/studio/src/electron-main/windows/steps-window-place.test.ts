import { describe, expect, it } from "vitest";

import {
  AWAY_FOR_MS,
  BESIDE_GAP,
  glideAt,
  isAnotherWindow,
  NO_WINDOW_WAIT_MS,
  placeBeside,
  placeWhereItIs,
  standOf,
} from "./steps-window-place";

const SCREEN = { height: 900, width: 1440, x: 0, y: 25 };
const CARD = { height: 200, width: 320 };

describe("placeBeside", () => {
  it("stands to the right of a window with room there, its tail toward the window", () => {
    const target = { height: 500, width: 700, x: 200, y: 100 };
    expect(placeBeside(target, CARD, SCREEN)).toEqual({
      tail: "left",
      x: 200 + 700 + BESIDE_GAP,
      y: 108,
    });
  });

  it("stands to the left when the window reaches the screen's right edge", () => {
    const target = { height: 500, width: 700, x: 700, y: 100 };
    expect(placeBeside(target, CARD, SCREEN)).toEqual({
      tail: "right",
      x: 700 - BESIDE_GAP - 320,
      y: 108,
    });
  });

  it("stands inside the window's bottom right corner, with no tail, when neither side has room", () => {
    const target = { height: 900, width: 1440, x: 0, y: 25 };
    const place = placeBeside(target, CARD, SCREEN);
    expect(place.tail).toBeNull();
    expect(place.x + CARD.width).toBeLessThan(target.x + target.width);
    expect(place.y + CARD.height).toBeLessThan(target.y + target.height);
  });

  it("stays on the screen beside a window that runs off its bottom", () => {
    const target = { height: 500, width: 700, x: 200, y: 850 };
    const place = placeBeside(target, CARD, SCREEN);
    expect(place.y + CARD.height).toBeLessThanOrEqual(SCREEN.y + SCREEN.height);
  });

  it("goes by the screen the window is on, a second one to the left included", () => {
    const left = { height: 900, width: 1440, x: -1440, y: 0 };
    // Its right edge is the first screen's left one, so there is no room past it.
    const target = { height: 500, width: 700, x: -800, y: 100 };
    expect(placeBeside(target, CARD, left).x).toBe(
      -800 - BESIDE_GAP - CARD.width,
    );
  });
});

describe("placeWhereItIs", () => {
  it("leaves a card with room under it where it is", () => {
    expect(placeWhereItIs({ x: 300, y: 400 }, CARD, SCREEN)).toEqual({
      tail: null,
      x: 300,
      y: 400,
    });
  });

  it("moves a card up when its foot would be off the screen", () => {
    const place = placeWhereItIs({ x: 300, y: 800 }, CARD, SCREEN);
    expect(place.y).toBeLessThan(800);
    expect(place.y + CARD.height).toBeLessThan(SCREEN.y + SCREEN.height);
  });
});

describe("isAnotherWindow", () => {
  const main = { height: 500, width: 700, x: 200, y: 100 };
  const settings = { height: 400, width: 600, x: 250, y: 150 };

  it.each([
    ["a window opened over the front one", [main], [settings, main], true],
    ["the front window closed", [settings, main], [main], true],
    ["the front window moved", [main], [{ ...main, x: 260 }], false],
    [
      "two windows in one place, as they were",
      [main, main],
      [main, main],
      false,
    ],
  ])("%s", (_name, was, now, expected) => {
    expect(isAnotherWindow(was, now)).toBe(expected);
  });
});

describe("glideAt", () => {
  const from = { height: 200, width: 348, x: 100, y: 100 };
  const to = { height: 120, width: 348, x: 500, y: 300 };

  it("starts where it was, ends where it is going, and passes halfway at the middle", () => {
    expect(glideAt(from, to, 0)).toMatchObject({ x: 100, y: 100 });
    expect(glideAt(from, to, 0.5)).toMatchObject({ x: 300, y: 200 });
    expect(glideAt(from, to, 1)).toEqual(to);
  });

  it("moves slowly out of the first place and into the second", () => {
    expect(glideAt(from, to, 0.1).x - from.x).toBeLessThan(10);
    expect(to.x - glideAt(from, to, 0.9).x).toBeLessThan(10);
  });

  it("is the size it will have the whole way", () => {
    expect(glideAt(from, to, 0.2)).toMatchObject({ height: 120, width: 348 });
  });
});

describe("standOf", () => {
  const window = { height: 500, width: 700, x: 200, y: 100 };
  const fresh = { seenRunning: false };

  it("stands beside the front window of the app in front", () => {
    const back = { height: 300, width: 400, x: 0, y: 0 };
    expect(
      standOf(
        { inFront: true, running: true, windows: [window, back] },
        fresh,
        0,
      ).stand,
    ).toEqual({ beside: window });
  });

  it("is away while another app is in front, and gone once that has lasted", () => {
    const app = { inFront: false, running: true, windows: [window] };
    const first = standOf(app, fresh, 1000);
    expect(first.stand).toBe("away");
    expect(standOf(app, first.following, 1000 + AWAY_FOR_MS).stand).toBe(
      "away",
    );
    expect(standOf(app, first.following, 1001 + AWAY_FOR_MS).stand).toBe(
      "gone",
    );
  });

  it("starts the away clock again each time the app comes back to the front", () => {
    const away = { inFront: false, running: true, windows: [window] };
    const front = { inFront: true, running: true, windows: [window] };
    const left = standOf(away, fresh, 0);
    const back = standOf(front, left.following, AWAY_FOR_MS - 1);
    expect(standOf(away, back.following, AWAY_FOR_MS + 1).stand).toBe("away");
  });

  it("waits out an app in front with no window yet, then stands alone", () => {
    const app = { inFront: true, running: true, windows: [] };
    const first = standOf(app, fresh, 0);
    expect(first.stand).toBe("wait");
    expect(standOf(app, first.following, NO_WINDOW_WAIT_MS).stand).toBe(
      "alone",
    );
  });

  it("is gone once an app it saw running has quit, and only then", () => {
    const quit = { inFront: false, running: false, windows: [] };
    expect(standOf(quit, fresh, 0).stand).toBe("away");
    expect(standOf(quit, { seenRunning: true }, 0).stand).toBe("gone");
  });
});
