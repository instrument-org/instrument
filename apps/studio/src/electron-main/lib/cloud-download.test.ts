import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CLOUD_DOWNLOAD_MAX_BYTES, downloadFromCloud } from "./cloud-download";
import { isDataless } from "./dataless";

vi.mock("./dataless", () => ({ isDataless: vi.fn(() => true) }));

let folder: string;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "cloud-download-"));
  vi.mocked(isDataless).mockReset().mockReturnValue(true);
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
    vi.mocked(isDataless).mockImplementation((file) => file === inCloud);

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
