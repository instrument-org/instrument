import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as CloudDownload from "./cloud-download";
import type * as Dataless from "./dataless";
import type * as MacNative from "./mac-native";

vi.mock("./dataless", () => ({
  isDatalessAsync: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("./mac-native", () => ({
  downloadPercent: vi.fn(async () => undefined),
  requestDownload: vi.fn(async () => undefined),
}));

let folder: string;
let CLOUD_DOWNLOAD_MAX_BYTES: number;
let cloudDownloads: typeof CloudDownload.cloudDownloads;
let downloadFromCloud: typeof CloudDownload.downloadFromCloud;
let downloadToRead: typeof CloudDownload.downloadToRead;
let downloadOpened: typeof CloudDownload.downloadOpened;
let isOpenedPastCap: typeof CloudDownload.isOpenedPastCap;
let onCloudDownloadsChange: typeof CloudDownload.onCloudDownloadsChange;
let isDatalessAsync: typeof Dataless.isDatalessAsync;
let downloadPercent: typeof MacNative.downloadPercent;
let requestDownload: typeof MacNative.requestDownload;

// A fresh module for each test, so a progress loop one test leaves running
// never answers for the next.
beforeEach(async () => {
  vi.resetModules();
  ({
    CLOUD_DOWNLOAD_MAX_BYTES,
    cloudDownloads,
    downloadFromCloud,
    downloadOpened,
    downloadToRead,
    isOpenedPastCap,
    onCloudDownloadsChange,
  } = await import("./cloud-download"));
  ({ isDatalessAsync } = await import("./dataless"));
  ({ downloadPercent, requestDownload } = await import("./mac-native"));
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "cloud-download-"));
  vi.mocked(isDatalessAsync).mockReset().mockResolvedValue(true);
  vi.mocked(downloadPercent).mockReset().mockResolvedValue(undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(folder, { force: true, recursive: true });
});

async function fileOf(name: string, size = 10) {
  const file = path.join(folder, name);
  await fs.writeFile(file, "");
  await fs.truncate(file, size);
  return file;
}

/** Opens that wait until `releaseAll` lets them through. */
function holdOpens() {
  const open = fs.open.bind(fs);
  const releases: (() => void)[] = [];
  let inFlight = 0;
  const spy = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
    inFlight += 1;
    await new Promise<void>((resolve) => releases.push(resolve));
    inFlight -= 1;
    return open(...args);
  });
  return {
    /** Lets every open through until `count` have been made and all are done. */
    releaseAll: async (count: number) => {
      while (spy.mock.calls.length < count || inFlight > 0) {
        releases.splice(0).forEach((release) => release());
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
    spy,
  };
}

describe("downloadFromCloud", () => {
  it("reads a file kept in the cloud and leaves one already here", async () => {
    const opens = vi.spyOn(fs, "open");
    const inCloud = await fileOf("in-cloud.png");
    const here = await fileOf("here.png");
    vi.mocked(isDatalessAsync).mockImplementation((file) =>
      Promise.resolve(file === inCloud),
    );

    await expect(downloadFromCloud(inCloud)).resolves.toBe(true);
    await expect(downloadFromCloud(here)).resolves.toBe(false);
    expect(opens.mock.calls.map(([file]) => file)).toEqual([inCloud]);
  });

  it("leaves a file past the size cap to download when it is read", async () => {
    const opens = vi.spyOn(fs, "open");
    const film = await fileOf("film.mov", CLOUD_DOWNLOAD_MAX_BYTES + 1);

    await expect(downloadFromCloud(film)).resolves.toBe(false);
    expect(opens).not.toHaveBeenCalled();
  });

  it("downloads four files at a time and asks once for a file asked twice", async () => {
    const opens = holdOpens();
    const files = await Promise.all(
      ["a", "b", "c", "d", "e", "f"].map((name) => fileOf(`${name}.png`)),
    );

    const downloads = [...files, files[0]!].map((file) =>
      downloadFromCloud(file),
    );
    await vi.waitFor(() => {
      expect(opens.spy).toHaveBeenCalledTimes(4);
    });
    for (let tick = 0; tick < 5; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(opens.spy).toHaveBeenCalledTimes(4);
    await opens.releaseAll(6);

    await expect(Promise.all(downloads)).resolves.toEqual(
      Array.from({ length: 7 }, () => true),
    );
    expect(opens.spy).toHaveBeenCalledTimes(6);
  });
});

describe("downloadToRead", () => {
  it("waits for a file of any size in the turns downloads take, and for none already here", async () => {
    const opens = holdOpens();
    const here = await fileOf("here.png");
    const film = await fileOf("film.mov", CLOUD_DOWNLOAD_MAX_BYTES + 1);
    const pictures = await Promise.all(
      ["a", "b", "c", "d"].map((name) => fileOf(`${name}.png`)),
    );
    vi.mocked(isDatalessAsync).mockImplementation((file) =>
      Promise.resolve(file !== here),
    );

    const downloads = pictures.map((file) => downloadFromCloud(file));
    await vi.waitFor(() => {
      expect(opens.spy).toHaveBeenCalledTimes(4);
    });
    const reads = [film, film].map((file) => downloadToRead(file));
    await expect(downloadToRead(here)).resolves.toBe(false);
    expect(opens.spy).toHaveBeenCalledTimes(4);

    await opens.releaseAll(5);
    await expect(Promise.all(reads)).resolves.toEqual([true, true]);
    await Promise.all(downloads);
    expect(opens.spy).toHaveBeenCalledTimes(5);
  });

  it("fails as the read does, and gives its turn back", async () => {
    const files = await Promise.all(
      ["a", "b", "c", "d", "e"].map((name) => fileOf(`${name}.png`)),
    );
    vi.spyOn(fs, "open").mockRejectedValue(new Error("offline"));
    for (const file of files) {
      await expect(downloadToRead(file)).rejects.toThrow("offline");
    }
  });
});

describe("cloudDownloads", () => {
  it("lists a file being read down with how much is here, until it is", async () => {
    const opens = holdOpens();
    const file = await fileOf("photo.png");
    vi.mocked(downloadPercent).mockResolvedValue(40);
    const listener = vi.fn();
    const stop = onCloudDownloadsChange(listener);

    const download = downloadFromCloud(file);
    await vi.waitFor(() => {
      expect(cloudDownloads()).toEqual([
        { path: file, percent: 40, size: 10, startedAt: expect.any(Number) },
      ]);
    });
    await opens.releaseAll(1);
    await download;

    expect(cloudDownloads()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it("lists nothing for a file the system says nothing of", async () => {
    const opens = holdOpens();
    const file = await fileOf("elsewhere.png");

    const download = downloadFromCloud(file);
    await vi.waitFor(() => {
      expect(downloadPercent).toHaveBeenCalledWith(file);
    });
    expect(cloudDownloads()).toEqual([]);
    await opens.releaseAll(1);
    await download;
  });

  it("follows a file asked for past the cap until it is here", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const film = await fileOf("film.mov", CLOUD_DOWNLOAD_MAX_BYTES + 1);
    vi.mocked(downloadPercent).mockResolvedValue(10);

    await downloadOpened(film);
    expect(requestDownload).toHaveBeenCalledWith(film);
    await vi.advanceTimersByTimeAsync(0);
    expect(downloadPercent).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(cloudDownloads()).toMatchObject([{ path: film, percent: 10 }]);
    });
    vi.mocked(downloadPercent).mockResolvedValue(60);
    await vi.advanceTimersByTimeAsync(500);
    expect(cloudDownloads()).toMatchObject([{ path: film, percent: 60 }]);

    vi.mocked(isDatalessAsync).mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(cloudDownloads()).toEqual([]);
    expect(isOpenedPastCap(film)).toBe(false);
    vi.useRealTimers();
  });
});
