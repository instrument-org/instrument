import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { withTempDir } from "../../test/helpers/temp-dir";
import { usePlaces } from "../../test/helpers/use-places";

const downloadPinned = vi.hoisted(() =>
  vi.fn<(download: { file: string; urls: string[] }) => Promise<void>>(),
);
const execa = vi.hoisted(() => vi.fn());
vi.mock("../pinned-download", async (original) => ({
  ...(await original<typeof import("../pinned-download")>()),
  downloadPinned,
}));
vi.mock("execa", () => ({ execa }));
const unpack = vi.hoisted(() => async (_download: string, dest: string) => {
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(dest, { recursive: true });
  await writeFile(`${dest}/soffice`, "");
});
const unpackRepack = vi.hoisted(() => vi.fn());
vi.mock("./unpack", () => ({
  findSoffice: () => Promise.resolve("soffice"),
  macProgramsProblem: () => Promise.resolve(undefined),
  macSignatureProblem: () => Promise.resolve(undefined),
  unpackDebTarball: unpack,
  unpackDmg: unpack,
  unpackMsi: unpack,
  unpackRepack,
}));

const { downloadedOffice, ensureOffice } = await import("./install");

const dir = withTempDir("office-install");

beforeEach(() => {
  createMockChatConfig(ChatIdSchema.parse("2026-12-01-trip-plans-7k3q"));
  usePlaces({
    runtimeDir: AbsolutePathSchema.parse(dir.path),
  });
  downloadPinned.mockImplementation(({ file }) =>
    fs.writeFile(file, "the build"),
  );
  unpackRepack.mockImplementation(unpack);
});

/** The host each download was asked of, in order. */
function hostsAsked() {
  return downloadPinned.mock.calls.map(
    ([{ urls }]) => new URL(urls[0] ?? "").host,
  );
}

describe("ensureOffice", () => {
  it("starts again from the download it has when the first start failed", async () => {
    execa.mockResolvedValue({ all: "too slow", exitCode: undefined });
    expect(await ensureOffice()).toMatchObject({
      reason: expect.stringContaining("did not start"),
    });

    execa.mockResolvedValue({ all: "", exitCode: 0 });
    expect(await ensureOffice()).toMatchObject({ source: "downloaded" });
    expect(downloadPinned).toHaveBeenCalledTimes(1);
    const { soffice = "" } = downloadedOffice() ?? {};
    // Nothing of the download is left beside the version.
    expect(await fs.readdir(path.dirname(path.dirname(soffice)))).toHaveLength(
      1,
    );
  });

  it("takes our repack, and TDF's own build when the mirror has none", async () => {
    execa.mockResolvedValue({ all: "", exitCode: 0 });
    downloadPinned.mockRejectedValueOnce(new Error("404"));
    expect(await ensureOffice()).toMatchObject({ source: "downloaded" });
    expect(hostsAsked()).toEqual([
      "releases.instrument.work",
      "downloadarchive.documentfoundation.org",
    ]);
  });

  it("takes TDF's own build when the repack does not unpack", async () => {
    execa.mockResolvedValue({ all: "", exitCode: 0 });
    unpackRepack.mockRejectedValueOnce(new Error("tar exited 1"));
    expect(await ensureOffice()).toMatchObject({ source: "downloaded" });
    expect(hostsAsked()).toHaveLength(2);
  });

  it("says why both builds failed", async () => {
    downloadPinned
      .mockRejectedValueOnce(new Error("404"))
      .mockRejectedValueOnce(new Error("offline"));
    expect(await ensureOffice()).toEqual({ reason: "404; offline" });
  });

  it("leaves an install of this version alone, whichever build it came from", async () => {
    execa.mockResolvedValue({ all: "", exitCode: 0 });
    downloadPinned.mockRejectedValueOnce(new Error("404"));
    const installed = await ensureOffice();
    downloadPinned.mockClear();

    expect(await ensureOffice()).toEqual(installed);
    expect(downloadPinned).not.toHaveBeenCalled();
  });

  it("replaces an installed copy whose program is gone", async () => {
    execa.mockResolvedValue({ all: "", exitCode: 0 });
    await ensureOffice();
    const { soffice = "" } = downloadedOffice() ?? {};
    await fs.rm(soffice);

    expect(await ensureOffice()).toMatchObject({ soffice });
    expect(downloadedOffice()).toMatchObject({ soffice });
  });
});
