import { type Stats } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { missingFolders } from "./missing-folders";

afterEach(() => {
  vi.useRealTimers();
});

/** A disk's answers by path: the device a folder is on, or the error looking at it gives. */
function disks(answers: Record<string, number | string>) {
  return async (at: string) => {
    const answer = answers[at] ?? "ENOENT";
    if (typeof answer === "string") {
      throw Object.assign(new Error(answer), { code: answer });
    }
    // Only the device is read.
    return { dev: answer } as Stats;
  };
}

it("names a renamed folder and one inside it, and not one that is there", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "missing-folders-"));
  const garden = path.join(root, "Garden");
  const inside = path.join(garden, "Private");
  await fs.mkdir(inside, { recursive: true });
  expect(await missingFolders([garden, inside, root])).toEqual([]);

  await fs.rename(garden, path.join(root, "Yard"));
  expect(await missingFolders([garden, inside, root])).toEqual([
    garden,
    inside,
  ]);
});

it.each<{
  answers: Record<string, number | string>;
  folder: string;
  missing: boolean;
  platform: NodeJS.Platform;
  what: string;
}>([
  {
    answers: { "/Volumes": 1 },
    folder: "/Volumes/Backup/Photos",
    missing: false,
    platform: "darwin",
    what: "on a disk that is unplugged",
  },
  {
    answers: { "/Volumes": 1, "/Volumes/Backup": 2 },
    folder: "/Volumes/Backup/Photos",
    missing: true,
    platform: "darwin",
    what: "gone from a disk that is plugged in",
  },
  {
    answers: { "/mnt": 1, "/mnt/backup": 1 },
    folder: "/mnt/backup/photos",
    missing: false,
    platform: "linux",
    what: "under the folder an unplugged disk left behind",
  },
  {
    answers: { "/Users/sam/Taxes": "EPERM" },
    folder: "/Users/sam/Taxes",
    missing: false,
    platform: "darwin",
    what: "the app may not look at",
  },
  {
    answers: {},
    folder: String.raw`E:\Photos`,
    missing: false,
    platform: "win32",
    what: "on a drive letter with nothing behind it",
  },
])(
  "says $missing for a folder $what",
  async ({ answers, folder, missing, platform }) => {
    expect(
      await missingFolders([folder], { platform, stat: disks(answers) }),
    ).toEqual(missing ? [folder] : []);
  },
);

it("answers without a disk that never does, and looks at it once", async () => {
  vi.useFakeTimers();
  const stat = vi.fn(() => new Promise<Stats>(() => undefined));
  const ask = async () => {
    const answer = missingFolders(["/Users/sam/Slow"], {
      platform: "darwin",
      stat,
    });
    await vi.runAllTimersAsync();
    return answer;
  };
  expect(await ask()).toEqual([]);
  expect(await ask()).toEqual([]);
  expect(stat).toHaveBeenCalledTimes(1);
});
