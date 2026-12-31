// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { getDefaultStore } from "jotai";
import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { runWindowCommand } from "./use-window-commands";
import { groupOnScreenAtom } from "./window-tabs";

const waits = vi.hoisted(() => ({ chats: [] as unknown[] }));
vi.mock("./use-waiting-chats", () => ({ useWaitingChats: () => waits.chats }));
afterEach(() => {
  waits.chats = [];
});

/** Whether the row of the group up shows whole in the sidebar's list. */
function isUpRowInView() {
  const up = getDefaultStore().get(groupOnScreenAtom) ?? "";
  const row = document.querySelector<HTMLElement>(
    `[data-group-row="${CSS.escape(up)}"]`,
  );
  const list = row?.closest<HTMLElement>("[data-group-list]");
  if (!row || !list) {
    return false;
  }
  const at = row.getBoundingClientRect();
  const shown = list.getBoundingClientRect();
  return at.top >= shown.top && at.bottom <= shown.bottom;
}

/**
 * The window with six groups, each on a screen of its own, over a list made
 * short enough to show about two of them at once.
 */
async function renderLongList() {
  await renderAppWindow();
  for (let index = 0; index < 5; index++) {
    runWindowCommand("newChat");
    await settled();
    window.__studioDrive?.goto("/release-notes");
    await settled();
  }
  const list = document.querySelector<HTMLElement>("[data-group-list]");
  if (!list) {
    throw new Error("No sidebar list");
  }
  list.style.flex = "none";
  list.style.height = "120px";
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  // A list that gets shorter scrolls by itself, which is over before a test
  // scrolls it.
  await settled();
  return list;
}

it("scrolls the sidebar to the row of a group that comes up out of view", async () => {
  const list = await renderLongList();
  // The list scrolled to its end, away from the group up at its top.
  list.scrollTo({ top: list.scrollHeight });
  await expect.poll(isUpRowInView).toBe(false);
  runWindowCommand("nextChat");
  await expect.poll(isUpRowInView).toBe(true);
});

it("keeps the row of the group up in view as the list gets shorter", async () => {
  const list = await renderLongList();
  // A group far enough down the list to sit at its foot.
  for (let index = 0; index < 3; index++) {
    runWindowCommand("nextChat");
    await settled();
  }
  const up = getDefaultStore().get(groupOnScreenAtom) ?? "";
  const row = document.querySelector(`[data-group-row="${CSS.escape(up)}"]`);
  row?.scrollIntoView({ block: "end" });
  await expect.poll(isUpRowInView).toBe(true);
  expect(
    list.getBoundingClientRect().bottom -
      (row?.getBoundingClientRect().bottom ?? 0),
  ).toBeLessThan(50);
  // The list gets shorter, as it does when the window is made shorter.
  list.style.height = "70px";
  await expect.poll(isUpRowInView).toBe(true);
});

it("scrolls to a waiting chat's row and washes it as the sidebar comes back", async () => {
  const list = await renderLongList();
  const last = [...list.querySelectorAll<HTMLElement>("[data-group-row]")].at(
    -1,
  );
  const washed: (string | undefined)[] = [];
  const watcher = new MutationObserver((changes) => {
    for (const { target } of changes) {
      if (
        target instanceof HTMLElement &&
        target.hasAttribute("data-arrival-wash")
      ) {
        washed.push(target.dataset.groupRow);
      }
    }
  });
  watcher.observe(list, {
    attributeFilter: ["data-arrival-wash"],
    subtree: true,
  });
  waits.chats = [
    {
      chat: {
        id: ChatIdSchema.parse("2026-09-16-garden"),
        sessionId: StoreId.newSessionId(),
        status: "waiting",
        title: "Garden",
        unread: true,
        working: false,
      },
      group: last?.dataset.groupRow,
      need: "asking",
      tabId: "garden",
    },
  ];
  getDefaultStore().set(sidebarOpenAtom, false);
  await settled();
  list.scrollTo({ top: 0 });
  getDefaultStore().set(sidebarOpenAtom, true);
  await expect.poll(() => washed).toEqual([last?.dataset.groupRow]);
  watcher.disconnect();
  expect(last?.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    list.getBoundingClientRect().bottom + 1,
  );
});

it("keeps another tab's mark beside the title on a row that is one line in a short window", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  window.__studioDrive?.goto("/release-notes");
  await settled();
  runWindowCommand("newTab");
  await settled();
  const up = getDefaultStore().get(groupOnScreenAtom) ?? "";
  const row = document.querySelector<HTMLElement>(
    `[data-group-row="${CSS.escape(up)}"]`,
  );
  const [first, second] = row?.querySelector("[data-row-half]")?.children ?? [];
  const title = first?.querySelector(".title-fade");
  const mark = second?.lastElementChild;
  const twoLines = row?.offsetHeight ?? 0;
  await page.viewport(1280, 600);
  try {
    expect(row?.offsetHeight).toBeLessThan(twoLines);
    const titleAt = title?.getBoundingClientRect();
    const markAt = mark?.getBoundingClientRect();
    expect(markAt?.width).toBeGreaterThan(0);
    expect(markAt?.top).toBeLessThan(titleAt?.bottom ?? 0);
    expect(markAt?.left).toBeGreaterThanOrEqual(titleAt?.right ?? Infinity);
  } finally {
    await page.viewport(1280, 900);
  }
});
