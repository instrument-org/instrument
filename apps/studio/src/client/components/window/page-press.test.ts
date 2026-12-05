import { type WindowTab } from "@/client/atoms/window";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { isPageAsking, pagesToSwap, type PressFacts } from "./page-press";

vi.mock("@/client/rpc/client", () => {
  const live = (name: string) => ({
    experimental_liveOptions: () => ({ queryKey: [name] }),
  });
  return {
    rpcClient: {
      browser: {
        live: {
          certificateRequests: live("certificateRequests"),
          screenShares: live("screenShares"),
          signIns: live("signIns"),
        },
      },
    },
  };
});

const page = (url: string): WindowTab => ({
  group: "g1",
  id: StoreId.newTabId(),
  kind: "page",
  openedAt: 0,
  url,
});
const arriving = page("https://example.com/");
const leaving = page("https://example.org/");
const swapping: PressFacts = {
  arriving,
  isAsking: false,
  isBeneath: false,
  isEmulated: false,
  isSideUp: true,
  leaving,
};

describe("pagesToSwap", () => {
  it("swaps a page tab pressed from the page up on the side the slot is in", () => {
    expect(pagesToSwap(swapping)).toEqual({ arriving, leaving });
  });

  it.each<{ case: string; facts: Partial<PressFacts> }>([
    { case: "the side has no keyboard", facts: { isSideUp: false } },
    {
      case: "the window waits beneath a carried tab",
      facts: { isBeneath: true },
    },
    {
      case: "the pressed page is viewed as a device",
      facts: { isEmulated: true },
    },
    { case: "a sheet is over the pressed page", facts: { isAsking: true } },
    { case: "the sheets are not known yet", facts: { isAsking: undefined } },
    {
      case: "the pressed tab is no page",
      facts: {
        arriving: { group: "g1", href: "/g1/chats", id: "s1", kind: "screen" },
      },
    },
    {
      case: "the tab up is no page",
      facts: {
        leaving: { group: "g1", href: "/g1/chats", id: "s1", kind: "screen" },
      },
    },
    { case: "the pressed tab is the one up", facts: { leaving: arriving } },
    {
      case: "the pressed page is a file's",
      facts: { arriving: page("file:///tmp/a.html") },
    },
    {
      case: "the page up is a file's",
      facts: { leaving: page("file:///tmp/a.html") },
    },
  ])("leaves it to the render when $case", ({ facts }) => {
    expect(pagesToSwap({ ...swapping, ...facts })).toBeUndefined();
  });
});

describe("isPageAsking", () => {
  const target = browserTargetOf(arriving.id);
  const other = browserTargetOf(leaving.id);
  const cached = (lists: Readonly<Record<string, readonly unknown[]>>) => {
    const queries = new QueryClient();
    for (const [name, list] of Object.entries(lists)) {
      queries.setQueryData([name], list);
    }
    return queries;
  };

  it.each<{
    case: string;
    expected: boolean | undefined;
    lists: Record<string, { targetId: string }[]>;
  }>([
    {
      case: "a sign-in waits on it",
      expected: true,
      lists: {
        certificateRequests: [],
        screenShares: [],
        signIns: [{ targetId: target }],
      },
    },
    {
      case: "only another page asks",
      expected: false,
      lists: {
        certificateRequests: [{ targetId: other }],
        screenShares: [],
        signIns: [],
      },
    },
    {
      case: "a list was never read",
      expected: undefined,
      lists: { certificateRequests: [], signIns: [] },
    },
  ])("says $expected when $case", ({ expected, lists }) => {
    expect(isPageAsking(cached(lists), target)).toBe(expected);
  });
});
