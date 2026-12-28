import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { browserTargetOf } from "../types";
import { runtimeLayout } from "./runtime-dir";
import { shellPath } from "./shell-path";
import {
  guideForHost,
  resetSiteGuidesForTest,
  siteGuideHosts,
  siteGuideNote,
  siteGuideNoteFor,
} from "./site-guides";
import { noteTabCommand } from "./tab-activity";
import { workspacePlaces } from "./workspace-places";
import { createStubBrowserConfig } from "../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

const CHAT = ChatIdSchema.parse("2026-12-02-guides");

function guide(name: string, hosts: string): string {
  return `---\nname: ${name}\ndescription: Using ${name}.\nmetadata:\n  hosts: "${hosts}"\n---\n\n# ${name}\n`;
}

function sitesDir(): string {
  return runtimeLayout(workspacePlaces().runtimeDir).sites;
}

/** A session that drove one tab, whose page is at `page.address`. */
function driven() {
  const sessionId = StoreId.newSessionId();
  const tab = browserTargetOf(StoreId.newTabId());
  noteTabCommand(
    browser,
    { tabId: tab, targetId: tab },
    { chatId: CHAT, sessionId },
  );
  const page: { address: string | undefined } = { address: undefined };
  const note = () =>
    siteGuideNote({
      browser: { getTargetAddress: () => page.address },
      sessionId,
    });
  return { note, page };
}

beforeEach(() => {
  resetSiteGuidesForTest();
  fs.rmSync(sitesDir(), { force: true, recursive: true });
  for (const [name, hosts] of [
    ["amazon", "amazon.com"],
    ["shop", "shop.example.com example.org"],
  ] as const) {
    fs.mkdirSync(path.join(sitesDir(), name), { recursive: true });
    fs.writeFileSync(
      path.join(sitesDir(), name, "SKILL.md"),
      guide(name, hosts),
    );
  }
});

describe("siteGuideHosts", () => {
  it("reads the space-separated hosts in the frontmatter's metadata", () => {
    expect(siteGuideHosts(guide("a", "Amazon.com  smile.amazon.com"))).toEqual([
      "amazon.com",
      "smile.amazon.com",
    ]);
  });

  it("reads none from a skill without them", () => {
    expect(siteGuideHosts("---\nname: a\ndescription: b\n---\nbody")).toEqual(
      [],
    );
    expect(siteGuideHosts("no frontmatter")).toEqual([]);
  });
});

describe("guideForHost", () => {
  const byHost = new Map([
    ["amazon.com", "/sites/amazon"],
    ["shop.example.com", "/sites/shop"],
  ]);

  it.each([
    ["amazon.com", "amazon.com"],
    ["www.amazon.com", "amazon.com"],
    ["WWW.AMAZON.COM.", "amazon.com"],
    ["shop.example.com", "shop.example.com"],
  ])("finds the guide for %s", (hostname, host) => {
    expect(guideForHost(byHost, hostname)?.host).toBe(host);
  });

  it.each(["example.com", "amazon.com.evil.net", "notamazon.com", "com"])(
    "finds none for %s",
    (hostname) => {
      expect(guideForHost(byHost, hostname)).toBeUndefined();
    },
  );
});

describe("siteGuideNote", () => {
  it("shows a short guide for the tab's site whole", async () => {
    const { note, page } = driven();
    page.address = "https://www.amazon.com/s?k=bird+bath";

    expect((await note())?.replace(shellPath(sitesDir()), "<sites>"))
      .toMatchInlineSnapshot(`
      "The guide to amazon.com (\`<sites>/amazon/SKILL.md\`), for working on the site:

      # amazon
      "
    `);
  });

  it("points at a long guide", async () => {
    fs.writeFileSync(
      path.join(sitesDir(), "amazon", "SKILL.md"),
      `${guide("amazon", "amazon.com")}${"Search by address.\n".repeat(200)}`,
    );
    const { note, page } = driven();
    page.address = "https://www.amazon.com/";

    expect((await note())?.replace(shellPath(sitesDir()), "<sites>"))
      .toMatchInlineSnapshot(`
      "There is a guide to amazon.com at \`<sites>/amazon/SKILL.md\`: read it before going further on the site, and the files it names when your task needs them.
      "
    `);
  });

  it("says it once per session and site, and again after 30 more commands", async () => {
    const { note, page } = driven();
    page.address = "https://www.amazon.com/";
    expect(await note()).toContain("amazon.com");

    page.address = "https://www.amazon.com/dp/B000000000";
    for (let i = 0; i < 30; i++) {
      expect(await note()).toBeUndefined();
    }
    expect(await note()).toContain("amazon.com");
  });

  it("tells each session of its own", async () => {
    const first = driven();
    const second = driven();
    first.page.address = second.page.address = "https://amazon.com/";

    expect(await first.note()).toContain("amazon.com");
    expect(await second.note()).toContain("amazon.com");
  });

  it("tells of another site's guide when the tab moves there", async () => {
    const { note, page } = driven();
    page.address = "https://amazon.com/";
    await note();

    page.address = "https://example.org/cart";
    expect(await note()).toContain("example.org");
  });

  it("says nothing for a site with no guide or a page with no web host", async () => {
    const { note, page } = driven();
    page.address = "https://example.com/";
    expect(await note()).toBeUndefined();

    page.address = "file:///work/amazon.com/index.html";
    expect(await note()).toBeUndefined();

    page.address = undefined;
    expect(await note()).toBeUndefined();
  });

  it("counts a fetch of a site as the browser's commands do", async () => {
    const { note, page } = driven();
    page.address = "https://www.amazon.com/";
    const sessionId = StoreId.newSessionId();
    expect(
      await siteGuideNoteFor({
        address: "https://amazon.com/s?k=a",
        sessionId,
      }),
    ).toContain("amazon.com");
    expect(
      await siteGuideNoteFor({
        address: "https://amazon.com/dp/B0",
        sessionId,
      }),
    ).toBeUndefined();
    // Another session has its own count.
    expect(await note()).toContain("amazon.com");
  });

  it("reads the guides again while there were none", async () => {
    fs.rmSync(sitesDir(), { force: true, recursive: true });
    const { note, page } = driven();
    page.address = "https://amazon.com/";
    expect(await note()).toBeUndefined();

    fs.mkdirSync(path.join(sitesDir(), "amazon"), { recursive: true });
    fs.writeFileSync(
      path.join(sitesDir(), "amazon", "SKILL.md"),
      guide("amazon", "amazon.com"),
    );
    expect(await note()).toContain("amazon.com");
  });
});
