import { describe, expect, it } from "vitest";

import { downloadLine } from "./update-progress";

const progress = (transferred: number) => ({ total: 130e6, transferred });

describe("downloadLine", () => {
  it.each([
    [
      { progress: progress(48e6), speed: 1.2e6 },
      "About 1 minute left · 1.2 MB/s",
    ],
    [
      { progress: progress(16e6), speed: 55e3 },
      "About 35 minutes left · 55 KB/s",
    ],
    [
      { progress: progress(120e6), speed: 25e6 },
      "Less than a minute left · 25 MB/s",
    ],
    [{ progress: progress(0), speed: 20e3 }, "About 2 hours left · 20 KB/s"],
    [{ progress: progress(48e6) }, "48 of 130 MB"],
    [
      { progress: progress(48e6), speed: 1.2e6, waiting: true },
      "Waiting for network",
    ],
    [{ progress: { total: 0, transferred: 0 } }, "Downloading…"],
  ])("%o reads %s", (status, line) => {
    expect(downloadLine(status)).toBe(line);
  });
});
