import { splitTabGroups } from "@/client/components/window/tab-members";
import { WINDOW_TABS_KEY } from "@/shared/kept-state";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/electron";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/electron-main/browser-view/manager", () => ({}));
vi.mock("./kept-state", () => ({}));

const { guestsToEnd, keptTabIds, NO_TAB_GUESTS } = await import("./tab-guests");

const open = StoreId.TabSchema.parse("tab_01M3G55N35541T2M6SWPS72GMF");
const closed = StoreId.TabSchema.parse("tab_01M3G55N35541T2M6SWPS72GMG");
const visited = StoreId.TabSchema.parse("tab_01M3G55N35541T2M6SWPS72GMH");
const hosted = StoreId.TabSchema.parse("tab_01M3G55N35541T2M6SWPS72GMJ");

const PREFIX = `${WINDOW_TABS_KEY}/`;

describe("keptTabIds", () => {
  it("names each kept tab and the visits back and forward in its history, a window's own pages read apart from the groups", () => {
    const groups = splitTabGroups({
      activeByGroup: { "group:a": open },
      tabs: [
        {
          future: [{ href: "/files", kind: "screen", visitId: "screen-2" }],
          group: "group:a",
          id: open,
          kind: "page",
          openedAt: 0,
          past: [{ kind: "page", openedAt: 0, visitId: visited }],
        },
      ],
    });
    const own = splitTabGroups({
      activeByGroup: { "page:screen-1": hosted },
      tabs: [{ group: "page:screen-1", id: hosted, kind: "page", openedAt: 0 }],
    });
    const { steps, up } = keptTabIds([
      {
        file: "groups",
        keys: Object.fromEntries(
          [...groups].map(([member, value]) => [PREFIX + member, value]),
        ),
      },
      {
        file: "window",
        keys: Object.fromEntries(
          [...own].map(([member, value]) => [PREFIX + member, value]),
        ),
      },
    ]);
    expect([...up].toSorted()).toEqual([open, hosted].toSorted());
    expect([...steps].toSorted()).toEqual(["screen-2", visited].toSorted());
  });
});

describe("guestsToEnd", () => {
  it("ends the live guest of a tab that went, and keeps the rest", () => {
    const first = guestsToEnd({
      held: new Set([open, closed, visited]),
      live: new Set([
        browserTargetOf(open),
        browserTargetOf(closed),
        browserTargetOf(visited),
      ]),
      memo: NO_TAB_GUESTS,
    });
    expect(first.end).toEqual([]);
    expect(
      guestsToEnd({
        held: new Set([open, visited]),
        live: new Set([
          browserTargetOf(open),
          browserTargetOf(closed),
          browserTargetOf(visited),
        ]),
        memo: first.memo,
      }).end,
    ).toEqual([closed]);
  });

  it("leaves a guest no tab has held yet: an agent's page that has not gone anywhere", () => {
    expect(
      guestsToEnd({
        held: new Set([open]),
        live: new Set([browserTargetOf(open), browserTargetOf(closed)]),
        memo: NO_TAB_GUESTS,
      }).end,
    ).toEqual([]);
  });

  it("ends a guest that comes up after its tab was opened and closed", () => {
    const opened = guestsToEnd({
      held: new Set([closed]),
      live: new Set(),
      memo: NO_TAB_GUESTS,
    });
    const gone = guestsToEnd({
      held: new Set(),
      live: new Set(),
      memo: opened.memo,
    });
    expect(gone.end).toEqual([]);
    expect(
      guestsToEnd({
        held: new Set(),
        live: new Set([browserTargetOf(closed)]),
        memo: gone.memo,
      }).end,
    ).toEqual([closed]);
  });

  it("keeps the guest of a tab kept again, as a step forward back onto its page", () => {
    const opened = guestsToEnd({
      held: new Set([closed]),
      live: new Set([browserTargetOf(closed)]),
      memo: NO_TAB_GUESTS,
    });
    const gone = guestsToEnd({
      held: new Set(),
      live: new Set(),
      memo: opened.memo,
    });
    expect(
      guestsToEnd({
        held: new Set([closed]),
        live: new Set([browserTargetOf(closed)]),
        memo: gone.memo,
      }).end,
    ).toEqual([]);
  });
});
