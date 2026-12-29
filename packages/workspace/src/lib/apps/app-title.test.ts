import { describe, expect, it } from "vitest";

import {
  appTitle,
  askedAppNames,
  askedAppRow,
  connectAppsTitle,
  type AskedApp,
  type TitledApp,
} from "./app-title";

const first: TitledApp = {
  account: "Harbor Desk",
  hasAccount: true,
  isNamedByPerson: false,
  name: "Mercury",
  service: "mercury",
  slug: "mercury",
};
const second: TitledApp = {
  ...first,
  account: undefined,
  slug: "mercury-second",
};

describe("appTitle", () => {
  it.each([
    ["an only account", first, [first], "Mercury"],
    [
      "an only account the person named",
      { ...first, isNamedByPerson: true },
      [first],
      "Mercury · Harbor Desk",
    ],
    ["an only account nobody named", second, [second], "Mercury"],
    ["one of two", first, [first, second], "Mercury · Harbor Desk"],
    [
      "one of two nobody named",
      second,
      [first, second],
      "Mercury · Unnamed account",
    ],
    [
      "one beside an account still being added",
      { ...first, account: undefined },
      [first, { ...second, neverConnected: true }],
      "Mercury",
    ],
    [
      "a further way of the same account",
      first,
      [first, { ...first, slug: "mercury.api" }],
      "Mercury",
    ],
    [
      "one that signs in to nothing",
      { ...second, hasAccount: false },
      [first, second],
      "Mercury",
    ],
  ] satisfies [string, TitledApp, TitledApp[], string][])(
    "titles %s",
    (_, app, all, title) => {
      expect(appTitle(app, all).title).toBe(title);
    },
  );
});

describe("a card's words", () => {
  const known: AskedApp = {
    name: "Gmail",
    slug: "gmail",
    title: "Gmail · sam@harbordesk.com",
  };
  const unknown: AskedApp = { another: true, name: "Gmail", slug: "gmail-2" };
  const notion: AskedApp = { name: "Notion", slug: "notion" };

  it.each([
    [
      "an account whose name is known",
      [known],
      "Connect Gmail · sam@harbordesk.com",
    ],
    ["one more account", [unknown], "Connect another Gmail account"],
    ["two of a service", [known, unknown], "Connect 2 Gmail accounts"],
    [
      "two services",
      [unknown, notion],
      "Connect another Gmail account and Notion",
    ],
    [
      "an app and a further way of it",
      [notion, { name: "Notion", slug: "notion.api" }],
      "Connect Notion",
    ],
    [
      "more than two services",
      [known, unknown, notion, { name: "Linear", slug: "linear" }],
      "Connect 4 apps",
    ],
  ] satisfies [string, AskedApp[], string][])(
    "asks for %s",
    (_, apps, title) => {
      expect(connectAppsTitle(apps)).toBe(title);
    },
  );

  it("tells two rows of one service apart before either has a name", () => {
    const two = [
      { name: "Gmail", slug: "gmail" },
      { name: "Gmail", slug: "gmail-2" },
    ];
    expect(two.map((app) => askedAppRow(app, two))).toEqual([
      "Gmail account",
      "Another Gmail account",
    ]);
    expect(askedAppNames(two)).toEqual(["2 Gmail accounts"]);
    expect(askedAppRow(notion, [notion, ...two])).toBe("Notion");
  });
});
