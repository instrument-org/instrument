// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { NO_FAVORITE_CHANGES } from "@/shared/favorite-places";
import { type QueryKey } from "@tanstack/react-query";
import {
  type HeldLanding,
  type TabCarryView,
  TabIdSchema,
} from "@/shared/tabs";
import { getDefaultStore } from "jotai";
import { beforeEach, expect, it, vi } from "vitest";

import { runWindowCommand } from "../use-window-commands";
import { windowTabsAtom } from "../window-tabs";
import { currentDrag } from "./session";

/** What main says of a drag from another window, as a test feeds it, and what this window answers. */
const main = vi.hoisted(() => {
  const queued: unknown[] = [];
  let wake: (() => void) | undefined;
  return {
    answers: [] as unknown[],
    push(...views: unknown[]) {
      queued.push(...views);
      wake?.();
    },
    async *read() {
      for (;;) {
        const next = queued.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
  };
});

// The real client, but for the two calls a drag from another window goes over.
vi.mock("@/client/rpc/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/client/rpc/client")>();
  const over = <T extends object>(target: T, own: Record<string, unknown>): T =>
    new Proxy(target, {
      get: (of, key, receiver) =>
        typeof key === "string" && key in own
          ? own[key]
          : Reflect.get(of, key, receiver),
    });
  const routes = real.rpcClient.window;
  return {
    ...real,
    rpcClient: over(real.rpcClient, {
      window: over(routes, {
        events: over(routes.events, {
          tabCarry: { call: () => Promise.resolve(main.read()) },
        }),
        placeGroupTabCarry: {
          call: ({ landing }: { landing: unknown }) => {
            main.answers.push(landing);
            return Promise.resolve();
          },
        },
      }),
    }),
  };
});

const tell = (...views: TabCarryView[]) => {
  main.push(...views);
};
const lastAnswer = () => main.answers.at(-1) as HeldLanding | null | undefined;

const BOOKMARK = {
  bookmark: "b1",
  id: "tab_held",
  kind: "link",
  title: "Release notes",
  url: "instrument://screen/release-notes",
} as const;

/** A bookmark another window holds over a point of this one. */
const bookmarkAt = ({ x, y }: { x: number; y: number }): TabCarryView => ({
  clientX: x,
  clientY: y,
  kind: "incoming",
  link: BOOKMARK,
  pointInTab: 10,
  tab: { id: TabIdSchema.parse(BOOKMARK.id), pathname: "" },
});

const boundsOf = (selector: string) => {
  const element = document.querySelector(selector);
  if (!element) {
    throw new Error(`Nothing is drawn at ${selector}`);
  }
  return element.getBoundingClientRect();
};
const heldTab = () =>
  getDefaultStore()
    .get(windowTabsAtom)
    .tabs.find((tab) => tab.id === BOOKMARK.id);

beforeEach(() => {
  main.answers.length = 0;
});

it("opens a bookmark another window let go over this one's page, saying so on the way", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  const page = boundsOf("[data-group-up] [data-side-page]");
  tell(bookmarkAt({ x: page.x + page.width / 2, y: page.y + 200 }));
  await expect.poll(lastAnswer).toEqual({ kind: "here" });
  await expect
    .poll(() => document.querySelector("[data-held-line]")?.textContent)
    .toBe("Open in a new tab");
  expect(heldTab()).toBeUndefined();

  // Main sends both at once.
  tell({ kind: "letGo" }, { kind: "row" });
  await expect.poll(heldTab).toBeDefined();
  await expect.poll(currentDrag).toBeUndefined();
});

it("grows nothing into a page's edge when what another window holds there leaves", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  const page = boundsOf("[data-group-up] [data-side-page]");
  tell(bookmarkAt({ x: page.right - 10, y: page.y + page.height / 2 }));
  await expect
    .poll(() => document.querySelector("[data-side-slot]"))
    .not.toBeNull();
  tell({ kind: "row" });
  await expect.poll(currentDrag).toBeUndefined();
  expect(document.querySelector("[data-growing]")).toBeNull();
});

it("lands another window's tab on the bookmarks here, and hands it to main anywhere else", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/apps");
  await settled();
  const { tabs } = getDefaultStore().get(windowTabsAtom);
  const tab = tabs.find(
    (each) => each.kind === "screen" && each.href === "/apps",
  );
  if (!tab) {
    throw new Error("The apps are a tab");
  }
  runWindowCommand("newChat");
  await settled();
  const tabAt = (x: number, y: number): TabCarryView => ({
    clientX: x,
    clientY: y,
    kind: "incoming",
    pointInTab: 10,
    tab: { id: TabIdSchema.parse(tab.id), pathname: "" },
  });
  const toolbar = '[role=toolbar][aria-label="Bookmarks"]';
  // Untyped, so the preferences the window reads here can stand for them all.
  const preferences: QueryKey =
    rpcClient.preferences.live.get.experimental_liveKey();
  sharedQueryClient.setQueryData(preferences, {
    favoriteChanges: NO_FAVORITE_CHANGES,
    showBookmarksBar: true,
  });
  // The web's start always has the bar over it.
  window.__studioDrive?.goto("/browser");
  await expect.poll(() => document.querySelector(toolbar)).not.toBeNull();
  const bar = boundsOf(toolbar);
  tell(tabAt(bar.right - 200, bar.y + bar.height / 2));
  await expect.poll(lastAnswer).toEqual({ kind: "here" });

  const page = boundsOf("[data-group-up] [data-side-page]");
  tell(tabAt(page.right - 10, page.y + page.height / 2));
  await expect.poll(lastAnswer).toEqual({ kind: "side", side: 1, split: true });
  tell({ kind: "row" });
  await expect.poll(currentDrag).toBeUndefined();
});
