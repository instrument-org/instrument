import { expect, it } from "vitest";

import { parseBinaryPlist } from "./binary-plist";

/** What macOS's own `plutil` writes for a dictionary with a value of each kind. */
const WRITTEN_BY_MACOS =
  "YnBsaXN0MDDaAQIDBAUGBwgJCgsMDQ4PEBEiIyRVbWludXNTeWVzU2RheVhhY2NlbnRlZFVieXRlc1R0ZXh0VGxpc3RTYmlnUm5vVGhhbGYT//////////4JM0HIOp60AAAAbABDAHIA6gBwAGUAcwAgZeVnLAAg2D7dXkMBAgNfEB5sb25nZXIgdGhhbiBmaWZ0ZWVuIGNoYXJhY3RlcnOvEBASExQVFhcYGRobHB0eHyAhEAEQAhADEAQQBRAGEAcQCBAJEAoQCxAMEA0QDhAPEQEsEwAAAR9x+wTLCCM/4AAAAAAAAAgdIycrNDo/REhLUFlaY3yAobS2uLq8vsDCxMbIyszO0NLV3t8AAAAAAAABAQAAAAAAAAAlAAAAAAAAAAAAAAAAAAAA6A==";

it("reads a list macOS wrote, whatever its values are", () => {
  expect(parseBinaryPlist(Buffer.from(WRITTEN_BY_MACOS, "base64")))
    .toMatchInlineSnapshot(`
    {
      "accented": "Crêpes 日本 🥞",
      "big": 1234567890123,
      "bytes": Uint8Array [
        1,
        2,
        3,
      ],
      "day": 2026-10-06T14:30:00.000Z,
      "half": 0.5,
      "list": [
        1,
        2,
        3,
        4,
        5,
        6,
        7,
        8,
        9,
        10,
        11,
        12,
        13,
        14,
        15,
        300,
      ],
      "minus": -2,
      "no": false,
      "text": "longer than fifteen characters",
      "yes": true,
    }
  `);
});

it("refuses bytes that are something else or cut short", () => {
  const whole = Buffer.from(WRITTEN_BY_MACOS, "base64");
  expect(() => parseBinaryPlist(Buffer.from("<?xml version"))).toThrow(
    "Not a binary property list",
  );
  expect(() => parseBinaryPlist(whole.subarray(0, -20))).toThrow();
});
