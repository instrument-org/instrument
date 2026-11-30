import { describe, expect, it } from "vitest";

import { readyShownFirst, readyToSetUp } from "./ready-to-set-up";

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
          putAside: [entry("notion")],
        }),
      ),
    ).toEqual(["notion (setup)", "slack (computer)", "costco (browser)"]);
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
        putAside: [],
      }),
    ).toEqual([
      { entry: entry("slack"), from: "computer", icon: "icon://slack-app" },
      { entry: entry("zoom"), from: "computer" },
    ]);
  });

  it("leaves a closed row out of what was found here, and lists one put aside since all the same", () => {
    expect(
      named(
        readyToSetUp({
          closed: ["slack", "costco", "notion"],
          fromBrowser: [entry("costco"), entry("figma")],
          onThisComputer: [{ entry: entry("slack") }],
          putAside: [entry("notion")],
        }),
      ),
    ).toEqual(["notion (setup)", "figma (browser)"]);
  });
});

describe("readyShownFirst", () => {
  const ready = readyToSetUp({
    closed: [],
    fromBrowser: [entry("amazon"), entry("youtube")],
    onThisComputer: [{ entry: entry("slack") }, { entry: entry("zoom") }],
    putAside: [],
  });

  it("shows one from this computer ahead of the sites, so both kinds are seen", () => {
    expect(named(readyShownFirst(ready))).toEqual([
      "slack (computer)",
      "amazon (browser)",
      "youtube (browser)",
    ]);
  });

  it("puts what the person set aside ahead of what was found", () => {
    const withSetup = readyToSetUp({
      closed: [],
      fromBrowser: [entry("amazon")],
      onThisComputer: [{ entry: entry("slack") }, { entry: entry("zoom") }],
      putAside: [entry("notion")],
    });
    expect(named(readyShownFirst(withSetup, 4))).toEqual([
      "notion (setup)",
      "slack (computer)",
      "amazon (browser)",
      "zoom (computer)",
    ]);
  });
});
