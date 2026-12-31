// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { setSearchEngine } from "@/shared/resolve-url-or-search";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { afterEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { applyDraftOpsAtom } from "@/client/drafts/store";
import { getDefaultStore } from "jotai";

import { runWindowCommand } from "./use-window-commands";
import { newChatHref } from "@/shared/window/window-href";

/** A new tab up in a group, with its box holding the words typed. */
async function newTabWith(words: string, { directory = false } = {}) {
  await renderAppWindow();
  if (directory) {
    sharedQueryClient.setQueryData(
      rpcClient.apps.live.catalogMarks.experimental_liveOptions().queryKey,
      [
        {
          aliases: ["google mail"],
          domain: "mail.google.com",
          name: "Gmail",
          hasAccounts: true,
          offersAnotherAccount: true,
          slug: "gmail",
          tier: "featured",
        },
      ],
    );
  }
  runWindowCommand("newChat");
  await settled();
  const box = page.getByRole("textbox");
  await expect.element(box).toBeInTheDocument();
  await userEvent.click(box);
  if (words !== "") {
    await userEvent.keyboard(words);
  }
  await settled();
}

/** The address of every tab in the group up. */
function addresses() {
  return (
    window.__studioDrive
      ?.look()
      .groups.find((group) => group.isUp)
      ?.sides.flatMap((side) => side.tabs.map((tab) => tab.address)) ?? []
  );
}

/** What is drawn under the box, row by row, a key cap drawn pressed in brackets (`[⌘]`). */
function underBox() {
  const list = document.querySelector('[data-slot="new-tab-pages"]');
  return list === null
    ? []
    : [...list.querySelectorAll('[role="option"]')].map((each) => {
        const row = each.cloneNode(true);
        if (!(row instanceof Element)) {
          return "";
        }
        for (const cap of row.querySelectorAll("[data-pressed]")) {
          cap.textContent = `[${cap.textContent}]`;
        }
        return `${row.textContent}${each.getAttribute("aria-selected") === "true" ? " (lit)" : ""}`;
      });
}

afterEach(() => {
  setSearchEngine("google");
});

// Return sends from the box as a chat's does, which the prompt editor's own
// tests cover; here it searches nothing and opens no page.
it("shows a sentence once, with the search key under the box, and opens nothing on Return", async () => {
  await newTabWith("compare zendesk and freshdesk pricing");
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Start a chat↩ (lit)",
      "Search Google⌘↩",
    ]
  `);
  await userEvent.keyboard("{Enter}");
  await settled();
  expect(addresses().every((address) => address.startsWith("/chats"))).toBe(
    true,
  );
});

it("shows no list under words a draft brought until the person changes them", async () => {
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  await getDefaultStore().set(applyDraftOpsAtom, [
    {
      draft: {
        createdAt: 0,
        id: "draft-brought",
        updatedAt: 0,
        words: "compare zendesk and freshdesk pricing",
      },
      type: "create",
    },
  ]);
  window.__studioDrive?.goto(newChatHref("draft-brought"));
  await settled();
  const box = page.getByRole("textbox");
  await expect
    .element(box)
    .toHaveTextContent("compare zendesk and freshdesk pricing");
  expect(underBox()).toEqual([]);

  await userEvent.click(box);
  await userEvent.keyboard("{End} now");
  await settled();
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Start a chat↩ (lit)",
      "Search Google⌘↩",
    ]
  `);
});

it("searches the words with the engine Settings chose on the command key with Return", async () => {
  setSearchEngine("duckduckgo");
  await newTabWith("zendesk pricing");
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Start a chat↩ (lit)",
      "Search DuckDuckGo⌘↩",
    ]
  `);
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  await settled();
  expect(addresses()).toMatchInlineSnapshot(`
    [
      "https://duckduckgo.com/?q=zendesk%20pricing",
    ]
  `);
});

it("lights the line and turns Send to Search while the command key is down", async () => {
  await newTabWith("zendesk pricing");
  await userEvent.keyboard("{Meta>}");
  await settled();
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Start a chat",
      "GSearch Google[⌘]↩ (lit)",
    ]
  `);
  await expect
    .element(page.getByRole("button", { exact: true, name: "Search" }))
    .toBeInTheDocument();
  await userEvent.keyboard("{/Meta}");
  await settled();
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Start a chat↩ (lit)",
      "Search Google⌘↩",
    ]
  `);
});

it("keeps an address's row first, which Return opens, with the line at the list's foot", async () => {
  await newTabWith("zendesk.com/pricing");
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Go to zendesk.com/pricing↩ (lit)",
      "Start a chat",
      "Search Google⌘↩",
    ]
  `);
  await userEvent.keyboard("{Enter}");
  await settled();
  expect(addresses()).toMatchInlineSnapshot(`
    [
      "https://zendesk.com/pricing",
    ]
  `);
});

