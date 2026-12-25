import { type Session } from "electron";
import { type ElectronChromeExtensions } from "electron-chrome-extensions";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";

import { answerDownloadCalls } from "./extension-download-calls";

const mocks = vi.hoisted(() => ({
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
  watchDownloads: () => undefined,
}));

it("moves a file an extension removes to the Trash with no prompt from macOS", async () => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "extension-downloads-"));
  mocks.path = path.join(dir, "report.pdf");
  fs.writeFileSync(mocks.path, "x");
  const calls = new Map<string, (event: unknown, id: number) => unknown>();
  answerDownloadCalls(
    // `as`: stand-ins with only what this call reaches.
    {
      handleApiCall: (name: string, callback: () => unknown) =>
        calls.set(name, callback),
    } as unknown as ElectronChromeExtensions,
    { extensions: { getAllExtensions: () => [] } } as unknown as Session,
  );

  await calls.get("downloads.removeFile")?.({}, 1);

  expect(mocks.trashAndLocate).toHaveBeenCalledExactlyOnceWith(mocks.path, {
    mayPrompt: false,
  });
  fs.rmSync(dir, { recursive: true });
});
