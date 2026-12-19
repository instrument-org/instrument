import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CLOUD_DOWNLOAD_MAX_BYTES } from "./cloud-download";
import { filePresence } from "@instrument-org/workspace/workspace-files";

import { isDataless, presenceOf } from "./dataless";
import { iCloudFileState } from "./icloud-file";
import { getNetworkStatus } from "./network-status";
import { cloudServiceHere } from "./workspace-folder-check";

vi.mock("./dataless", () => ({
  isDataless: vi.fn(() => false),
  presenceOf: vi.fn(),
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
    expect(await iCloudFileState(path.join(folder, "coming.txt"))).toBe(
      "waiting",
    );
    const evicted = await fileOf("evicted.txt");
    vi.mocked(isDataless).mockReturnValue(true);
    expect(await iCloudFileState(evicted)).toBe("downloading");
  });

  it("says offline for either while this computer has no connection", async () => {
    vi.mocked(getNetworkStatus).mockReturnValue("offline");
    expect(await iCloudFileState(path.join(folder, "coming.txt"))).toBe(
      "offline",
    );
    const evicted = await fileOf("evicted.txt");
    vi.mocked(isDataless).mockReturnValue(true);
    expect(await iCloudFileState(evicted)).toBe("offline");
  });

  it("has nothing to say of a file that is here", async () => {
    expect(await iCloudFileState(await fileOf("here.txt"))).toBeUndefined();
  });

  it("has nothing to say outside iCloud Drive", async () => {
    vi.mocked(cloudServiceHere).mockReturnValue(undefined);
    expect(
      await iCloudFileState(path.join(folder, "coming.txt")),
    ).toBeUndefined();
    vi.mocked(cloudServiceHere).mockReturnValue("dropbox");
    vi.mocked(isDataless).mockReturnValue(true);
    expect(await iCloudFileState(await fileOf("evicted.txt"))).toBeUndefined();
  });

  it("leaves a file too large to download before it is read", async () => {
    vi.mocked(isDataless).mockReturnValue(true);
    const large = await fileOf("film.mov", CLOUD_DOWNLOAD_MAX_BYTES + 1);
    expect(await iCloudFileState(large)).toBeUndefined();
  });
});
