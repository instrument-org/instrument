import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { EventPublisherWithDropAlarm } from "./event-publisher-with-drop-alarm";

let name = 0;
const makePublisher = () =>
  new EventPublisherWithDropAlarm<{ tick: number }>({
    maxBufferedEvents: 3,
    // A key of its own, since the alarm gate warns once an hour per key.
    name: `test publisher ${String((name += 1))}`,
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EventPublisherWithDropAlarm", () => {
  it("warns once when a stalled subscriber drops past the cap, keeping the newest", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const publisher = makePublisher();
    const events = publisher.subscribe("tick");
    for (let tick = 1; tick <= 6; tick += 1) {
      publisher.publish("tick", tick);
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(
      /Events dropped: a subscriber to test publisher \d+ "tick" fell 3 events behind/,
    );
    const got: number[] = [];
    for (let left = 3; left > 0; left -= 1) {
      const next = await events.next();
      got.push(next.value);
    }
    expect(got).toEqual([4, 5, 6]);
    await events.return(undefined);
  });

  it("never warns for a subscriber that keeps up", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const publisher = makePublisher();
    const events = publisher.subscribe("tick");
    for (let tick = 1; tick <= 20; tick += 1) {
      const next = events.next();
      publisher.publish("tick", tick);
      expect((await next).value).toBe(tick);
    }
    publisher.publish("tick", 21);
    publisher.publish("tick", 22);
    publisher.publish("tick", 23);
    expect(warn).not.toHaveBeenCalled();
    await events.return(undefined);
    publisher.publish("tick", 24);
    expect(warn).not.toHaveBeenCalled();
  });

  it("delivers to listener subscriptions unbuffered", () => {
    const publisher = makePublisher();
    const heard: number[] = [];
    const stop = publisher.subscribe("tick", (tick) => heard.push(tick));
    publisher.publish("tick", 1);
    stop();
    publisher.publish("tick", 2);
    expect(heard).toEqual([1]);
  });
});

// The iterator subscription copies `@orpc/shared`'s `EventPublisher.subscribe`.
// A new version may change it: compare the two, then move this version on.
it("copies the subscribe of the oRPC version installed", () => {
  const server = createRequire(import.meta.url).resolve("@orpc/server");
  const shared = createRequire(server).resolve("@orpc/shared");
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(path.dirname(shared), "..", "package.json"), "utf8"),
  );
  expect(manifest).toMatchObject({ version: "1.16.1" });
});
