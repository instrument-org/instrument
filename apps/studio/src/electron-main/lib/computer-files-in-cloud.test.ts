import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { withResolvers } from "radashi";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { CLOUD_SERVICE_HEADER, ICLOUD_FILE_HEADER } from "@/shared/icloud-file";

import { computerFileBase, handleComputerFileRequest } from "./computer-files";

/** What the reads of files only in the cloud are waiting on: each holds one of the file threads until its file is delivered. */
const cloud = vi.hoisted(() => ({
  /** The files not delivered yet. */
  files: new Set<string>(),
  /** Ends each read under way: the service delivers the file, or fails to. */
  reads: new Map<string, (error?: Error) => void>(),
}));

vi.mock("node:fs", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs")>();
  const createReadStream: typeof original.createReadStream = (
    file,
    options,
  ) => {
    if (typeof file === "string" && cloud.files.has(file)) {
      cloud.reads.set(file, () => {
        cloud.reads.delete(file);
        cloud.files.delete(file);
      });
    }
    return original.createReadStream(file, options);
  };
  return {
    ...original,
    createReadStream,
    default: { ...original, createReadStream },
  };
});
vi.mock("./dataless", () => ({
  isDatalessAsync: (file: string) => Promise.resolve(cloud.files.has(file)),
}));
vi.mock("./icloud-file", () => ({
  iCloudFileState: (file: string) =>
    Promise.resolve(
      cloud.files.has(file)
        ? { service: "icloud-drive", state: "downloading" }
        : undefined,
    ),
}));
vi.mock("./mac-native", () => ({
  downloadPercent: () => Promise.resolve(undefined),
  resolveAlias: () => Promise.resolve(undefined),
}));
vi.mock("./listed-thumbnail", () => ({ listedThumbnail: vi.fn() }));
vi.mock("./file-thumbnails", () => ({ THUMBNAIL_SIZES: [] }));

let folder: string;

beforeAll(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "files-in-cloud-"));
  const open = fs.open.bind(fs);
  vi.spyOn(fs, "open").mockImplementation(async (file, ...rest) => {
    const handle = await open(file, ...rest);
    if (typeof file === "string" && cloud.files.has(file)) {
      vi.spyOn(handle, "read").mockImplementation(() => {
        const read = withResolvers<never>();
        cloud.reads.set(file, (error) => {
          cloud.reads.delete(file);
          if (error) {
            read.reject(error);
          } else {
            cloud.files.delete(file);
            // `as`: what was read, which nothing looks at.
            read.resolve({} as never);
          }
        });
        return read.promise;
      });
    }
    return handle;
  });
});
afterAll(async () => {
  vi.restoreAllMocks();
  await fs.rm(folder, { force: true, recursive: true });
});

async function fileOf(name: string, { inCloud }: { inCloud: boolean }) {
  const file = path.join(folder, name);
  // Past the size read to tell a Finder alias, which passes over a file only
  // in the cloud by its block count, as this one has blocks.
  await fs.writeFile(file, name.padEnd(64 * 1024 + 1));
  if (inCloud) {
    cloud.files.add(file);
  }
  return file;
}

const get = (file: string) =>
  handleComputerFileRequest(
    new Request(
      `${computerFileBase()}/${file.split(path.sep).filter(Boolean).map(encodeURIComponent).join("/")}`,
    ),
  );

it("reads four files from the cloud at a time, answering each once it is here and any other file meanwhile", async () => {
  const names = Array.from({ length: 30 }, (_, n) => `picture-${n}.jpg`);
  const pictures = await Promise.all(
    names.map((name) => fileOf(name, { inCloud: true })),
  );
  const answers = pictures.map((file) => get(file));
  await vi.waitFor(() => {
    expect(cloud.reads.size).toBeGreaterThanOrEqual(4);
  });

  const other = await get(await fileOf("notes.txt", { inCloud: false }));
  expect((await other.text()).trimEnd()).toBe("notes.txt");

  let mostAtOnce = 0;
  while (cloud.files.size > 0) {
    await vi.waitFor(() => {
      expect(cloud.reads.size).toBeGreaterThan(0);
    });
    mostAtOnce = Math.max(mostAtOnce, cloud.reads.size);
    for (const deliver of cloud.reads.values()) {
      deliver();
    }
  }
  expect(mostAtOnce).toBe(4);
  const bodies = await Promise.all(
    answers.map(async (answer) => (await (await answer).text()).trimEnd()),
  );
  expect(bodies).toEqual(names);
});

it("says where a file that can't be downloaded now stands, for nobody to keep", async () => {
  const file = await fileOf("offline.jpg", { inCloud: true });
  const answer = get(file);
  await vi.waitFor(() => {
    expect(cloud.reads.has(file)).toBe(true);
  });
  cloud.reads.get(file)?.(new Error("offline"));

  const response = await answer;
  expect(response.status).toBe(503);
  expect(response.headers.get(ICLOUD_FILE_HEADER)).toBe("downloading");
  expect(response.headers.get(CLOUD_SERVICE_HEADER)).toBe("icloud-drive");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});
