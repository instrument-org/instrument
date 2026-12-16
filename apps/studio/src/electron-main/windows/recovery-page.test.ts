import { describe, expect, it } from "vitest";

import { contentsOf, readAction, type RecoveryView } from "./recovery-page";

describe("readAction", () => {
  it.each([
    [
      "recovery:send-log?email=+dana%40example.com",
      { action: "send-log", email: "dana@example.com" },
    ],
    ["recovery:back?", { action: "back", email: undefined }],
    ["recovery:format-disk?email=", undefined],
    ["https://example.com/?email=a", undefined],
  ])("%s", (address, asked) => {
    expect(readAction(address)).toEqual(asked);
  });
});

it("shows what was typed, the log and the feed's version as text, never as markup", () => {
  const view = {
    buttons: [],
    card: {
      email: '"><img src=x>',
      isLogShown: true,
      isSaved: false,
      log: "failed: <script>",
      state: "asking",
    },
    line: "<b>3.2.1</b> is ready",
    title: "Update",
  } satisfies RecoveryView;

  const contents = contentsOf(view, "");

  expect(contents).not.toMatch(/<(?:img|script|b)[ >]/);
  expect(contents).toContain("failed: &lt;script&gt;");
});
