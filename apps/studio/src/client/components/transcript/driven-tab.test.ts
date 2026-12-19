import { type WindowTab } from "@/shared/window/window-tab";
import { describe, expect, it } from "vitest";

import { drivenTabOf, isPageCardAway } from "./driven-tab";

const page = (id: string, group: string): WindowTab => ({
  group,
  id,
  kind: "page",
  openedAt: 0,
  url: "https://example.com/",
});

describe("drivenTabOf", () => {
  it("finds the page the session acted in, whatever group holds it", () => {
    const tabs: WindowTab[] = [
      {
        group: "group:a",
        href: "/chats/chat-1",
        id: "chat-tab",
        kind: "screen",
      },
      page("p1", "group:a"),
    ];
    expect(drivenTabOf(tabs, (tab) => (tab.id === "p1" ? 5 : 0))?.id).toBe(
      "p1",
    );
  });

  it("keeps the original page after its group is duplicated", () => {
    // The copy is a tab of its own, in a group of its own, that no session has acted in.
    const tabs: WindowTab[] = [
      page("p1", "group:a"),
      page("p1-copy", "group:b"),
    ];
    const lastAt: Record<string, number> = { p1: 7 };
    expect(drivenTabOf(tabs, (tab) => lastAt[tab.id] ?? 0)?.id).toBe("p1");
  });

  it("follows the session to the tab it acted in last", () => {
    const tabs = [page("p1", "group:a"), page("p2", "group:b")];
    const lastAt: Record<string, number> = { p1: 3, p2: 9 };
    expect(drivenTabOf(tabs, (tab) => lastAt[tab.id] ?? 0)?.id).toBe("p2");
  });

  it("finds none before the session has acted in a page", () => {
    expect(drivenTabOf([page("p1", "group:a")], () => 0)).toBeUndefined();
  });
});

describe("isPageCardAway", () => {
  it.each([
    { away: true, beside: "p1", name: "the page is up beside it" },
    { away: false, beside: "p2", name: "another tab is up" },
    { away: false, beside: undefined, name: "nothing is beside it" },
    {
      away: true,
      beside: "p2",
      name: "a later command went to a tab since closed, or is on its way",
      since: 6,
    },
    { at: 0, away: true, beside: "p2", name: "no open tab was driven" },
  ])("$away when $name", ({ at = 5, away, beside, since = 3 }) => {
    expect(
      isPageCardAway({
        beside,
        driven: at === 0 ? undefined : { at, id: "p1" },
        since,
      }),
    ).toBe(away);
  });
});
