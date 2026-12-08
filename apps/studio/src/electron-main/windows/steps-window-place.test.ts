import { describe, expect, it } from "vitest";

import {
  AWAY_FOR_MS,
  BESIDE_GAP,
  NO_WINDOW_WAIT_MS,
  placeBeside,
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
    const target = { height: 500, width: 700, x: -1200, y: 100 };
    expect(placeBeside(target, CARD, left).x).toBe(-1200 + 700 + BESIDE_GAP);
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
