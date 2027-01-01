import { appAddressOfOpenPageLink } from "@instrument-org/shared";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { type AppWindowAsk } from "../windows/app-window-asks";
import { createArrivalOrder, openOutsideLink } from "./outside-links";

/**
 * Every shape of link something outside this repository sends the app: the
 * website, the API's sign-in pages, Slack cards and the open-in-instrument
 * skill, with the app's own sign-in page. Each must open something in this
 * build. A producer that starts sending a new shape adds it here, and sends
 * it only once the release people install reads it
 * (`docs/architecture/deep-links.md`).
 */
const SENT: [string, string][] = [
  // apps/web welcome pages and checkout return with no loopback port, the
  // desktop sign-in page's Open Instrument button
  ["Open Instrument with no port", "instrument://"],
  // apps/web apps/slack page
  ["the Slack app page", "instrument://app/slack"],
  // apps/web open page (appLinkFor), and pages Slack cards link through it
  ["one file", "instrument://file/Users/sam/plan.html"],
  ["a folder", "instrument://file/Users/sam/shots/"],
  [
    "a file whose name needs escaping",
    "instrument://file/Users/sam/a%2Bb%20%231%20100%25.html",
  ],
  [
    "a file with a non-ASCII name",
    "instrument://file/Users/s%C3%A1m/%E8%A8%88%E7%94%BB/%F0%9F%93%88.html",
  ],
  [
    "several files",
    "instrument://files?path=%2FUsers%2Fsam%2Fa.html&path=%2FUsers%2Fsam%2FMy%20Pages%2F",
  ],
  [
    "one file in a group",
    "instrument://files?path=%2FUsers%2Fsam%2Fplan.html&group=Plan",
  ],
  ["one file on a side", "instrument://files?left=%2FUsers%2Fsam%2Fplan.html"],
  ["a lone web page", "instrument://files?path=https%3A%2F%2Fexample.com%2F"],
  ["a lone chat", "instrument://files?path=instrument%3A%2F%2Fchat%2Fc_8f2k"],
  [
    "sides with a web page and a chat",
    "instrument://files?left=%2FUsers%2Fsam%2FPricing%2F&right=https%3A%2F%2Fwww.zendesk.com%2Fpricing&right=instrument%3A%2F%2Fchat%2Fc_8f2k&path=%2FUsers%2Fsam%2Fq4.xlsx&group=Pricing%20check",
  ],
  [
    "a file at a place in a group",
    "instrument://files?path=instrument%3A%2F%2Ffile%2FUsers%2Fsam%2Fboard.html%3Fframe%3D3&group=Board",
  ],
  ["a screen", "instrument://screen/help"],
  ["a settings section", "instrument://settings/skills"],
  ["an app's page", "instrument://app/gmail"],
  ["a skill", "instrument://skill/instrument:create-page"],
  ["a page by its id", "instrument://page/abcdefghijkl/linktokenlinktok"],
  [
    "a titled page",
    "instrument://page/q3-board-update-abcdefghijkl/linktokenlinktok",
  ],
  // apps/web open page (newChatLinkFor), which emails link to
  ["a new chat's words", "instrument://new?text=Set%20up%20my%20apps"],
  // apps/web open page (updateLinkFor), which emails link to for a fix
  ["an update", "instrument://update?version=3.1.8"],
  // the open-in-instrument skill
  ["a file from home", "instrument://file/~/Projects/plan.html"],
  ["a folder from home", "instrument://file/~/My%20Pages/"],
  [
    "a file at a place in its query",
    "instrument://file/~/wireframes/board.html?frame=3",
  ],
  [
    "a file at a place in its fragment",
    "instrument://file/~/wireframes/board.html#a%20%28b%29",
  ],
  [
    "several files from home",
    "instrument://files?path=~%2FMy%20Pages%2Fplan%20%28v2%29.html&path=~%2FMy%20Pages%2F",
  ],
  [
    "files in a group",
    "instrument://files?path=~%2Fwireframes%2Fcheckout-3.html&group=Checkout%20redesign",
  ],
  [
    "a place and a file in a group",
    "instrument://files?path=instrument%3A%2F%2Ffile%2F~%2Fwireframes%2Fboard.html%3Fframe%3D3&path=~%2Fwireframes%2Fnotes.md&group=Board",
  ],
  [
    "files in a group from a working folder",
    "instrument://files?path=~%2Fwireframes%2Fcheckout-3.html&group=Checkout%20redesign&cwd=~%2Fcode%2Fshop",
  ],
  [
    "files in a group in a named project",
    "instrument://files?path=~%2Fwireframes%2Fcheckout-3.html&group=Checkout%20redesign&project=Shop",
  ],
  [
    "sides from home",
    "instrument://files?left=~%2FProjects%2Fpricing%2Fdraft.md&right=~%2FProjects%2Fpricing%2Fsources%2F&right=https%3A%2F%2Fwww.zendesk.com%2Fpricing&right=instrument%3A%2F%2Fchat%2Fc_8f2k&group=Pricing%20check",
  ],
];

