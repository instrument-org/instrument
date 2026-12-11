import { describe, expect, it, vi } from "vitest";

import { createLocationCache, LOCATION_KEPT_MS } from "./location";

vi.mock(import("electron"), () => ({ powerMonitor: { on: vi.fn() } }) as never);
// The real headers read the app's version from Electron, which this test has none of.
vi.mock(import("./headers"), () => ({ getPlatformApiHeaders: vi.fn() }));

const LISBON = { city: "Lisbon", country: "PT" };
const PORTO = { city: "Porto", country: "PT" };

function cacheWith(...answers: (() => Promise<unknown>)[]) {
  let clock = 0;
  const lookUp = vi.fn(
    answers.reduce(
      (mock, answer) => mock.mockImplementationOnce(answer as never),
      vi.fn(),
    ),
  );
  const cache = createLocationCache({
    lookUp: lookUp as never,
    now: () => clock,
  });
  return {
    cache,
    lookUp,
    pass: (ms: number) => {
      clock += ms;
    },
  };
}

describe("the location cache", () => {
  it("asks the platform once an hour", async () => {
    const { cache, lookUp, pass } = cacheWith(
      () => Promise.resolve(LISBON),
      () => Promise.resolve(PORTO),
    );
    expect(await cache.get()).toEqual(LISBON);
    pass(LOCATION_KEPT_MS - 1);
    expect(await cache.get()).toEqual(LISBON);
    expect(lookUp).toHaveBeenCalledOnce();
    pass(1);
    expect(await cache.get()).toEqual(PORTO);
    expect(lookUp).toHaveBeenCalledTimes(2);
  });

  it("asks again after a wake from sleep forgets it", async () => {
    const { cache, lookUp } = cacheWith(
      () => Promise.resolve(LISBON),
      () => Promise.resolve(PORTO),
    );
    expect(await cache.get()).toEqual(LISBON);
    cache.forget();
    expect(await cache.get()).toEqual(PORTO);
    expect(lookUp).toHaveBeenCalledTimes(2);
  });

  it("keeps a found-nothing answer, and tries a failed lookup again", async () => {
    const { cache, lookUp } = cacheWith(
      () => Promise.reject(new Error("offline")),
      () => Promise.resolve("none"),
    );
    expect(await cache.get()).toBeUndefined();
    expect(await cache.get()).toBeUndefined();
    expect(await cache.get()).toBeUndefined();
    expect(lookUp).toHaveBeenCalledTimes(2);
  });

  it("shares one lookup between asks that arrive together", async () => {
    const { cache, lookUp } = cacheWith(() => Promise.resolve(LISBON));
    const both = await Promise.all([cache.get(), cache.get()]);
    expect(both).toEqual([LISBON, LISBON]);
    expect(lookUp).toHaveBeenCalledOnce();
  });

  it("never keeps a lookup that a wake overtook", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { cache, lookUp } = cacheWith(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      () => Promise.resolve(PORTO),
    );
    const before = cache.get();
    cache.forget();
    finish(LISBON);
    expect(await before).toEqual(LISBON);
    expect(await cache.get()).toEqual(PORTO);
    expect(lookUp).toHaveBeenCalledTimes(2);
  });

  it("reads what a lookup found without asking the platform, while it stands", async () => {
    const { cache, lookUp, pass } = cacheWith(() => Promise.resolve(LISBON));
    expect(cache.kept()).toBeUndefined();
    expect(lookUp).not.toHaveBeenCalled();
    await cache.get();
    expect(cache.kept()).toEqual(LISBON);
    pass(LOCATION_KEPT_MS);
    expect(cache.kept()).toBeUndefined();
    expect(lookUp).toHaveBeenCalledOnce();
  });
});
