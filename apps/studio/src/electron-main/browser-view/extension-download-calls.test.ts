import { type Session } from "electron";
import { type ElectronChromeExtensions } from "electron-chrome-extensions";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";

import { answerDownloadCalls } from "./extension-download-calls";

const mocks = vi.hoisted(() => ({
  isThere: true,
  look: vi.fn(() => Promise.resolve()),
  path: "",
  trashAndLocate: vi.fn(() => Promise.resolve({ inTrash: null })),
}));
vi.mock("@/electron-main/lib/open-path", () => ({}));
vi.mock("@/electron-main/lib/trash-journaled", () => ({
  trashAndLocate: mocks.trashAndLocate,
}));
vi.mock("./downloads", () => ({}));
vi.mock("./download-list", () => ({
  allDownloads: () => [
    {
      filename: "report.pdf",
      id: "list-id",
      path: mocks.path,
      receivedBytes: 1,
      startedAt: 0,
      state: "completed",
      totalBytes: 1,
      url: "https://example.com/report.pdf",
    },
  ],
  isDownloadThere: () => mocks.isThere,
  lookForDownloads: mocks.look,
  watchDownloads: () => undefined,
}));

/** The calls an extension can make, by name. */
function downloadCalls() {
  const calls = new Map<string, (event: unknown, arg: unknown) => unknown>();
  answerDownloadCalls(
    // `as`: stand-ins with only what these calls reach.
    {
      handleApiCall: (name: string, callback: () => unknown) =>
        calls.set(name, callback),
    } as unknown as ElectronChromeExtensions,
    { extensions: { getAllExtensions: () => [] } } as unknown as Session,
  );
  return calls;
}

it("tells a search whether a file is there from the look made for it", async () => {
  const calls = downloadCalls();
  mocks.look.mockImplementationOnce(() => {
    mocks.isThere = false;
    return Promise.resolve();
  });
  const found = await calls.get("downloads.search")?.({}, {});
  mocks.isThere = true;
  expect(found).toMatchObject([{ exists: false, id: 1 }]);
});

it("moves a file an extension removes to the Trash with no prompt from macOS", async () => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "extension-downloads-"));
  mocks.path = path.join(dir, "report.pdf");
  fs.writeFileSync(mocks.path, "x");

  await downloadCalls().get("downloads.removeFile")?.({}, 1);

  expect(mocks.trashAndLocate).toHaveBeenCalledExactlyOnceWith(mocks.path, {
    mayPrompt: false,
  });
  fs.rmSync(dir, { recursive: true });
});
