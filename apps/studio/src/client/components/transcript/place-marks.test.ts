import { describe, expect, it } from "vitest";

import { placeMarks } from "./place-marks";

const mark = (key: string, ...names: string[]) => ({
  key,
  names: names.length > 0 ? names : [key],
});
const drawn = (placed: ReturnType<typeof placeMarks>) =>
  placed.marks.map((each) => each.mark.key);

describe("placeMarks", () => {
  const sites = ["a", "b", "c", "d", "e"].map((key) => mark(key));

  it("leaves out files before sites, naming all it leaves out", () => {
    const placed = placeMarks({
      files: [mark("pdf"), mark("image", "one.png", "two.png")],
      places: sites,
      unread: 0,
    });
    expect(drawn(placed)).toEqual(["a", "b", "c", "d", "e", "pdf"]);
    expect(placed.past).toEqual({
      narrow: ["e", "pdf", "one.png", "two.png"],
      wide: ["one.png", "two.png"],
    });
  });

  it("keeps a place for each site still being read, and counts nothing until then", () => {
    const files = [mark("pdf"), mark("xlsx")];
    const reading = placeMarks({ files, places: sites.slice(0, 4), unread: 1 });
    expect(drawn(reading)).toEqual(["a", "b", "c", "d", "pdf"]);
    expect(reading.marks.at(-1)?.at).toBe(5);
    expect(reading.past).toEqual({ narrow: [], wide: [] });
  });
});
