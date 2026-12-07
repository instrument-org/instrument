// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { openBuiltInPage, requestSettings } from "@/client/atoms/page-requests";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";

import { runWindowCommand } from "./use-window-commands";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

/** The group up, by its key. */
function up() {
  return getDefaultStore().get(groupOnScreenAtom);
}

/** The addresses of a group's screen tabs, in the order the model keeps them. */
function hrefsIn(group: string | undefined) {
  return getDefaultStore()
    .get(windowTabsAtom)
    .tabs.filter((tab) => tab.group === group)
    .map((tab) => (tab.kind === "screen" ? tab.href : tab.kind));
}

it("opens a built-in page as a tab of the group up, and only Settings as a group of its own", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/release-notes");
  await settled();
  const working = up();
  const before = hrefsIn(working);

  openBuiltInPage("/extensions");
  await settled();
  expect(up()).toBe(working);
  expect(hrefsIn(working)).toEqual([...before, "/extensions"]);

  requestSettings({});
  await settled();
  const settings = up();
  expect(settings).not.toBe(working);
  expect(hrefsIn(settings)).toEqual(["/settings/general"]);

  // A blank new tab up takes the page in place.
  runWindowCommand("newChat");
  await settled();
  const fresh = up();
  openBuiltInPage("/apps");
  await settled();
  expect(up()).toBe(fresh);
  expect(hrefsIn(fresh)).toEqual(["/apps"]);
});
