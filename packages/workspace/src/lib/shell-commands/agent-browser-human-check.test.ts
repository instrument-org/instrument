import { describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { type BrowserConfig, browserTargetOf } from "../../types";
import { noteTabCommand } from "../tab-activity";
import { humanCheckNote } from "./agent-browser-human-check";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

const CHAT = ChatIdSchema.parse("2026-11-30-check");

type Check = Awaited<ReturnType<NonNullable<BrowserConfig["humanCheck"]>>>;

/** A session that drove one tab, and a page whose check answers what `shows` holds. */
function driven() {
  const sessionId = StoreId.newSessionId();
  const tab = browserTargetOf(StoreId.newTabId());
  noteTabCommand(
    browser,
    { tabId: tab, targetId: tab },
    { chatId: CHAT, sessionId },
  );
  const page: { shows: Check } = { shows: undefined };
  const note = () =>
    humanCheckNote({
      browser: { humanCheck: () => Promise.resolve(page.shows) },
      sessionId,
    });
  return { note, page, tab };
}

describe("humanCheckNote", () => {
  it("names the tab and the host, and says nothing of the page's own words", async () => {
    const { note, page, tab } = driven();
    page.shows = {
      reason: "challenge",
      url: "https://shop.example.com/cart?__cf_chl_tk=abc",
    };

    expect((await note())?.replaceAll(tab, "tab_1")).toMatchInlineSnapshot(`
      "The page in tab tab_1 on shop.example.com asks for a human-verification check. Only the user can get past it, in the tab: do not retry, solve or work around it. In a chat, hand them the tab with \`instrument window wait tab_1 --title '<what to do>' --reason '<why>'\`; a task ends saying what it needs.
      "
    `);
  });

  it("says it once while the page stays on its check, a new token included", async () => {
    const { note, page } = driven();
    page.shows = { reason: "rate-limit", url: "https://example.com/a?t=1" };
    expect(await note()).toContain("too many requests");

    page.shows = { reason: "rate-limit", url: "https://example.com/a?t=2" };
    expect(await note()).toBeUndefined();
  });

  it("says it again once the page has shown something else", async () => {
    const { note, page } = driven();
    page.shows = { reason: "challenge", url: "https://example.com/" };
    await note();
    page.shows = undefined;
    expect(await note()).toBeUndefined();

    page.shows = { reason: "challenge", url: "https://example.com/" };
    expect(await note()).toContain("human-verification");
  });

  it("says it for another reason on the same page", async () => {
    const { note, page } = driven();
    page.shows = { reason: "challenge", url: "https://example.com/" };
    await note();

    page.shows = { reason: "rate-limit", url: "https://example.com/" };
    expect(await note()).toContain("too many requests");
  });

  it("says nothing for a page with no web host", async () => {
    const { note, page } = driven();
    page.shows = { reason: "challenge", url: "file:///work/captcha.html" };

    expect(await note()).toBeUndefined();
  });

  it("says nothing where there is no window to ask", async () => {
    const sessionId = StoreId.newSessionId();
    const tab = browserTargetOf(StoreId.newTabId());
    noteTabCommand(
      browser,
      { tabId: tab, targetId: tab },
      { chatId: CHAT, sessionId },
    );

    expect(await humanCheckNote({ browser: {}, sessionId })).toBeUndefined();
  });
});
