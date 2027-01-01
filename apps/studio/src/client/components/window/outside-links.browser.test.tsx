// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { featuresAtom } from "@/client/atoms/features";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { fileHref } from "@/shared/computer-href";
import {
  groupLayoutOf,
  selectedTabIn,
  tabsIn,
} from "@/shared/window/tab-model";
import { getDefaultStore } from "jotai";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { runWindowCommand } from "./use-window-commands";
import {
  groupOnScreenAtom,
  tabsChangeAtom,
  windowTabsAtom,
} from "./window-tabs";

// What main sends the window over its command stream, as a test can feed it.
const stream = vi.hoisted(() => {
  const queued: unknown[] = [];
  let wake: (() => void) | undefined;
  return {
    push(command: unknown) {
      queued.push(command);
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
const remove = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const clear = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const undoClear = vi.hoisted(() => vi.fn(() => Promise.resolve()));

// The real client, but for the command stream, which the test feeds, and
// taking links off the list, which main would do.
vi.mock("@/client/rpc/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/client/rpc/client")>();
  const over = <T extends object>(target: T, key: string, value: unknown): T =>
    new Proxy(target, {
      get: (of, asked, receiver) =>
        asked === key ? value : Reflect.get(of, asked, receiver),
    });
  const { rpcClient: client } = real;
  const events = over(client.window.events, "command", {
    call: () => Promise.resolve(stream.read()),
  });
  return {
    ...real,
    rpcClient: over(
      over(client, "window", over(client.window, "events", events)),
      "outsideLinks",
      over(
        over(over(client.outsideLinks, "remove", { call: remove }), "clear", {
          call: clear,
        }),
        "undoClear",
        { call: undoClear },
      ),
    ),
  };
});

const store = getDefaultStore();
const PLAN = "/Users/sam/notes/plan.pdf";
const BEDS = "/Users/sam/notes/beds.pdf";
const SOIL = "/Users/sam/notes/soil.pdf";

afterEach(() => {
  store.set(featuresAtom, { ...store.get(featuresAtom), outside_links: false });
  remove.mockClear();
});

/** The window with links listed, `at` being the newest first. */
async function windowWithLinks(paths: readonly string[] = []) {
  store.set(featuresAtom, { ...store.get(featuresAtom), outside_links: true });
  await renderAppWindow();
  sharedQueryClient.setQueryData(
    rpcClient.outsideLinks.live.list.experimental_liveKey(),
    paths.map((hostPath, index) => ({
      at: Date.now() - index * 60_000,
      id: `link${String(index)}`,
      topic: "Garden",
      url: `file://${hostPath}`,
    })),
  );
}

async function openLink(
  asked: string | string[],
  sides: { left?: string[]; right?: string[] } = {},
) {
  stream.push({
    fromOutside: true,
    hrefs: [asked].flat(),
    type: "openOutsideLink",
    ...sides,
  });
  await settled();
}

const groupUp = () => store.get(groupOnScreenAtom) ?? "";
/** The addresses of a group's tabs, a side to a list. */
const sidesOf = (group: string) =>
  groupLayoutOf(store.get(windowTabsAtom), group).sides.map((side) =>
    side.tabs.map((tab) => (tab.kind === "screen" ? tab.href : tab.url)),
  );
/** The files a group's tabs show, a side to a list. */
const filesIn = (group: string) =>
  sidesOf(group).map((side) =>
    side.map((href) =>
      new URL(href ?? "", "http://tabs").searchParams.get("file"),
    ),
  );
const fileUp = () => {
  const [tab, ...more] = tabsIn(store.get(windowTabsAtom), groupUp());
  return more.length === 0 && tab?.kind === "screen"
    ? new URL(tab.href, "http://tabs").searchParams.get("file")
    : undefined;
};

it("puts each link in the one tab for links, where Back returns to the last", async () => {
  await windowWithLinks();
  await openLink(fileHref(PLAN));
  const group = groupUp();
  expect(store.get(windowTabsAtom).groups?.[group]?.name).toBe("Recent links");
  await openLink(fileHref(BEDS));
  expect(groupUp()).toBe(group);
  await expect.poll(fileUp).toBe(BEDS);
  runWindowCommand("back");
  await expect.poll(fileUp).toBe(PLAN);
});

it("shows all a link names and nothing else, however many tabs were there", async () => {
  await windowWithLinks();
  const three = [PLAN, BEDS, SOIL];
  const upIn = (group: string) =>
    selectedTabIn(store.get(windowTabsAtom), group)?.id;
  await openLink(fileHref("/Users/sam/notes/shed.pdf"));
  const group = groupUp();
  const [first] = tabsIn(store.get(windowTabsAtom), group);
  await openLink(three.map((file) => fileHref(file)));
  expect(groupUp()).toBe(group);
  await expect.poll(() => filesIn(group)).toEqual([three]);
  expect(upIn(group)).toBe(first?.id);
  // Asked for again with another up, they stay as they are, the first up.
  await page.getByRole("tab", { name: /soil\.pdf/ }).click();
  await expect.poll(() => upIn(group)).not.toBe(first?.id);
  await openLink(three.map((file) => fileHref(file)));
  await expect.poll(() => upIn(group)).toBe(first?.id);
  expect(filesIn(group)).toEqual([three]);
  // One of them alone keeps its tab, and the others close.
  const beds = tabsIn(store.get(windowTabsAtom), group)[1]?.id;
  await openLink(fileHref(BEDS));
  await expect.poll(() => filesIn(group)).toEqual([[BEDS]]);
  expect(upIn(group)).toBe(beds);
});

it("lays out what a link puts on sides, and goes back to one side after", async () => {
  await windowWithLinks();
  await openLink(fileHref(PLAN));
  const group = groupUp();
  await openLink([], { left: [fileHref(BEDS)], right: [fileHref(SOIL)] });
  expect(groupUp()).toBe(group);
  await expect.poll(() => filesIn(group)).toEqual([[BEDS], [SOIL]]);
  await openLink(fileHref(PLAN));
  await expect.poll(() => filesIn(group)).toEqual([[PLAN]]);
});

it.each([
  ["a file", fileHref(SOIL)],
  ["a web page", "https://example.com/soil"],
])(
  "takes the place of a chat, alone or beside a tab, with %s",
  async (_label, link) => {
    await windowWithLinks();
    await openLink(fileHref(PLAN));
    const group = groupUp();
    const showsOnly = async (...shown: string[]) => {
      await expect
        .poll(() => sidesOf(group))
        .toEqual([shown.map((each) => expect.stringContaining(each))]);
    };
    window.__studioDrive?.goto("/chats/2026-12-04-garden", { newTab: true });
    await settled();
    await page.getByRole("tab", { name: /plan/ }).click({ button: "middle" });
    await showsOnly("/chats/");
    await openLink(link);
    expect(groupUp()).toBe(group);
    await showsOnly("soil");
    window.__studioDrive?.goto("/chats/2026-12-04-garden", { newTab: true });
    await settled();
    await openLink([link, fileHref(BEDS)]);
    expect(groupUp()).toBe(group);
    await showsOnly("soil", "beds.pdf");
  },
);

it("leaves the side panel as the person left it, whatever a link opens in", async () => {
  await windowWithLinks([PLAN, BEDS]);
  const panel = page.getByRole("complementary", { name: "Side Panel" });
  const allLinks = panel.getByRole("heading", { name: "All links" });
  await openLink(fileHref(PLAN));
  const group = groupUp();
  await expect.element(panel).not.toBeInTheDocument();
  runWindowCommand("toggleSidePanel");
  await settled();
  await page.getByRole("button", { name: "See all links" }).click();
  await expect.element(allLinks).toBeVisible();
  // In the place of a new tab.
  window.__studioDrive?.goto("/chats", { newTab: true });
  await settled();
  await openLink(fileHref(BEDS));
  await expect.poll(fileUp).toBe(BEDS);
  await expect.element(allLinks).toBeVisible();
  // Hidden, it stays so, and shows the same list again.
  runWindowCommand("toggleSidePanel");
  await settled();
  await openLink([fileHref(PLAN), fileHref(SOIL)]);
  await expect.element(panel).not.toBeInTheDocument();
  runWindowCommand("toggleSidePanel");
  await expect.element(allLinks).toBeVisible();
  // In a group made anew once that one is closed.
  await openLink(fileHref(PLAN));
  runWindowCommand("closeTab");
  await settled();
  await openLink(fileHref(BEDS));
  expect(groupUp()).not.toBe(group);
  await expect.element(allLinks).toBeVisible();
});

it("opens in the group for links a file a tab elsewhere shows", async () => {
  await windowWithLinks();
  await openLink(fileHref(PLAN));
  const links = groupUp();
  stream.push({ hostPath: BEDS, type: "openFile" });
  await settled();
  const own = groupUp();
  expect(own).not.toBe(links);
  await openLink(fileHref(BEDS));
  expect(groupUp()).toBe(links);
  await expect.poll(() => filesIn(links)).toEqual([[BEDS]]);
  expect(filesIn(own)).toEqual([[BEDS]]);
});

it("leaves a group the person renamed as it is", async () => {
  await windowWithLinks();
  await openLink(fileHref(PLAN));
  const mine = groupUp();
  store.set(tabsChangeAtom, {
    args: [mine, { name: "Garden plan" }],
    op: "withGroupOwn",
  });
  await openLink(fileHref(BEDS));
  expect(groupUp()).not.toBe(mine);
  expect(filesIn(mine)).toEqual([[PLAN]]);
});

it("keeps to the group for links after it is moved to a project", async () => {
  await windowWithLinks();
  await openLink(fileHref(PLAN));
  const links = groupUp();
  store.set(tabsChangeAtom, {
    args: [links, { project: "prj_garden" }],
    op: "withGroupOwn",
  });
  stream.push({ hostPath: "/Users/sam/notes/shed.pdf", type: "openFile" });
  await settled();
  expect(groupUp()).not.toBe(links);
  await openLink(fileHref(BEDS));
  expect(groupUp()).toBe(links);
  await expect.poll(fileUp).toBe(BEDS);
});

it("opens a row in the tab's place, and takes one off the list from its menu", async () => {
  await windowWithLinks([PLAN, BEDS]);
  await openLink(fileHref(PLAN));
  runWindowCommand("toggleSidePanel");
  await settled();
  const panel = page.getByRole("complementary", { name: "Side Panel" });
  await panel.getByRole("button", { name: /^beds\.pdf/ }).click();
  await expect.poll(fileUp).toBe(BEDS);
  await panel
    .getByRole("button", { name: /^plan\.pdf/ })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove from Links" }).click();
  expect(remove).toHaveBeenCalledWith({ id: "link0" });
});

it("steps through the links with the arrows once one is clicked, a held arrow opening only where it stops", async () => {
  await windowWithLinks([PLAN, BEDS, SOIL, "/Users/sam/notes/shed.pdf"]);
  await openLink(fileHref(PLAN));
  runWindowCommand("toggleSidePanel");
  await settled();
  const panel = page.getByRole("complementary", { name: "Side Panel" });
  await panel.getByRole("button", { name: /^beds\.pdf/ }).click();
  await expect.poll(fileUp).toBe(BEDS);
  await userEvent.keyboard("{ArrowUp}");
  await expect.poll(fileUp).toBe(PLAN);
  const seen = new Set<unknown>();
  const stop = store.sub(windowTabsAtom, () => seen.add(fileUp()));
  const list = document.activeElement;
  for (let press = 0; press < 3; press++) {
    list?.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "ArrowDown",
        repeat: true,
      }),
    );
    await settled();
  }
  await expect.poll(fileUp).toBe("/Users/sam/notes/shed.pdf");
  stop();
  expect(seen).not.toContain(BEDS);
  expect(seen).not.toContain(SOIL);
});

