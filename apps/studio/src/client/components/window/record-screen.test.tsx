import { ChatIdSchema } from "@instrument-org/workspace/client";
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type WindowAction } from "@/client/lib/actions";
import { SCREEN_SETTLE_MS, useRecordScreen } from "./screen-action";

const recorded = vi.hoisted(() => vi.fn<(action: unknown) => void>());
vi.mock(import("@/client/lib/actions"), () => ({
  recordWindowAction: recorded,
}));

const ID = ChatIdSchema.parse("2026-10-01-roofer");
const chat = (title: string): WindowAction => ({ id: ID, kind: "chat", title });
const ROOF = chat("Roof quotes");

type Seen = {
  action: null | WindowAction;
  besideId?: string;
  tabId: string;
};

const CHAT_TAB: Seen = { action: ROOF, besideId: "page", tabId: "chat" };
const PAGE_TAB: Seen = { action: null, besideId: "chat", tabId: "page" };

describe("useRecordScreen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    recorded.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, Seen[], WindowAction[]]>([
    [
      "one visit to a chat named while it is in front",
      [CHAT_TAB, { ...CHAT_TAB, action: chat("Quotes for the roof") }],
      [ROOF],
    ],
    [
      "one visit to a chat gone back to from the page across from it",
      [CHAT_TAB, PAGE_TAB, CHAT_TAB],
      [ROOF],
    ],
    [
      "a second visit to a chat another tab stood in the place of",
      [CHAT_TAB, PAGE_TAB, { ...PAGE_TAB, besideId: "other" }, CHAT_TAB],
      [ROOF, ROOF],
    ],
  ])("records %s", (_name, seen, expected) => {
    const useShown = ({ action, besideId, tabId }: Seen) => {
      useRecordScreen(action, { besideId, href: `/${tabId}`, tabId });
    };
    const [first, ...rest] = seen;
    if (!first) {
      throw new Error("A case shows at least one tab");
    }
    const { rerender } = renderHook(useShown, { initialProps: first });
    vi.advanceTimersByTime(SCREEN_SETTLE_MS);
    for (const next of rest) {
      rerender(next);
      vi.advanceTimersByTime(SCREEN_SETTLE_MS);
    }
    expect(recorded.mock.calls.map(([action]) => action)).toEqual(expected);
  });
});
