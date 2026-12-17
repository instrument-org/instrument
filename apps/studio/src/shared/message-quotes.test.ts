import { expect, it } from "vitest";

import {
  joinQuotes,
  type MessagePart,
  quotesOf,
  splitQuotes,
} from "./message-quotes";

it.each<MessagePart[]>([
  [{ words: "Hello" }],
  [{ quote: "One." }, { words: "Why?" }],
  [
    { quote: "One." },
    { quote: "Two.\n\nThree." },
    { words: "Why?\n\n> typed\nlater" },
  ],
  [{ quote: "One." }, { words: "Yes." }, { quote: "Two." }, { words: "No." }],
  [{ words: "First." }, { quote: "One." }, { words: "Why?" }],
  [{ quote: "One." }, { words: "Kept\n\n" }, { quote: "Two." }, { words: "" }],
])("reads back %j", (...parts) => {
  const read = splitQuotes(joinQuotes(parts));
  const last = parts.at(-1);
  // An empty line after the last quote reads back as nothing after it.
  expect(read).toEqual(
    last && "words" in last && last.words === "" ? parts.slice(0, -1) : parts,
  );
});

it("leaves out words that are only the line between two quotes", () => {
  expect(
    joinQuotes([
      { quote: "One." },
      { words: "" },
      { quote: "Two." },
      { words: "" },
    ]),
  ).toBe("> One.\n\n> Two.\n\n");
});

it.each(["> one\nright under", "Hi\n> tight", ">", "> ", ">tight"])(
  "leaves %j as words",
  (text) => {
    expect(splitQuotes(text)).toEqual([{ words: text }]);
  },
);

it("reads a quote sent with nothing after it", () => {
  expect(splitQuotes("> One.")).toEqual([{ quote: "One." }]);
});

it("reads every quote, not only the ones at the top", () => {
  expect(quotesOf("Hi\n\n> later\n\nok")).toEqual(["later"]);
});
