import {
  type SessionMessageDataPart,
  StoreId,
} from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { editsLine, editsOf } from "./edits-going-along";

const partId = StoreId.newPartId();

const card = (
  fence: number,
  kind: SessionMessageDataPart.EditedMessage["kind"],
): SessionMessageDataPart.EditedMessage => ({
  body: "Hi Dana",
  card: { fence, partId },
  kind,
});

const tick = (item: string) => ({ checked: true, item, part: partId });

describe("editsLine", () => {
  it.each([
    [[card(0, "email")], [], "the email"],
    [[], [tick("One"), tick("Two")], "the checklist"],
    [
      [card(0, "email")],
      [tick("One"), tick("Two")],
      "the email and the checklist",
    ],
    [[card(0, "email"), card(1, "email")], [], "the email and 1 more"],
    [
      [card(0, "email"), card(1, "prompt")],
      [tick("One")],
      "the email and 2 more",
    ],
  ])("says what goes along (%#)", (cards, ticks, said) => {
    expect(editsLine(editsOf({ cards, ticks }))).toBe(
      `Includes your edits to ${said}`,
    );
  });
});
