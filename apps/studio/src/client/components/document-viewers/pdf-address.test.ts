import { expect, it } from "vitest";

import { addressOf } from "./pdf-address";

it.each([
  ["https://example.com/a", "https://example.com/a"],
  ["mailto:sam@example.com", "mailto:sam@example.com"],
  ["www.example.com", "http://www.example.com"],
  ["javascript:alert(1)", undefined],
  ["file:///etc/hosts", undefined],
])("%s", (uri, expected) => {
  expect(addressOf(uri)).toBe(expected);
});
