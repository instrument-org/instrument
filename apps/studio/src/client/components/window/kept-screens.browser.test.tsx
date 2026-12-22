// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { undo } from "@codemirror/commands";
import { matchQuery, type QueryKey } from "@tanstack/react-query";
import { userEvent } from "vitest/browser";
import { expect, it, onTestFinished, vi } from "vitest";

import { runWindowCommand } from "./use-window-commands";

// A group kept drawn behind the one up for a screen it shows
// (`kept-screens.ts`) comes back as it was left: the same screen, never torn
// down, so a file's editor keeps its caret, its scroll and its undo.

const FILE = "/Users/sam/notes.js";
const LINES = Array.from(
  { length: 400 },
  (_, at) => `const line${at} = ${at};`,
);

/**
 * Answers each query under `key` as main would, a task after a reader
 * subscribes to it: the code editor waits for a read of its own mount
 * (`isFetchedAfterMount`), so an answer already there is not enough.
 */
function answer(key: QueryKey, data: unknown) {
  onTestFinished(
    sharedQueryClient.getQueryCache().subscribe((event) => {
      const { query } = event;
      if (
        event.type !== "observerAdded" ||
        !matchQuery({ queryKey: key }, query)
      ) {
        return;
      }
      setTimeout(() => {
        sharedQueryClient.setQueryData(query.queryKey, data);
      });
    }),
  );
}

/** Over to a new group and back to the one up, checking each switch landed. */
async function awayAndBack() {
  const group = window.__studioDrive?.windowTabs().group;
  runWindowCommand("newChat");
  await settled();
  expect(window.__studioDrive?.windowTabs().group).not.toBe(group);
  runWindowCommand("nextChat");
  await settled();
  expect(window.__studioDrive?.windowTabs().group).toBe(group);
}

/** Scrolls an element and waits for its scroll event, which is what a screen hears of it. */
async function scrollTo(element: Element, top: number) {
  const heard = new Promise((resolve) => {
    element.addEventListener("scroll", resolve, { once: true });
  });
  element.scrollTop = top;
  await heard;
}

it("keeps a file's editor, caret, scroll and undo across a switch to another group and back", async () => {
  await renderAppWindow();
  answer(rpcClient.files.read.key(), {
    content: LINES.join("\n"),
    saveable: true,
    version: "1",
  });
  window.__studioDrive?.goto(`/files?file=${encodeURIComponent(FILE)}`);
  await settled();
  const session = await vi.waitFor(
    () => {
      const open = window.__codeEditors?.get(FILE);
      if (!open) {
        throw new Error(`no editor on ${FILE}`);
      }
      return open;
    },
    { timeout: 15_000 },
  );
  const { view } = session;
  view.focus();
  view.dispatch({ selection: { anchor: view.state.doc.line(3).to } });
  await userEvent.keyboard("typed{ArrowLeft}{ArrowLeft}");
  expect(view.state.doc.line(3).text).toBe("const line2 = 2;typed");
  const caret = view.state.selection.main.head;
  await scrollTo(view.scrollDOM, 1200);

  // A window too busy to read the selection the browser put at the start on
  // focus until past the 200ms in which CodeMirror sets its own caret back.
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  view.contentDOM.addEventListener("focusin", () => {
    vi.setSystemTime(Date.now() + 1000);
  });

  await awayAndBack();

  const back = window.__codeEditors?.get(FILE);
  expect.soft(back).toBe(session);
  expect.soft(view.dom.isConnected).toBe(true);
  const shown = back?.view ?? view;
  expect.soft(shown.state.selection.main.head).toBe(caret);
  expect.soft(shown.scrollDOM.scrollTop).toBe(1200);
  // A slow runner can split the typing into more than one undo step, since
  // CodeMirror groups keys only while they come close together.
  expect.soft(undo(shown)).toBe(true);
  while (undo(shown)) {
    // Undo whatever steps the typing was split into.
  }
  expect.soft(shown.state.doc.line(3).text).toBe("const line2 = 2;");
}, 30_000);

it("leaves no size container in a group behind the one up", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/apps/");
  await settled();
  const up = document.querySelector("[data-group-up]");
  const containers = () =>
    [...(up?.querySelectorAll("*") ?? [])].filter(
      (each) => getComputedStyle(each).containerType !== "normal",
    ).length;
  const shown = containers();
  expect(shown).toBeGreaterThan(0);

  runWindowCommand("newChat");
  await settled();
  expect(up?.hasAttribute("data-group-up")).toBe(false);
  expect(up?.isConnected).toBe(true);
  expect(containers()).toBe(0);

  runWindowCommand("nextChat");
  await settled();
  expect(up?.hasAttribute("data-group-up")).toBe(true);
  expect(containers()).toBe(shown);
}, 30_000);

// Chromium goes on counting the drag areas of skipped contents, styled as they
// were on screen, so a computed style read here would find none and also
// clear them. Where they lie is what keeps a press on the group up its own.
it("leaves no drag area over the window in a group behind the one up", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/apps/");
  await settled();
  window.__studioDrive?.goto("/apps/", { newTab: true });
  await settled();
  const up = document.querySelector("[data-group-up]");
  const bands = () =>
    [...(up?.querySelectorAll('[class*="app-region:drag"]') ?? [])]
      .map((each) => each.getBoundingClientRect())
      .filter((box) => box.width > 0);
  expect(bands().some((box) => box.right > 0)).toBe(true);

  runWindowCommand("newChat");
  await settled();
  expect(up?.hasAttribute("data-group-up")).toBe(false);
  expect(up?.isConnected).toBe(true);
  expect(bands().length).toBeGreaterThan(0);
  expect(bands().filter((box) => box.right > 0)).toEqual([]);

  runWindowCommand("nextChat");
  await settled();
  expect(up?.hasAttribute("data-group-up")).toBe(true);
  expect(bands().some((box) => box.right > 0)).toBe(true);
}, 30_000);
