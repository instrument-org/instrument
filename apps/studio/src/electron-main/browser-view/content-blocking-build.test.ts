import { FiltersEngine, Request } from "@ghostery/adblocker";
import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";

import { buildEngine } from "./content-blocking-build";

/** The worker as main starts it, from its source, which Node runs as it is. */
const start = (options: ConstructorParameters<typeof Worker>[1]) =>
  new Worker(new URL("content-blocking-worker.ts", import.meta.url), options);

/** The engine's resources as `fetchResources` answers them, with none in them. */
const NO_RESOURCES = JSON.stringify({ redirects: [], scriptlets: [] });

/** Lists long enough that parsing them on the thread asking would hold it up for a while. */
const LONG_LISTS = Array.from(
  { length: 150_000 },
  (_, at) =>
    `||ads-${at.toString()}.example^$third-party\nexample-${at.toString()}.com##.banner-${at.toString()}`,
).join("\n");

describe("buildEngine", () => {
  it("builds an engine that blocks what the lists name", async () => {
    const engine = FiltersEngine.deserialize(
      await buildEngine(start, {
        lists: "||ads.example^",
        resources: NO_RESOURCES,
      }),
    );
    const blocked = (url: string) =>
      engine.match(
        Request.fromRawDetails({
          sourceUrl: "https://news.example/",
          type: "script",
          url,
        }),
      ).match;
    expect([
      blocked("https://ads.example/a.js"),
      blocked("https://cdn.example/a.js"),
    ]).toEqual([true, false]);
  });

  it("leaves out a rule whose last option's pattern ends in a dollar sign", async () => {
    const engine = FiltersEngine.deserialize(
      await buildEngine(start, {
        lists: [
          String.raw`/^https:\/\/[a-z]{6,12}\.com\/$/$script,3p,to=com|de|in,ipaddress=/^64\.120\.1[34]$/`,
          String.raw`/^https:\/\/[a-z]{6,12}\.com\/$/$script,3p,to=com|de|in,header=etag:/^[0-9a-f]{32}$/`,
          String.raw`/^https:\/\/tracker\.example\/[a-z]+$/`,
        ].join("\n"),
        resources: NO_RESOURCES,
      }),
    );
    const blocked = (url: string) =>
      engine.match(
        Request.fromRawDetails({
          sourceUrl: "https://news.example/",
          type: "script",
          url,
        }),
      ).match;
    expect([
      blocked("https://news.example/index.js"),
      blocked("https://tracker.example/pixel"),
    ]).toEqual([false, true]);
  });

  // Parsing real lists takes seconds on a slow computer, during which a main
  // thread doing it answers nothing: no window loads and no call returns.
  it("leaves the thread that asks free while the lists are parsed", async () => {
    let longestGap = 0;
    let last = performance.now();
    const ticks = setInterval(() => {
      const now = performance.now();
      longestGap = Math.max(longestGap, now - last);
      last = now;
    }, 5);
    const parsing = performance.now();
    await buildEngine(start, { lists: LONG_LISTS, resources: NO_RESOURCES });
    const parsed = performance.now() - parsing;
    clearInterval(ticks);
    // Up to the answer, for a thread held up so long that no tick came.
    longestGap = Math.max(longestGap, performance.now() - last);
    expect(longestGap).toBeLessThan(parsed / 4);
  }, 60_000);
});
