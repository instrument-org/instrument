import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { withTempDir } from "../../test/helpers/temp-dir";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";

const downloadPinned = vi.hoisted(() => vi.fn());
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
vi.mock("./unpack", () => ({
  findSoffice: () => Promise.resolve("soffice"),
  macSignatureProblem: () => Promise.resolve(undefined),
  unpackDebTarball: unpack,
  unpackDmg: unpack,
  unpackMsi: unpack,
}));

const { downloadedOffice, ensureOffice } = await import("./install");

const dir = withTempDir("office-install");

beforeEach(() => {
  createMockChatConfig(ChatIdSchema.parse("2026-12-01-trip-plans-7k3q"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    runtimeDir: AbsolutePathSchema.parse(dir.path),
  });
  downloadPinned.mockImplementation(({ file }: { file: string }) =>
    fs.writeFile(file, "the build"),
  );
});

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

  it("replaces an installed copy whose program is gone", async () => {
    execa.mockResolvedValue({ all: "", exitCode: 0 });
    await ensureOffice();
    const { soffice = "" } = downloadedOffice() ?? {};
    await fs.rm(soffice);

    expect(await ensureOffice()).toMatchObject({ soffice });
    expect(downloadedOffice()).toMatchObject({ soffice });
  });
});
