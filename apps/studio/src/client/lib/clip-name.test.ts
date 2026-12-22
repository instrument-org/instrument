import { expect, it } from "vitest";

import { clipName } from "./clip-name";

it.each([
  ["Making the tree sale clip", "Tree sale clip"],
  ["Creating a clip of the harbor…", "Clip of the harbor"],
  // One that says something else names no clip.
  ["Filming the harbor", "harbor.mp4"],
  ["Making the ", "harbor.mp4"],
  [undefined, "harbor.mp4"],
])("%s", (explanation, name) => {
  expect(clipName({ explanation, otherwise: "harbor.mp4" })).toBe(name);
});
