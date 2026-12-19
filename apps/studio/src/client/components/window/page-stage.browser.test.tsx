// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { AppWindow } from "@/client/components/window/app-window";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { StoreId } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";

import { type BesideAsk } from "@/shared/window/beside-chat";
import { groupLayoutOf } from "@/shared/window/tab-model";
import { runWindowCommand } from "./use-window-commands";
import { pagePlacementAtom } from "./page-placement";
import { tabsChangeAtom, windowTabsAtom } from "./window-tabs";

const store = getDefaultStore();

/** The chat's tab, after going to a chat. */
function chatTabId() {
  const chatTab = store
    .get(windowTabsAtom)
    .tabs.find((tab) => tab.kind === "screen" && tab.href.includes("a-chat"));
  if (!chatTab) {
    throw new TypeError("no chat tab");
  }
  return chatTab.id;
}

/** A page opened beside the chat: by a click in the chat, or by its agent, which leaves the keyboard where it is. */
function openPageBesideChat(
  chatTab: string,
  url: string,
  by: "agent" | "click",
) {
  const ask: BesideAsk =
    by === "click"
      ? { chatTab, gesture: "click" }
      : { agent: "front", chatTab };
  store.set(tabsChangeAtom, {
    args: [
      {
        ask,
        id: StoreId.newTabId(),
        openedAt: Date.now(),
        url,
      },
    ],
    op: "openPageBesideChat",
  });
}

const pageSide = () =>
  document.querySelector<HTMLElement>('[data-group-up] [data-side-page="1"]');

/**
 * Where the page side's page is drawn: whether the window's stage stands in
 * the side, and whether the side's own page panel, whose slot the page lies
 * over, is inside the side.
 */
function pageSideDrawn() {
  const side = pageSide();
  const stage = store.get(pagePlacementAtom).stage;
  const panel = [
    ...(side?.querySelectorAll<HTMLElement>("[data-find-surface]") ?? []),
  ].find((each) => !stage.contains(each));
  if (!side || !panel) {
    return undefined;
  }
  const sideBox = side.getBoundingClientRect();
  const panelBox = panel.getBoundingClientRect();
  return {
    hasStage: side.contains(stage),
    panelInSide:
      panelBox.height > 0 &&
      panelBox.top >= sideBox.top &&
      panelBox.bottom <= sideBox.bottom,
  };
}

it("draws a page side's own page in place with the window's page in its element as well", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/chats/a-chat");
  await settled();
  openPageBesideChat(chatTabId(), "https://example.com/a", "click");
  await expect.poll(pageSide).not.toBe(null);
  runWindowCommand("focusLeftSide");
  await settled();
  await expect
    .poll(pageSideDrawn)
    .toEqual({ hasStage: false, panelInSide: true });

  // The window's page lands in the element ahead of the side's own, as a
  // side taking the keyboard has it for a commit before its own page goes.
  const stage = store.get(pagePlacementAtom).stage;
  const panel = [
    ...(pageSide()?.querySelectorAll<HTMLElement>("[data-find-surface]") ?? []),
  ].find((each) => !stage.contains(each));
  panel?.closest("[data-keyboard-home]")?.prepend(stage);
  expect(pageSideDrawn()).toEqual({ hasStage: true, panelInSide: true });
});

it("keeps the window's page out of a page side without the keyboard when the window opens on a chat beside it", async () => {
  const first = await renderAppWindow();
  window.__studioDrive?.goto("/chats/a-chat");
  await settled();
  openPageBesideChat(chatTabId(), "https://example.com/a", "click");
  await expect.poll(pageSide).not.toBe(null);
  runWindowCommand("focusLeftSide");
  await settled();
  await expect
    .poll(pageSideDrawn)
    .toEqual({ hasStage: false, panelInSide: true });

  // The window opens again as at a launch: a fresh stage, in no element yet,
  // and the window's folders still being read, with the tabs as they stood.
  await first.unmount();
  store.get(pagePlacementAtom).stage.remove();
  sharedQueryClient.removeQueries({
    queryKey: rpcClient.workspace.window.ensure.queryKey(),
  });
  await render(<AppWindow />);
  await settled();
  sharedQueryClient.setQueryData(rpcClient.workspace.window.ensure.queryKey(), {
    folders: {},
  });
  await expect.poll(pageSide).not.toBe(null);
  await settled();
  await expect
    .poll(pageSideDrawn)
    .toEqual({ hasStage: false, panelInSide: true });
  // Waiting in the window's holder, for the side that next has the keyboard.
  expect(document.body.contains(store.get(pagePlacementAtom).stage)).toBe(true);

  // Another page its agent brings up on the side is drawn there too.
  openPageBesideChat(chatTabId(), "https://example.com/b", "agent");
  await settled();
  const tabs = store.get(windowTabsAtom);
  const pageB = tabs.tabs.find(
    (tab) => tab.kind === "page" && tab.url === "https://example.com/b",
  );
  const layout =
    pageB?.group === undefined ? undefined : groupLayoutOf(tabs, pageB.group);
  expect({ focused: layout?.focused, up: layout?.sides[1]?.up }).toEqual({
    focused: 0,
    up: pageB?.id,
  });
  await expect
    .poll(pageSideDrawn)
    .toEqual({ hasStage: false, panelInSide: true });
});
