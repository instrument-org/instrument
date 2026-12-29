import { expect, it } from "vitest";

import { offerFilingTurnsDown } from "./project-offer";

// The second id an earlier build gave Travel's folder, read as Travel.
const readAs = (id: string) => (id === "travel-2" ? "travel" : id);

it.each([
  ["under another project than its well's", "garden", ["travel"], "travel"],
  ["under none, in a well", null, ["travel"], "travel"],
  ["under its well's project", "travel", ["travel"], undefined],
  [
    "under its well's project by a folded-in id",
    "travel-2",
    ["travel"],
    undefined,
  ],
  ["in no well", "garden", [], undefined],
])("a chat filed %s", (_, filedUnder, wells, turnedDown) => {
  expect(offerFilingTurnsDown({ filedUnder, readAs, wells })).toBe(turnedDown);
});
