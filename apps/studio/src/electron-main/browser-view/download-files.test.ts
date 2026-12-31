import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  type DownloadFile,
  isDownloadFileThere,
  lookForDownloadFiles,
} from "./download-files";

let folder: string;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "download-files-"));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await fs.rm(folder, { force: true, recursive: true });
});

const downloadAt = (name: string): DownloadFile => ({
  id: crypto.randomUUID(),
  path: path.join(folder, name),
});

/** Where a share is mounted, which each system tells for a disk of its own by the path. */
const SHARE =
  process.platform === "win32" ? String.raw`\\server\share` : "/Volumes/share";

/** `SHARE`, with what is in `folder` on it, whose stats wait until `answer`, as where its server is gone. */
function deadShare() {
  const stat = fs.stat.bind(fs);
  const waiting: (() => void)[] = [];
  let answers = false;
  const spy = vi.spyOn(fs, "stat").mockImplementation((async (file: string) => {
    if (!file.startsWith(SHARE)) {
      return stat(file);
    }
    if (!answers) {
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    }
    return stat(path.join(folder, path.relative(SHARE, file)));
  }) as typeof fs.stat);
  return {
    answer: () => {
      answers = true;
      waiting.splice(0).forEach((resolve) => {
        resolve();
      });
    },
    asked: () =>
      spy.mock.calls.filter(([file]) => String(file).startsWith(SHARE)).length,
  };
}

it("says a file is gone once looked for, and hears of it", async () => {
  const kept = downloadAt("kept.pdf");
  const gone = downloadAt("gone.pdf");
  await fs.writeFile(kept.path, "");
  const onChange = vi.fn();

  await lookForDownloadFiles([kept, gone], onChange);

  expect(isDownloadFileThere(kept.id)).toBe(true);
  expect(isDownloadFileThere(gone.id)).toBe(false);
  expect(onChange).toHaveBeenCalledOnce();
});

it("keeps what it last knew of a file on a disk that stops answering, waiting on the disk once and asking it once", async () => {
  const onShare = ["a.pdf", "b.pdf"].map((name) => ({
    id: crypto.randomUUID(),
    path: path.join(SHARE, name),
  }));
  await fs.writeFile(path.join(folder, "a.pdf"), "");
  const disk = deadShare();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const onChange = vi.fn();

  const look = lookForDownloadFiles(onShare, onChange);
  await vi.advanceTimersByTimeAsync(500);
  await look;
  // The timers stand still, so this would never end if it waited.
  const elsewhere = downloadAt("gone.pdf");
  await lookForDownloadFiles([...onShare, elsewhere], onChange);

  expect(isDownloadFileThere(elsewhere.id)).toBe(false);
  expect(onShare.map(({ id }) => isDownloadFileThere(id))).toEqual([
    true,
    true,
  ]);
  expect(disk.asked()).toBe(1);

  // Back again, it says what it found.
  onChange.mockClear();
  vi.useRealTimers();
  disk.answer();
  await vi.waitFor(() => {
    expect(onChange).toHaveBeenCalledOnce();
  });
  expect(onShare.map(({ id }) => isDownloadFileThere(id))).toEqual([
    true,
    false,
  ]);
});