it("sends an address as a message from the chat row Down lights under it", async () => {
  await newTabWith("zendesk.com/pricing");
  await userEvent.keyboard("{ArrowDown}");
  await settled();
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Go to zendesk.com/pricing",
      "Start a chat↩ (lit)",
      "Search Google⌘↩",
    ]
  `);
  await expect
    .element(page.getByRole("button", { exact: true, name: "Send" }))
    .toBeInTheDocument();
  await userEvent.keyboard("{Enter}");
  await settled();
  expect(addresses().every((address) => address.startsWith("/chats"))).toBe(
    true,
  );
});

it("searches on Return once Down reaches the search line, and Up goes back", async () => {
  await newTabWith("zendesk.com/pricing");
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
  await settled();
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Go to zendesk.com/pricing",
      "Start a chat",
      "GSearch Google↩ (lit)",
    ]
  `);
  await expect
    .element(page.getByRole("button", { exact: true, name: "Search" }))
    .toBeInTheDocument();
  await userEvent.keyboard("{ArrowUp}{ArrowUp}");
  await settled();
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Go to zendesk.com/pricing↩ (lit)",
      "Start a chat",
      "Search Google⌘↩",
    ]
  `);
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
  await settled();
  expect(addresses()).toMatchInlineSnapshot(`
    [
      "https://www.google.com/search?q=zendesk.com%2Fpricing",
    ]
  `);
});

// The editor takes a paste itself, so no beforeinput comes with it.
it("shows a pasted path's row under an empty box", async () => {
  await newTabWith("");
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", "~/Documents/competitor-prices.csv");
  document
    .querySelector('[role="textbox"]')
    ?.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, clipboardData }),
    );
  await settled();
  expect(underBox()[0]).toBe("sam/Documents/competitor-prices.csv↩ (lit)");
});

it("keeps a path's row first, and searches the path on the command key with Return", async () => {
  await newTabWith("~/Documents/competitor-prices.csv");
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "sam/Documents/competitor-prices.csv↩ (lit)",
      "Start a chat",
      "Search Google⌘↩",
    ]
  `);
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  await settled();
  expect(addresses()).toMatchInlineSnapshot(`
    [
      "https://www.google.com/search?q=~%2FDocuments%2Fcompetitor-prices.csv",
    ]
  `);
});

// A service's whole name lists its site under Start a chat, which Return
// still does; Down and Return open the site.
it("lists the site of a service its whole name names, under Start a chat", async () => {
  await newTabWith("gma", { directory: true });
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Start a chat↩ (lit)",
      "Search Google⌘↩",
    ]
  `);
  await userEvent.keyboard("il");
  await settled();
  expect(underBox()).toMatchInlineSnapshot(`
    [
      "Start a chat↩ (lit)",
      "GGmailmail.google.com",
      "Search Google⌘↩",
    ]
  `);
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await settled();
  expect(addresses()).toMatchInlineSnapshot(`
    [
      "https://mail.google.com/",
    ]
  `);
});

// As in a browser's address field, the box shows the address of the row the
// arrows are on, puts the words back off it, and goes on from the address
// once the caret moves.
it("shows the lit row's address in the box, and goes on from it after Right", async () => {
  await newTabWith("gmail", { directory: true });
  const box = page.getByRole("textbox");
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(box).toHaveTextContent("https://mail.google.com/");
  await userEvent.keyboard("{ArrowUp}");
  await expect.element(box).toHaveTextContent("gmail");
  await userEvent.keyboard("{ArrowDown}{Escape}");
  await expect.element(box).toHaveTextContent("gmail");
  expect(underBox()[0]).toBe("Start a chat↩ (lit)");

  await userEvent.keyboard("{ArrowDown}{ArrowRight}inbox");
  await settled();
  await expect.element(box).toHaveTextContent("https://mail.google.com/inbox");
  await userEvent.keyboard("{Enter}");
  await settled();
  expect(addresses()).toMatchInlineSnapshot(`
    [
      "https://mail.google.com/inbox",
    ]
  `);
});
