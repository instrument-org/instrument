// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { openBuiltInPage, requestSettings } from "@/client/atoms/page-requests";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";

import { getGroupTabRouter } from "@/client/lib/group-tab-router-registry";
import { runWindowCommand } from "./use-window-commands";
import { groupLayoutOf } from "@/shared/window/tab-model";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

const CHAT = "/chats/2026-12-04-garden";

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

it("opens a built-in page as a tab of the group up, and only Settings, Help and Scheduled chats as groups of their own", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/bookmarks");
  await settled();
  const working = up();
  const before = hrefsIn(working);

  openBuiltInPage("/extensions");
  await settled();
  expect(up()).toBe(working);
  expect(hrefsIn(working)).toEqual([...before, "/extensions"]);

  // Help leaves the group it was asked from as it was.
  openBuiltInPage("/help");
  await settled();
  const help = up();
  expect(help).not.toBe(working);
  expect(hrefsIn(help)).toEqual(["/help"]);
  expect(hrefsIn(working)).toEqual([...before, "/extensions"]);

  // Scheduled chats keeps a group of its own too, whichever of its addresses
  // a tab saved by an earlier build stands at.
  openBuiltInPage("/scheduled");
  await settled();
  const scheduled = up();
  expect(scheduled).not.toBe(help);
  expect(hrefsIn(scheduled)).toEqual(["/scheduled"]);
  const saved = getDefaultStore()
    .get(windowTabsAtom)
    .tabs.find((tab) => tab.group === scheduled);
  getGroupTabRouter(saved?.id ?? "")?.history.replace(
    "/chat-list?place=scheduled",
  );
  await expect.poll(() => hrefsIn(scheduled)).toEqual(["/scheduled"]);
  expect(document.querySelector("[data-side-panel]")).toBeNull();

  requestSettings({});
  await settled();
  const settings = up();
  expect(settings).not.toBe(working);
  expect(settings).not.toBe(help);
  expect(hrefsIn(settings)).toEqual(["/settings/general"]);

  // Asked for again from another group, with a part of it left up, Settings
  // comes back at its start.
  requestSettings({ tab: "Permissions" });
  await settled();
  expect(hrefsIn(settings)).toEqual(["/settings/permissions"]);
  openBuiltInPage("/help");
  await settled();
  expect(up()).toBe(help);
  requestSettings({});
  await settled();
  expect(up()).toBe(settings);
  expect(hrefsIn(settings)).toEqual(["/settings/general"]);
  // Asked for once more where it is up.
  requestSettings({ tab: "Permissions" });
  await settled();
  requestSettings({});
  await settled();
  expect(up()).toBe(settings);
  expect(hrefsIn(settings)).toEqual(["/settings/general"]);

  // A blank new tab up takes the page in place.
  runWindowCommand("newChat");
  await settled();
  const fresh = up();
  openBuiltInPage("/apps");
  await settled();
  expect(up()).toBe(fresh);
  expect(hrefsIn(fresh)).toEqual(["/apps"]);

  // A page left at a category, or searched, comes back at its start.
  openBuiltInPage("/apps?show=mail");
  await settled();
  expect(hrefsIn(fresh)).toEqual(["/apps?show=mail"]);
  openBuiltInPage("/apps");
  await settled();
  expect(hrefsIn(fresh)).toEqual(["/apps"]);

  openBuiltInPage("/projects");
  await settled();
  const projects = up();
  const page = getDefaultStore()
    .get(windowTabsAtom)
    .tabs.find((tab) => tab.group === projects);
  getGroupTabRouter(page?.id ?? "")?.history.replace("/projects?q=garden");
  await settled();
  expect(hrefsIn(projects)).toEqual(["/projects?q=garden"]);
  openBuiltInPage("/projects");
  await settled();
  expect(up()).toBe(projects);
  expect(hrefsIn(projects)).toEqual(["/projects"]);
});

/** Each side's screen tabs in the group up, its up tab starred and the side with the keyboard marked. */
function sidesUp() {
  const layout = groupLayoutOf(
    getDefaultStore().get(windowTabsAtom),
    up() ?? "",
  );
  return layout.sides.map(
    (side, index) =>
      `${index === layout.focused ? "⌨ " : ""}${side.tabs
        .map(
          (tab) =>
            `${tab.kind === "screen" ? tab.href : tab.kind}${tab.id === side.up ? "*" : ""}`,
        )
        .join(" ")}`,
  );
}

it("opens a built-in page on the side of a split with the keyboard, though the other side has it", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/bookmarks");
  await settled();
  runWindowCommand("newTabInSplit");
  await settled();
  openBuiltInPage("/apps");
  await settled();
  const right = sidesUp()[1];
  expect(right).toContain("⌨");
  expect(right).toContain("/apps*");

  runWindowCommand("focusLeftSide");
  await settled();
  openBuiltInPage("/apps");
  await settled();
  expect(sidesUp()).toEqual(["⌨ /bookmarks /apps*", right?.replace("⌨ ", "")]);

  // Asked for again there, the one on this side comes forward.
  window.__studioDrive?.goto("/bookmarks");
  await settled();
  openBuiltInPage("/extensions");
  await settled();
  openBuiltInPage("/bookmarks");
  await settled();
  expect(sidesUp()[0]).toBe("⌨ /bookmarks* /extensions /apps");
});

it("opens a built-in page beside a chat alone", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto(CHAT);
  await settled();
  openBuiltInPage("/activity");
  await settled();
  expect(sidesUp()).toEqual([`${CHAT}*`, "⌨ /activity*"]);
});

it("brings a built-in page behind a chat alone up beside the chat", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/activity");
  await settled();
  window.__studioDrive?.goto(CHAT, { newTab: true });
  await settled();
  expect(sidesUp()).toEqual([`⌨ /activity ${CHAT}*`]);

  openBuiltInPage("/activity");
  await settled();
  expect(sidesUp()).toEqual([`${CHAT}*`, "⌨ /activity*"]);
});