it("brings up the tab here that shows a link clicked, rather than a second one", async () => {
  await windowWithLinks([PLAN, BEDS]);
  await openLink([fileHref(PLAN), fileHref(BEDS)]);
  const group = groupUp();
  runWindowCommand("toggleSidePanel");
  await settled();
  const panel = page.getByRole("complementary", { name: "Side Panel" });
  await panel.getByRole("button", { name: /^beds\.pdf/ }).click();
  const [, beds] = tabsIn(store.get(windowTabsAtom), group);
  await expect
    .poll(() => selectedTabIn(store.get(windowTabsAtom), group)?.id)
    .toBe(beds?.id);
  expect(filesIn(group)).toEqual([[PLAN, BEDS]]);
});

it("leaves the keyboard in words being typed when a link is clicked", async () => {
  await windowWithLinks([PLAN, BEDS]);
  await openLink(fileHref(PLAN));
  runWindowCommand("toggleSidePanel");
  await settled();
  const field = document.createElement("input");
  document.body.append(field);
  field.focus();
  const panel = page.getByRole("complementary", { name: "Side Panel" });
  await panel.getByRole("button", { name: /^beds\.pdf/ }).click();
  await expect.poll(fileUp).toBe(BEDS);
  expect(document.activeElement).toBe(field);
  field.remove();
});

