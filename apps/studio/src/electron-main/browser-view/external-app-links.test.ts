import { describe, expect, it } from "vitest";

import {
  agentUsedPageLast,
  forgetWindowInput,
  isPersonUse,
  lastWindowInputAt,
  mayOpenInAnotherApp,
  noteUserInput,
  noteWindowInput,
  USER_INPUT_WINDOW_MS,
} from "./external-app-links";

describe("handing a page's link to another app", () => {
  it.each([
    ["a click just now", "webview", 1000, 1500, true],
    [
      "a click at the window's edge",
      "webview",
      1000,
      1000 + USER_INPUT_WINDOW_MS,
      true,
    ],
    [
      "a click too long ago",
      "webview",
      1000,
      1001 + USER_INPUT_WINDOW_MS,
      false,
    ],
    ["no input ever", "webview", 0, 1000, false],
    ["a popup in a window of its own", "popup", 1000, 1500, false],
  ] as const)("%s: %s", (_case, role, userInputAt, now, allowed) => {
    expect(
      mayOpenInAnotherApp(
        { documentStartedAt: 0, entry: null, role, userInputAt },
        0,
        now,
      ),
    ).toBe(allowed);
  });

  // A link clicked in a chat opens a launch page that fires its app's link
  // as it loads, before anyone touches the page.
  it.each([
    ["a click in the window just now", "webview", 9000, 0, true, 9100, true],
    [
      "a click in the window too long ago",
      "webview",
      9999 - USER_INPUT_WINDOW_MS,
      0,
      true,
      9100,
      false,
    ],
    ["the window never used", "webview", 0, 0, true, 9100, false],
    ["an agent at work in the tab", "webview", 9000, 9500, true, 9100, false],
    [
      "an agent done with the tab",
      "webview",
      9000,
      9999 - USER_INPUT_WINDOW_MS,
      true,
      9100,
      true,
    ],
    ["a popup shown as a tab", "popup", 9000, 0, true, 9100, true],
    ["a page loaded before the click", "webview", 9000, 0, true, 8000, false],
    ["a tab not shown", "webview", 9000, 0, false, 9100, false],
  ] as const)(
    "%s",
    (
      _case,
      role,
      windowInputAt,
      lastAgentCommandAt,
      shown,
      documentStartedAt,
      allowed,
    ) => {
      expect(
        mayOpenInAnotherApp(
          {
            documentStartedAt,
            entry: { lastAgentCommandAt, shown },
            role,
            userInputAt: 0,
          },
          windowInputAt,
          10_000,
        ),
      ).toBe(allowed);
    },
  );

  it("refuses a contents with no record", () => {
    expect(mayOpenInAnotherApp(undefined, Date.now())).toBe(false);
  });
});

describe("recording a person's input in a window", () => {
  it.each([
    ["mouseDown", 500],
    ["rawKeyDown", 500],
    ["mouseMove", 0],
    ["mouseWheel", 0],
  ] as const)("%s records %s", (type, recorded) => {
    noteWindowInput(7, type, 500);
    expect(lastWindowInputAt(7)).toBe(recorded);
    forgetWindowInput(7);
  });

  it("answers 0 for a guest with no window", () => {
    expect(lastWindowInputAt(undefined)).toBe(0);
  });
});

describe("recording a person's input", () => {
  it.each([
    ["mouseDown", false, 500],
    ["rawKeyDown", false, 500],
    ["gestureTap", false, 500],
    ["mouseMove", false, 0],
    ["mouseWheel", false, 0],
    ["mouseDown", true, 0],
  ] as const)("%s, agent driving %s, records %s", (type, byAgent, recorded) => {
    const record = { userInputAt: 0 };
    noteUserInput(record, type, byAgent, 500);
    expect(record.userInputAt).toBe(recorded);
  });

  it("keeps the kind of input it counted", () => {
    const record: Parameters<typeof noteUserInput>[0] = { userInputAt: 0 };
    noteUserInput(record, "rawKeyDown", false, 500);
    noteUserInput(record, "mouseDown", true, 600);
    expect(record).toEqual({ userInputAt: 500, userInputType: "rawKeyDown" });
  });
});

describe("telling the person's use of a tab", () => {
  it.each([
    ["mouseDown", false, true],
    ["keyDown", false, true],
    ["gestureTap", false, true],
    ["mouseWheel", false, true],
    ["mouseMove", false, false],
    ["mouseDown", true, false],
    ["mouseWheel", true, false],
    ["keyDown", true, false],
  ] as const)("%s, agent driving %s, counts %s", (type, byAgent, counts) => {
    expect(isPersonUse(type, byAgent)).toBe(counts);
  });
});

describe("agentUsedPageLast", () => {
  it.each([
    ["an agent's click a second ago, no person ever", 9000, 0, false, true],
    [
      "an agent reading a page the person just clicked in",
      9900,
      9000,
      false,
      false,
    ],
    ["an agent at work since a person left the page", 9000, 1000, false, true],
    ["a person in a page an agent once used", 1000, 2000, false, false],
    ["a page no agent used", 0, 0, false, false],
    ["an agent's command since the person's click", 9900, 9000, true, true],
    ["the person's click since an agent's command", 9800, 9900, true, false],
  ])("%s", (_case, lastAgentCommandAt, userInputAt, guarded, byAgent) => {
    expect(
      agentUsedPageLast({ guarded, lastAgentCommandAt, userInputAt }, 10_000),
    ).toBe(byAgent);
  });
});
