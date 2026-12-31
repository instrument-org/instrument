import { expect, it } from "vitest";

import { speechPieces } from "./speech";

it("breaks a long paragraph between sentences and pauses longer at its end", () => {
  const sentence = `The museum ${"really ".repeat(25)}opens at ten.`;
  expect(speechPieces("It opens at ten. Bring a ticket.")).toEqual([
    { pause: 0.45, text: "It opens at ten. Bring a ticket." },
  ]);
  expect(speechPieces([sentence, sentence, sentence].join(" "))).toEqual([
    { pause: 0.2, text: `${sentence} ${sentence}` },
    { pause: 0.45, text: sentence },
  ]);
});
