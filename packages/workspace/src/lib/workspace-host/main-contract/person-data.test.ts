import { describe, expect, it } from "vitest";

import { servicesOverPort } from "../../../test/helpers/services-over-port";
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
    const { personData } = servicesOverPort({
      personData: {
        approximateLocation: () =>
          Promise.resolve({ city: "Lisbon", country: "PT" }),
        browserHasSiteData: (addresses) =>
          Promise.resolve(addresses.includes("https://tasky.example/")),
        readBrowserSites: () =>
          Promise.resolve([
            {
              cookies: 3,
              hosts: ["tasky.example"],
              site: "tasky.example",
              siteData: ["Local Storage"],
              visits: { agent: 0, user: 2 },
            },
          ]),
        readPersonHistory: (range) => {
          ranges.push(range);
          return Promise.resolve(PAGES.slice(0, range.limit));
        },
      },
    });

    expect(
      await personData.readPersonHistory?.({ limit: 1, since: 0, until: 10 }),
    ).toEqual(PAGES.slice(0, 1));
    expect(ranges).toEqual([{ limit: 1, since: 0, until: 10 }]);
    expect(await personData.approximateLocation?.()).toEqual({
      city: "Lisbon",
      country: "PT",
    });
    expect(
      await personData.browserHasSiteData?.(["https://tasky.example/"]),
    ).toBe(true);
    expect(
      (await personData.readBrowserSites?.())?.map(({ site }) => site),
    ).toEqual(["tasky.example"]);
  });

  it("leaves the history out where main has none to read", () => {
    const { personData } = servicesOverPort(
      { personData: { readPersonHistory: () => Promise.resolve(PAGES) } },
      { hasPersonHistory: false },
    );

    expect(personData.readPersonHistory).toBeUndefined();
  });
});