/** Release notes link the website's open page, read in the window as the address after its `#`. */
const OPEN_PAGE: string[] = [
  "https://tryinstrument.com/open#screen/help",
  "https://tryinstrument.com/open#screen/apps",
];

interface Computer {
  home: string;
  hostPaths: typeof path;
}

const MAC: Computer = { home: "/Users/sam", hostPaths: path.posix };
const WINDOWS: Computer = {
  home: String.raw`C:\Users\sam`,
  hostPaths: path.win32,
};

/** A link sent to a Mac as a Windows computer is sent it, each path with its drive. */
const sentToWindows = (url: string) =>
  url
    .replace("instrument://file/Users/", "instrument://file/C:/Users/")
    .replaceAll("file%2FUsers%2F", "file%2FC%3A%2FUsers%2F")
    .replaceAll("=%2FUsers%2F", "=C%3A%2FUsers%2F");

const no = () => Promise.resolve(false);

async function open(url: string, { home, hostPaths }: Computer = MAC) {
  const asked: AppWindowAsk[] = [];
  let cameForward = false;
  await openOutsideLink(url, {
    ask: (asks) => asked.push(...asks),
    checks: {
      fetchPage: () => Promise.resolve({ body: new Uint8Array() }),
      home,
      hostPaths,
      isDownloaded: no,
      isRefused: no,
      keepPage: (id) =>
        Promise.resolve(hostPaths.join(home, "Downloads", `${id}.html`)),
      projects: () => Promise.resolve([]),
      placeOf: (hostPath) =>
        Promise.resolve(hostPath.endsWith("/") ? "folder" : "other"),
    },
    comeForward: () => {
      cameForward = true;
    },
    gate: () => true,
    inOrder: createArrivalOrder(),
    log: () => undefined,
    waiting: () => 0,
  });
  return { asked, cameForward };
}

describe("links sent to the app from outside", () => {
  it.each(SENT)("opens %s", async (_, url) => {
    const { asked, cameForward } = await open(url);
    expect(cameForward || asked.length > 0).toBe(true);
    expect(asked.map((ask) => ask.type)).not.toContain("linkNotOpened");
  });

  it.each(SENT)("opens %s on Windows", async (_, url) => {
    const { asked, cameForward } = await open(sentToWindows(url), WINDOWS);
    expect(cameForward || asked.length > 0).toBe(true);
    expect(asked.map((ask) => ask.type)).not.toContain("linkNotOpened");
  });

  it.each(OPEN_PAGE)("reads %s as an address it opens", async (url) => {
    const address = appAddressOfOpenPageLink(url);
    expect(address).toBeDefined();
    const { asked } = await open(address ?? "");
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.map((ask) => ask.type)).not.toContain("linkNotOpened");
  });
});
