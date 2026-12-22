import { describe, expect, it } from "vitest";

import { configOverPort } from "../../../test/helpers/config-over-port";
import { type HistoryAction } from "../../actions/schema";

const PAGES: HistoryAction[] = [
  {
    at: "2026-11-27T09:40:00.000Z",
    kind: "page",
    title: "Today",
    url: "https://app.tasky.example/today",
  },
  {
    at: "2026-11-27T09:10:00.000Z",
    kind: "page",
    title: "Tasky",
    url: "https://tasky.example/",
  },
];

describe("what the person did, as the host reaches it through main", () => {
  it("reads the person's history, sites, site data and location across a port", async () => {
    const ranges: unknown[] = [];
    const served = configOverPort({
      approximateLocation: () =>
        Promise.resolve({ city: "Lisbon", country: "PT" }),
      browserHasSiteData: (addresses) =>
        Promise.resolve(addresses.includes("https://tasky.example/")),
      captureException: () => undefined,
      readBrowserSites: () =>
        Promise.resolve([
          {
            cookies: 3,
            hosts: ["tasky.example"],
            setUpAs: [],
            site: "tasky.example",
            siteData: ["Local Storage"],
            visits: { agent: 0, user: 2 },
          },
        ]),
      readPersonHistory: (range) => {
        ranges.push(range);
        return Promise.resolve(PAGES.slice(0, range.limit));
      },
    });

    expect(
      await served.readPersonHistory?.({ limit: 1, since: 0, until: 10 }),
    ).toEqual(PAGES.slice(0, 1));
    expect(ranges).toEqual([{ limit: 1, since: 0, until: 10 }]);
    expect(await served.approximateLocation?.()).toEqual({
      city: "Lisbon",
      country: "PT",
    });
    expect(await served.browserHasSiteData?.(["https://tasky.example/"])).toBe(
      true,
    );
    expect(
      (await served.readBrowserSites?.())?.map(({ site }) => site),
    ).toEqual(["tasky.example"]);
  });

  it("leaves the history out where main has none to read", () => {
    const served = configOverPort(
      {
        captureException: () => undefined,
        readPersonHistory: () => Promise.resolve(PAGES),
      },
      { hasPersonHistory: false },
    );

    expect(served.readPersonHistory).toBeUndefined();
  });

  it("tells main the words of a sent message, in the order they were sent", async () => {
    const told: string[] = [];
    const served = configOverPort({
      captureException: () => undefined,
      lookUpSentLinkTitles: (text) => {
        told.push(text);
      },
    });

    served.lookUpSentLinkTitles?.("see https://tasky.example");
    served.lookUpSentLinkTitles?.("and https://app.tasky.example");

    await expect
      .poll(() => told)
      .toEqual(["see https://tasky.example", "and https://app.tasky.example"]);
  });
});
