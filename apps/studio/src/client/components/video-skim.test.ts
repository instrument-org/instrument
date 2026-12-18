import { describe, expect, it } from "vitest";

import { formatVideoTime, skimTime, storyboardCrop } from "./video-skim";

describe("skimTime", () => {
  it.each([
    ["the left edge is the start", 0, 0],
    ["a quarter across is a quarter in", 100, 15],
    ["the right edge is the end", 400, 60],
    ["past the left edge stays at the start", -20, 0],
    ["past the right edge stays at the end", 430, 60],
  ])("%s", (_, across, time) => {
    expect(skimTime({ across, duration: 60, width: 400 })).toBe(time);
  });

  it.each([
    ["an unknown length", Number.NaN, 400],
    ["a frame with no width", 60, 0],
  ])("is the start for %s", (_, duration, width) => {
    expect(skimTime({ across: 100, duration, width })).toBe(0);
  });
});

describe("storyboardCrop", () => {
  // 30 frames, 2s apart, ten to a row of 160×90.
  const storyboard = {
    columns: 10,
    count: 30,
    frameHeight: 90,
    frameWidth: 160,
    interval: 2,
    rows: 3,
  };

  it("shows the frame of the step the moment is in, scaled to the box", () => {
    // 25s is frame 12: the second row's third tile, at twice its size.
    expect(storyboardCrop(storyboard, 25, { height: 180, width: 320 }))
      .toMatchInlineSnapshot(`
        {
          "backgroundPosition": "-640px -180px",
          "backgroundSize": "3200px 540px",
        }
      `);
  });

  it("covers a box of another shape, centered", () => {
    // A square box takes the frame at its height and cuts its sides.
    expect(storyboardCrop(storyboard, 0, { height: 180, width: 180 }))
      .toMatchInlineSnapshot(`
        {
          "backgroundPosition": "-70px 0px",
          "backgroundSize": "3200px 540px",
        }
      `);
  });

  it("keeps to the last frame at the very end", () => {
    expect(
      storyboardCrop(storyboard, 60, { height: 90, width: 160 })
        .backgroundPosition,
    ).toBe("-1440px -180px");
  });
});

describe("formatVideoTime", () => {
  it.each([
    [8.7, "0:08"],
    [65, "1:05"],
    [3723, "1:02:03"],
  ])("%s seconds reads %s", (seconds, text) => {
    expect(formatVideoTime(seconds)).toBe(text);
  });
});