it("clears the list from the section's heading, which the toast undoes", async () => {
  await windowWithLinks([PLAN]);
  await openLink(fileHref(PLAN));
  runWindowCommand("toggleSidePanel");
  await settled();
  await page
    .getByRole("complementary", { name: "Side Panel" })
    .getByText("Recent links")
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Clear All Links" }).click();
  expect(clear).toHaveBeenCalledOnce();
  await page.getByRole("button", { name: "Undo" }).click();
  expect(undoClear).toHaveBeenCalledOnce();
});

it("draws the look and headings picked from the whole list's view menu, and finds by topic", async () => {
  await windowWithLinks([PLAN, BEDS]);
  await openLink(fileHref(PLAN));
  runWindowCommand("toggleSidePanel");
  await settled();
  await page.getByRole("button", { name: "See all links" }).click();
  const panel = page.getByRole("complementary", { name: "Side Panel" });
  await expect
    .element(panel.getByRole("heading", { name: "Today" }))
    .toBeVisible();
  await panel.getByRole("button", { name: "View options" }).click();
  await page.getByRole("radio", { name: "Topic" }).click();
  await expect
    .element(panel.getByRole("heading", { name: "Garden" }))
    .toBeVisible();
  const heightOf = () =>
    panel.getByRole("button", { name: /plan\.pdf/ }).element().clientHeight;
  const titles = heightOf();
  await page.getByRole("radio", { name: "Small Pictures" }).click();
  await expect.poll(heightOf).toBeGreaterThan(titles);
  const small = heightOf();
  await page.getByRole("radio", { name: "Large Pictures" }).click();
  await expect.poll(heightOf).toBeGreaterThan(small);
  await panel.getByRole("combobox", { name: "Search" }).fill("garden beds");
  await expect
    .element(panel.getByRole("button", { name: /plan\.pdf/ }))
    .not.toBeInTheDocument();
  await expect
    .element(panel.getByRole("button", { name: /beds\.pdf/ }))
    .toBeInTheDocument();
});

it("shows no section while the flag is off", async () => {
  await windowWithLinks([PLAN]);
  await openLink(fileHref(PLAN));
  runWindowCommand("toggleSidePanel");
  await settled();
  const heading = page
    .getByRole("complementary", { name: "Side Panel" })
    .getByText("Recent links");
  await expect.element(heading).toBeVisible();
  store.set(featuresAtom, { ...store.get(featuresAtom), outside_links: false });
  await expect.element(heading).not.toBeInTheDocument();
});
