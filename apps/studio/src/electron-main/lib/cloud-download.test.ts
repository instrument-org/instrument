import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as CloudDownload from "./cloud-download";
import type * as Dataless from "./dataless";
import type * as MacNative from "./mac-native";

// The global timer, which fake timers replace and this module's own they don't.
vi.mock("node:timers/promises", () => ({
  setTimeout: (ms: number) =>
    new Promise<void>((resolve) => {
      // oxlint-disable-next-line studio/no-real-wait -- the wait of the code under test, on fake timers where one is long
      setTimeout(resolve, ms);
    }),
}));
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
  vi.mocked(requestDownload).mockReset().mockResolvedValue(undefined);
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
  it("waits for a file in the turns downloads take, and for none already here", async () => {
    const opens = holdOpens();
    const here = await fileOf("here.png");
    const note = await fileOf("note.md");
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
    const reads = [note, note].map((file) => downloadToRead(file));
    await expect(downloadToRead(here)).resolves.toBe(false);
    expect(opens.spy).toHaveBeenCalledTimes(4);

    await opens.releaseAll(5);
    await expect(Promise.all(reads)).resolves.toEqual([true, true]);
    await Promise.all(downloads);
    expect(opens.spy).toHaveBeenCalledTimes(5);
  });

  it("leaves the turns to other files while films past the cap download", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const opens = vi.spyOn(fs, "open");
    const films = await Promise.all(
      ["a", "b", "c", "d"].map((name) =>
        fileOf(`${name}.mov`, CLOUD_DOWNLOAD_MAX_BYTES + 1),
      ),
    );
    const note = await fileOf("note.md");
    const inCloud = new Set([...films, note]);
    vi.mocked(isDatalessAsync).mockImplementation((file) =>
      Promise.resolve(inCloud.has(file)),
    );
    await downloadOpened(films[0]!);

    const reads = Promise.all(films.map((film) => downloadToRead(film)));
    await vi.waitFor(() => {
      expect(requestDownload).toHaveBeenCalledTimes(4);
    });
    expect(films.every((film) => isOpenedPastCap(film))).toBe(true);
    await expect(downloadToRead(note)).resolves.toBe(true);
    expect(opens.mock.calls.map(([file]) => file)).toEqual([note]);

    inCloud.clear();
    await vi.advanceTimersByTimeAsync(500);
    await expect(reads).resolves.toEqual([true, true, true, true]);
    vi.useRealTimers();
  });

  it("reads a film past the cap that its service won't be asked for", async () => {
    const opens = vi.spyOn(fs, "open");
    const film = await fileOf("film.mov", CLOUD_DOWNLOAD_MAX_BYTES + 1);
    vi.mocked(requestDownload).mockRejectedValueOnce(new Error("refused"));

    await expect(downloadToRead(film)).resolves.toBe(true);
    expect(opens).toHaveBeenCalledOnce();
  });

  it("drops a file waiting its turn once everyone who asked has gone", async () => {
    const opens = holdOpens();
    const stats = vi.spyOn(fs, "stat");
    const [a, b, c, d, left, shared] = await Promise.all(
      ["a", "b", "c", "d", "left", "shared"].map((name) =>
        fileOf(`${name}.png`),
      ),
    );
    const page = new AbortController();
    const reads = [a, b, c, d].map((file) => downloadToRead(file!));
    await vi.waitFor(() => {
      expect(opens.spy).toHaveBeenCalledTimes(4);
    });
    reads.push(downloadToRead(shared!));
    const gone = Promise.allSettled(
      [left, left, shared].map((file) => downloadToRead(file!, page.signal)),
    );
    // Each is in line once its size is known.
    await vi.waitFor(() => {
      expect(stats).toHaveBeenCalledTimes(8);
    });
    await Promise.all(stats.mock.results.map(({ value }) => value));
    await new Promise((resolve) => setTimeout(resolve, 0));

    page.abort("closed");
    expect((await gone).map(({ status }) => status)).toEqual([
      "rejected",
      "rejected",
      "rejected",
    ]);
    await opens.releaseAll(5);
    await Promise.all(reads);
    expect(opens.spy.mock.lastCall?.[0]).toBe(shared);
    expect(opens.spy).toHaveBeenCalledTimes(5);

    // Asked for again, it takes a new place.
    const again = downloadToRead(left!);
    await opens.releaseAll(6);
    await expect(again).resolves.toBe(true);
  });

  it("gives a turn back from two files that never arrive, once each, and refuses the rest once they hold every turn", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
    const open = fs.open.bind(fs);
    const arrive = new Map<unknown, () => void>();
    const opens = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
      if (path.basename(String(args[0])).startsWith("stuck")) {
        await new Promise<void>((resolve) => arrive.set(args[0], resolve));
      }
      return open(...args);
    });
    const opened = async (count: number) => {
      await vi.waitFor(() => {
        expect(opens).toHaveBeenCalledTimes(count);
      });
    };
    const stand = () => vi.advanceTimersByTimeAsync(6 * 60 * 1000);
    const [note, picture, late, ...stuck] = await Promise.all(
      ["note.md", "a.png", "late.md", ...Array(6).keys()].map((name) =>
        fileOf(typeof name === "number" ? `stuck-${name}.png` : name),
      ),
    );
    const reads = stuck.slice(0, 4).map((file) => downloadToRead(file));
    await opened(4);
    const waits = [note, picture].map((file) => downloadToRead(file!));
    await stand();
    await expect(Promise.all(waits)).resolves.toEqual([true, true]);

    // Two more take the turns given back, and then every one is held.
    reads.push(...stuck.slice(4).map((file) => downloadToRead(file)));
    await opened(8);
    const inLine = Promise.allSettled([downloadToRead(late!)]);
    await stand();
    expect((await inLine)[0].status).toBe("rejected");
    await expect(downloadToRead(late!)).rejects.toThrow("turn");
    expect(opens).toHaveBeenCalledTimes(8);

    // One arriving gives a turn back for the next.
    arrive.get(stuck[0])!();
    await reads[0];
    await expect(downloadToRead(late!)).resolves.toBe(true);

    for (const file of stuck) {
      arrive.get(file)!();
    }
    await Promise.all(reads);
    vi.useRealTimers();
    // The turns are back to four.
    opens.mockRestore();
    const held = holdOpens();
    const again = [...stuck].map((file) => downloadToRead(file));
    await vi.waitFor(() => {
      expect(held.spy).toHaveBeenCalledTimes(4);
    });
    for (let tick = 0; tick < 5; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(held.spy).toHaveBeenCalledTimes(4);
    await held.releaseAll(6);
    await Promise.all(again);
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

  it("lists no more than the whole file where the system says over 100", async () => {
    const opens = holdOpens();
    const file = await fileOf("page.html");
    vi.mocked(downloadPercent).mockResolvedValue(131);

    const download = downloadFromCloud(file);
    await vi.waitFor(() => {
      expect(cloudDownloads()).toMatchObject([{ path: file, percent: 100 }]);
    });
    await opens.releaseAll(1);
    await download;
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
