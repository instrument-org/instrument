import { describe, expect, it } from "vitest";

import { joinReadings, joinText } from "./join-pieces";

/** Words a tenth of a second apart, starting at `from` seconds. */
const said = (from: number, words: string) =>
  words.split(" ").map((text, index) => ({
    start: Math.round((from + index / 10) * 16_000),
    text,
  }));

const text = (words: { text: string }[]) =>
  words.map((word) => word.text).join(" ");

describe("joinReadings", () => {
  it("changes over at a word both heard, with the capital it had after what comes before it", () => {
    const before = said(0, "we ship on Friday. If");
    const after = said(0.22, "On Friday if the build passes");
    expect(text(joinReadings(before, after, 0.25 * 16_000))).toBe(
      "we ship on Friday if the build passes",
    );
    const ended = said(0, "all outside. My neighbor");
    const inside = said(0.2, "my neighbor, who offered");
    expect(text(joinReadings(ended, inside, 0.2 * 16_000))).toBe(
      "all outside. My neighbor, who offered",
    );
  });

  it("changes over at the cut when the two heard nothing alike", () => {
    const before = said(0, "one two three");
    const after = said(0.1, "too tree four");
    expect(text(joinReadings(before, after, 0.15 * 16_000))).toBe(
      "one two tree four",
    );
  });

  it("does not take a word said again later for the same one", () => {
    const before = said(0, "no no");
    const after = said(1, "no more");
    expect(text(joinReadings(before, after, 0.5 * 16_000))).toBe(
      "no no no more",
    );
  });
});

it("joins Japanese without spaces, and keeps them beside other scripts", () => {
  const joined = (...texts: string[]) =>
    joinText(texts.map((each) => ({ start: 0, text: each })));
  expect(joined("明日は休みです。", "また来週。")).toBe(
    "明日は休みです。また来週。",
  );
  expect(joined("会議は", "Zoom", "です")).toBe("会議は Zoom です");
  expect(joined("कल मिलते हैं।", "धन्यवाद")).toBe("कल मिलते हैं। धन्यवाद");
});
