import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { env, prefs, publish } = vi.hoisted(() => ({
  env: { version: "2.0.12" },
  prefs: { releaseChannel: undefined as string | undefined },
  publish: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getVersion: () => env.version, isPackaged: true },
}));
vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => ({ get: () => prefs.releaseChannel }),
}));
vi.mock("@/electron-main/rpc/publisher", () => ({ publisher: { publish } }));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));

const fetchMock = vi.fn<typeof fetch>();

/** A fresh copy of the module, so nothing is found and the card is unspent. */
async function load() {
  vi.resetModules();
  return import("./instrument-3");
}

/** The merged Mac feed the publish job writes, as JSON. */
const macFeed = (version: string) =>
  JSON.stringify({
    files: [{ url: `Instrument-${version}-arm64-mac.zip` }],
    version,
  });

describe("instrument 3", () => {
  beforeAll(async () => {
    await load();
  }, 30_000);

  beforeEach(() => {
    env.version = "2.0.12";
    prefs.releaseChannel = undefined;
    publish.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    return () => {
      vi.unstubAllGlobals();
    };
  });

  it.each([
    ["the merged JSON feed", macFeed("3.0.0"), "3.0.0"],
    [
      "electron-builder's YAML",
      "version: 3.0.0\nfiles:\n  - url: a.zip\n",
      "3.0.0",
    ],
    ["quoted YAML", "version: '3.0.1'\n", "3.0.1"],
    ["JSON with no version", "{}", undefined],
    ["an error page", "<html>Not found</html>", undefined],
  ])("reads the version from %s", async (_case, text, version) => {
    const { feedVersion } = await load();
    expect(feedVersion(text)).toBe(version);
  });

  it.each([
    ["3.0 for a 2.0 build", "3.0.0", "2.0.12", "3.0.0"],
    [
      "a 3.0 beta for a 2.1 beta",
      "3.0.0-beta.3",
      "2.1.0-beta.22",
      "3.0.0-beta.3",
    ],
    ["a later 3.x", "3.2.1", "2.0.12", "3.2.1"],
    ["nothing while the feed is still on 2.x", "2.0.13", "2.0.12", undefined],
    [
      "nothing to a build already on it",
      "3.0.0-beta.2",
      "3.0.0-beta.2",
      undefined,
    ],
    ["nothing older than the build", "3.0.0-beta.0", "3.0.0-beta.1", undefined],
  ])("offers %s", async (_case, served, running, offered) => {
    const { instrument3Version } = await load();
    expect(instrument3Version(macFeed(served), running)).toBe(offered);
  });

  it.each([
    ["darwin", true],
    ["win32", false],
    ["linux", false],
  ])("reads the feed on %s: %s", async (platform, reads) => {
    const original = process.platform;
    Object.defineProperty(process, "platform", { value: platform });
    try {
      const { readsInstrument3Feed } = await load();
      expect(readsInstrument3Feed()).toBe(reads);
    } finally {
      Object.defineProperty(process, "platform", { value: original });
    }
  });

  it.each([
    [undefined, "https://releases.instrument.work/mac/latest-mac.yml"],
    ["beta", "https://releases.instrument.work/mac/beta-mac.yml"],
  ])(
    "reads the feed of the channel the updater reads (%s)",
    async (chosen, url) => {
      prefs.releaseChannel = chosen;
      const instrument3 = await load();
      fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));

      await instrument3.checkInstrument3Feed();

      expect(String(fetchMock.mock.calls[0]?.[0])).toBe(url);
    },
  );

  it.each([
    [undefined, "https://instrument.work/download"],
    ["beta", "https://instrument.work/download?channel=beta"],
    ["alpha", "https://instrument.work/download?channel=alpha"],
  ])(
    "offers the download page of the channel the updater reads (%s)",
    async (chosen, downloadUrl) => {
      prefs.releaseChannel = chosen;
      const instrument3 = await load();
      fetchMock.mockResolvedValueOnce(new Response(macFeed("3.0.0")));

      await instrument3.checkInstrument3Feed();

      expect(instrument3.instrument3Release()?.downloadUrl).toBe(downloadUrl);
    },
  );

  it("shows nothing until the feed lists 3.x, then offers the download once per launch", async () => {
    const instrument3 = await load();

    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    await instrument3.checkInstrument3Feed();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await instrument3.checkInstrument3Feed();
    expect(instrument3.instrument3Release()).toBeNull();
    expect(instrument3.claimInstrument3Card()).toBe(false);
    expect(publish).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(new Response(macFeed("3.0.0")));
    await instrument3.checkInstrument3Feed();
    expect(instrument3.instrument3Release()).toEqual({
      downloadUrl: "https://instrument.work/download",
      version: "3.0.0",
    });
    expect(publish).toHaveBeenCalledExactlyOnceWith("notices.updated", null);
    expect(instrument3.claimInstrument3Card()).toBe(true);
    expect(instrument3.claimInstrument3Card()).toBe(false);
  });
});
