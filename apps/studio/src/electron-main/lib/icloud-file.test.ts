import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CLOUD_DOWNLOAD_MAX_BYTES, downloadOpened } from "./cloud-download";
import { filePresence } from "@instrument-org/workspace/workspace-files";

import { isDataless, isDatalessAsync, presenceOf } from "./dataless";
import { iCloudFileState } from "./icloud-file";
import { requestDownload } from "./mac-native";
import { getNetworkStatus } from "./network-status";
import { cloudServiceHere } from "./workspace-folder-check";

vi.mock("./dataless", () => ({
  isDataless: vi.fn(() => false),
  isDatalessAsync: vi.fn(),
  presenceOf: vi.fn(),
}));
vi.mock("./mac-native", () => ({
  requestDownload: vi.fn(() => Promise.resolve()),
}));
vi.mock("./network-status", () => ({
  getNetworkStatus: vi.fn(() => "online"),
}));
vi.mock("./workspace-folder-check", () => ({
  cloudServiceHere: vi.fn(() => "icloud-drive"),
}));

let folder: string;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "icloud-file-"));
  vi.mocked(isDataless).mockReset().mockReturnValue(false);
  vi.mocked(isDatalessAsync).mockImplementation((file) =>
    Promise.resolve(isDataless(file)),
  );
  // The real presence, told by the mocked flag and service.
  vi.mocked(presenceOf).mockImplementation((file) =>
    filePresence(file, {
      cloudServiceOf: (at) => cloudServiceHere(at),
      isDataless: (at) => isDataless(at),
    }),
  );
  vi.mocked(getNetworkStatus).mockReset().mockReturnValue("online");
  vi.mocked(cloudServiceHere).mockReset().mockReturnValue("icloud-drive");
});

afterEach(async () => {
  await fs.rm(folder, { force: true, recursive: true });
});

async function fileOf(name: string, size = 10) {
  const file = path.join(folder, name);
  await fs.writeFile(file, "");
  await fs.truncate(file, size);
  return file;
}

describe("iCloudFileState", () => {
  it("waits for a file that isn't there, and for one kept by name only", async () => {
    expect(await iCloudFileState(path.join(folder, "coming.txt"))).toEqual({
      service: "icloud-drive",
      state: "waiting",
    });
    const evicted = await fileOf("evicted.txt");
    vi.mocked(isDataless).mockReturnValue(true);
    expect(await iCloudFileState(evicted)).toEqual({
      service: "icloud-drive",
      state: "downloading",
    });
  });

  it("says offline for either while this computer has no connection", async () => {
    vi.mocked(getNetworkStatus).mockReturnValue("offline");
    expect(
      (await iCloudFileState(path.join(folder, "coming.txt")))?.state,
    ).toBe("offline");
    const evicted = await fileOf("evicted.txt");
    vi.mocked(isDataless).mockReturnValue(true);
    expect((await iCloudFileState(evicted))?.state).toBe("offline");
  });

  it("has nothing to say of a file that is here", async () => {
    expect(await iCloudFileState(await fileOf("here.txt"))).toBeUndefined();
  });

  it("names the service of a file another service syncs", async () => {
    vi.mocked(cloudServiceHere).mockReturnValue("dropbox");
    vi.mocked(isDataless).mockReturnValue(true);
    expect(await iCloudFileState(await fileOf("evicted.txt"))).toEqual({
      service: "dropbox",
      state: "downloading",
    });
  });

  it("has nothing to say outside a folder a service the app names syncs", async () => {
    vi.mocked(cloudServiceHere).mockReturnValue(undefined);
    expect(
      await iCloudFileState(path.join(folder, "coming.txt")),
    ).toBeUndefined();
    vi.mocked(cloudServiceHere).mockReturnValue("other");
    vi.mocked(isDataless).mockReturnValue(true);
    expect(await iCloudFileState(await fileOf("evicted.txt"))).toBeUndefined();
  });

  it("says a file too large to download unasked is in the cloud until it is opened", async () => {
    vi.mocked(isDataless).mockReturnValue(true);
    const large = await fileOf("film.mov", CLOUD_DOWNLOAD_MAX_BYTES + 1);
    expect((await iCloudFileState(large))?.state).toBe("in-cloud");
    expect(await downloadOpened(large)).toBe(true);
    expect(requestDownload).toHaveBeenCalledWith(large);
    expect((await iCloudFileState(large))?.state).toBe("downloading");
  });
});
