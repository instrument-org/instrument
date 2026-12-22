import { describe, expect, it } from "vitest";

import {
  pickedToSetUp,
  readyShownFirst,
  readyToSetUp,
  setUpLineServices,
  setUpLineWords,
} from "./ready-to-set-up";

const entry = (slug: string) => ({ slug });
const named = (ready: { entry: { slug: string }; from: string }[]) =>
  ready.map(({ entry: { slug }, from }) => `${slug} (${from})`);

describe("readyToSetUp", () => {
  it("lists each service once, under the first place it was found", () => {
    expect(
      named(
        readyToSetUp({
          closed: [],
          fromBrowser: [entry("slack"), entry("costco"), entry("notion")],
          onThisComputer: [
            { entry: entry("notion") },
            { entry: entry("slack"), icon: "icon://slack-app" },
          ],
        }),
      ),
    ).toEqual(["notion (computer)", "slack (computer)", "costco (browser)"]);
  });

  it("draws a service found on this computer with the icon of its app here", () => {
    expect(
      readyToSetUp({
        closed: [],
        fromBrowser: [],
        onThisComputer: [
          { entry: entry("slack"), icon: "icon://slack-app" },
          { entry: entry("zoom"), icon: undefined },
        ],
      }),
    ).toEqual([
      { entry: entry("slack"), from: "computer", icon: "icon://slack-app" },
      { entry: entry("zoom"), from: "computer" },
    ]);
  });

  it("leaves a closed row out", () => {
    expect(
      named(
        readyToSetUp({
          closed: ["slack", "costco"],
          fromBrowser: [entry("costco"), entry("figma")],
          onThisComputer: [{ entry: entry("slack") }],
        }),
      ),
    ).toEqual(["figma (browser)"]);
  });
});

describe("readyShownFirst", () => {
  const ready = readyToSetUp({
    closed: [],
    fromBrowser: [entry("amazon"), entry("youtube")],
    onThisComputer: [{ entry: entry("slack") }, { entry: entry("zoom") }],
  });

  it("shows one from this computer ahead of the sites, so both kinds are seen", () => {
    expect(named(readyShownFirst(ready))).toEqual([
      "slack (computer)",
      "amazon (browser)",
      "youtube (browser)",
    ]);
  });
});

describe("pickedToSetUp", () => {
  it("keeps the list's order, less a service with an app here or none in the directory", () => {
    expect(
      pickedToSetUp({
        apps: [
          { service: "slack" },
          // Waiting since a chat set it up and never connected: still picked.
          { neverConnected: true, service: "notion" },
        ],
        listed: [entry("gmail"), entry("notion"), entry("slack")],
        toSetUp: ["notion", "slack", "gone", "gmail"],
      }).map(({ slug }) => slug),
    ).toEqual(["notion", "gmail"]);
  });
});

describe("setUpLineServices", () => {
  it("puts picks first and leaves out an app installed here and not used lately", () => {
    const ready = readyToSetUp({
      closed: [],
      connectedElsewhere: [
        { app: "asana", connectedOn: ["Laptop"], entry: entry("asana") },
      ],
      fromBrowser: [entry("linear")],
      onThisComputer: [{ entry: entry("slack") }, { entry: entry("zoom") }],
      picked: [entry("gmail")],
    });
    expect(named(setUpLineServices(ready, { usedLately: ["slack"] }))).toEqual([
      "gmail (setup)",
      "asana (elsewhere)",
      "slack (computer)",
      "linear (browser)",
    ]);
  });
});

describe("setUpLineWords", () => {
  const service = (name: string, from: "browser" | "setup") => ({
    entry: { name },
    from,
  });
  it.each([
    {
      services: [service("Gmail", "setup"), service("Notion", "setup")],
      words: "Finish setting up Gmail and Notion",
    },
    {
      services: [service("Gmail", "setup"), service("Linear", "browser")],
      words: "Set up Gmail and Linear",
    },
  ])("$words", ({ services, words }) => {
    expect(setUpLineWords(services)).toBe(words);
  });
});
