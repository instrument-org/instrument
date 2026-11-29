import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { mediaMarkOf } from "./page-media-mark";

const a = browserTargetOf(StoreId.newTabId());
const b = browserTargetOf(StoreId.newTabId());

describe("mediaMarkOf", () => {
  it.each([
    ["nothing plays", [], undefined],
    [
      "a page of another group plays",
      [{ pictureInPicture: false, sound: "playing", targetId: b }],
      undefined,
    ],
    [
      "a muted page",
      [{ pictureInPicture: false, sound: "muted", targetId: a }],
      "muted",
    ],
    [
      "sound heard over sound muted",
      [
        { pictureInPicture: false, sound: "muted", targetId: a },
        { pictureInPicture: false, sound: "playing", targetId: a },
      ],
      "playing",
    ],
    [
      "a floating video over sound",
      [{ pictureInPicture: true, sound: "playing", targetId: a }],
      "pictureInPicture",
    ],
  ] as const)("%s", (_case, media, expected) => {
    expect(mediaMarkOf(media, [a])).toBe(expected);
  });
});
