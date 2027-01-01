import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  currentPosition,
  locationAccess,
} from "@/electron-main/lib/mac-native";

import {
  askMacForLocation,
  createLocationCache,
  keptPersonLocation,
  LOCATION_KEPT_MS,
  personLocation,
} from "./location";

vi.mock(import("@/electron-main/lib/mac-native"), () => ({
  currentPosition: vi.fn(),
  locationAccess: vi.fn(),
}));

vi.mock(import("electron"), () => ({ powerMonitor: { on: vi.fn() } }) as never);
vi.mock(import("./base-url"), () => ({
  platformApiBaseUrl: () => "https://api.test",
}));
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

describe("where the computer is", () => {
  const EXACT = {
    accuracyMeters: 35,
    ...LISBON,
    latitude: 38.7139,
    longitude: -9.1394,
  };
  const byAddress = vi.fn(() => Promise.resolve(Response.json(PORTO)));

  beforeEach(() => {
    vi.stubGlobal("process", { ...process, platform: "darwin" });
    vi.stubGlobal("fetch", byAddress);
    byAddress.mockClear();
    vi.mocked(currentPosition).mockReset().mockResolvedValue(EXACT);
    vi.mocked(locationAccess).mockReset().mockResolvedValue("allowed");
  });
  afterEach(async () => {
    // Drops the position the module keeps between tests.
    vi.mocked(locationAccess).mockResolvedValue("denied");
    await personLocation();
    vi.unstubAllGlobals();
  });

  it("is its own position where macOS already lets the app have it", async () => {
    expect(await personLocation()).toEqual(EXACT);
    expect(keptPersonLocation()).toEqual(EXACT);
    expect(byAddress).not.toHaveBeenCalled();
    expect(locationAccess).toHaveBeenCalledWith({ request: false });
  });

  it.each([
    ["denied", PORTO],
    ["not-asked", { ...PORTO, canBeExact: true }],
  ] as const)(
    "is the estimate, with no position read or kept, once macOS says %s",
    async (access, estimate) => {
      await personLocation();
      vi.mocked(currentPosition).mockClear();
      vi.mocked(locationAccess).mockResolvedValue(access);
      expect(await personLocation()).toEqual(estimate);
      expect(keptPersonLocation()).toEqual(PORTO);
      expect(currentPosition).not.toHaveBeenCalled();
    },
  );

  it("goes on without macOS's answer after a minute", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(locationAccess).mockReturnValue(new Promise(() => undefined));
      const asked = askMacForLocation();
      await vi.advanceTimersByTimeAsync(60_000);
      await asked;
      expect(locationAccess).toHaveBeenCalledWith({ request: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["finds none", undefined],
    [
      "finds one with no place name",
      { accuracyMeters: 35, latitude: 0, longitude: 0 },
    ],
  ])("is the estimate when the Mac %s", async (_, position) => {
    vi.mocked(currentPosition).mockResolvedValue(position);
    expect(await personLocation()).toEqual(PORTO);
    expect(keptPersonLocation()).toEqual(PORTO);
  });
});
