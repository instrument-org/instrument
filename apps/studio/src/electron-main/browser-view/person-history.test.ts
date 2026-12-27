import { type HistoryAction } from "@instrument-org/workspace/electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { personHistory } from "./person-history";

type Range = { limit: number; since: number; until: number };

const kept = vi.hoisted(() => ({
  downloads: [] as unknown[],
  opened: [] as unknown[],
}));
/** The newest `limit` rows, as each of the two keeps its own newest first. */
const newestOf = (rows: unknown[], { limit }: Range) => rows.slice(0, limit);
vi.mock("./history-store", () => ({
  getHistoryStore: () => ({
    personHistory: (range: Range) => newestOf(kept.opened, range),
  }),
}));
vi.mock("./download-list", () => ({
  downloadsBetween: (range: Range) => newestOf(kept.downloads, range),
}));

const NOW = Date.UTC(2026, 10, 5, 14, 30);
const at = (secondsAgo: number) =>
  new Date(NOW - secondsAgo * 1000).toISOString();
const file = (secondsAgo: number, path: string): HistoryAction => ({
  at: at(secondsAgo),
  kind: "file",
  path,
});
const read = (limit: number) =>
  personHistory({ limit, since: 0, until: NOW }).map(
    (row) => `${"path" in row ? row.path : row.url} ${row.at.slice(11, 19)}`,
  );

beforeEach(() => {
  kept.downloads = [];
  kept.opened = [];
});

describe("personHistory", () => {
  it("keeps one opening of a page or file opened again within a minute, the latest", () => {
    kept.opened = [
      { at: at(10), kind: "page", url: "https://irs.gov/" },
      { at: at(15), kind: "page", url: "https://irs.gov/" },
      { app: "Preview", at: at(20), kind: "open-with", path: "/a.html" },
      file(30, "/a.html"),
      file(40, "/b.html"),
      file(50, "/a.html"),
      file(60, "/b.html"),
      file(150, "/a.html"),
    ];

    expect(read(10)).toEqual([
      "https://irs.gov/ 14:29:50",
      "/a.html 14:29:40",
      "/a.html 14:29:30",
      "/b.html 14:29:20",
      "/a.html 14:27:30",
    ]);
  });

  it("reads further back while repeats leave it short of the limit", () => {
    kept.opened = [
      ...Array.from({ length: 20 }, (_, index) => file(index, "/a.html")),
      file(30, "/b.html"),
      file(40, "/c.html"),
    ];
    kept.downloads = [{ at: at(35), kind: "download", path: "/d.csv" }];

    expect(read(3)).toEqual([
      "/a.html 14:30:00",
      "/b.html 14:29:30",
      "/d.csv 14:29:25",
    ]);
  });
});
