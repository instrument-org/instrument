import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { importBookmarkOps } from "./bookmark-ops";
import { readSafariProfiles } from "./safari";

/**
 * A `Bookmarks.plist` as Safari writes one: Tides in Favorites, an empty
 * Bookmarks menu, a Camping folder beside them and Chisels in the Reading
 * List.
 */
const BOOKMARKS_PLIST =
  "YnBsaXN0MDDUAQIDBAUzFzRYQ2hpbGRyZW5VVGl0bGVfEA9XZWJCb29rbWFya1R5cGVfEA9XZWJCb29rbWFya1VVSUSlBgsZHSbUAgcDBAgICQpfEBVXZWJCb29rbWFya0lkZW50aWZpZXJXSGlzdG9yeV8QFFdlYkJvb2ttYXJrVHlwZVByb3h5VnV1aWQtaNQBAgMEDBYXGKEN1A4PAwQQExQVXVVSSURpY3Rpb25hcnlZVVJMU3RyaW5n0RESVXRpdGxlVVRpZGVzXxAaaHR0cHM6Ly90aWRlcy5leGFtcGxlLmNvbS9fEBNXZWJCb29rbWFya1R5cGVMZWFmWnV1aWQtVGlkZXNcQm9va21hcmtzQmFyXxATV2ViQm9va21hcmtUeXBlTGlzdF8QEXV1aWQtQm9va21hcmtzQmFy1AECAwQaGxccoF1Cb29rbWFya3NNZW51XxASdXVpZC1Cb29rbWFya3NNZW511AECAwQeJBcloR/UDg8DBCAiFCPRESFZUGluZSBMYWtlXxAZaHR0cHM6Ly9waW5lLmV4YW1wbGUub3JnL1l1dWlkLVBpbmVXQ2FtcGluZ1x1dWlkLUNhbXBpbmfUAQIDBCcxFzKhKNUpDg8DBCotLxQwW1JlYWRpbmdMaXN00SssWURhdGVBZGRlZDNByDqetAAAANERLldDaGlzZWxzXxAfaHR0cHM6Ly93b29kLmV4YW1wbGUuY29tL2NoaXNlbFx1dWlkLUNoaXNlbHNfEBVjb20uYXBwbGUuUmVhZGluZ0xpc3RfEBp1dWlkLWNvbS5hcHBsZS5SZWFkaW5nTGlzdFBZdXVpZC1yb290AAgAEQAaACAAMgBEAEoAUwBrAHMAigCRAJoAnAClALMAvQDAAMYAzADpAP8BCgEXAS0BQQFKAUsBWQFuAXcBeQGCAYUBjwGrAbUBvQHKAdMB1QHgAewB7wH5AgICBQINAi8CPAJUAnECcgAAAAAAAAIBAAAAAAAAADUAAAAAAAAAAAAAAAAAAAJ8";

let folder = "";

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "safari-"));
  fs.writeFileSync(
    path.join(folder, "Bookmarks.plist"),
    Buffer.from(BOOKMARKS_PLIST, "base64"),
  );
});

afterEach(() => {
  fs.rmSync(folder, { force: true, recursive: true });
});

/** Where each item an import adds lands, by the names of the folders it is in. */
async function landed(
  existing: Parameters<typeof importBookmarkOps>[0]["existing"],
) {
  const [profile] = await readSafariProfiles(folder);
  if (!profile) {
    throw new Error("no profile");
  }
  const ops = importBookmarkOps({
    browser: { id: "safari", name: "Safari" },
    existing,
    imported: profile.bookmarks,
    profileDir: profile.dir,
  });
  const folders = new Map(
    ops.flatMap((op) =>
      op.type === "addFolder" ? [[op.folder.id, op.folder]] : [],
    ),
  );
  const place = (item: { folder?: string; root?: string }): string => {
    const parent =
      item.folder === undefined ? undefined : folders.get(item.folder);
    return parent === undefined
      ? (item.root ?? "bar")
      : `${place(parent)} / ${parent.title}`;
  };
  return ops.flatMap((op) =>
    op.type === "add" ? [`${place(op.bookmark)}: ${op.bookmark.title}`] : [],
  );
}

it("files Favorites on an empty bar, and Safari's folders and Reading List in From Safari", async () => {
  expect(await landed({ bookmarks: [], folders: [] })).toMatchInlineSnapshot(`
    [
      "bar: Tides",
      "other / From Safari / Camping: Pine Lake",
      "other / From Safari / Reading List: Chisels",
    ]
  `);
});

it("files everything in From Safari where the bar has something on it", async () => {
  expect(
    await landed({
      bookmarks: [
        { id: "b1", order: 0, title: "Mine", url: "https://a.example/" },
      ],
      folders: [],
    }),
  ).toMatchInlineSnapshot(`
    [
      "other / From Safari: Tides",
      "other / From Safari / Camping: Pine Lake",
      "other / From Safari / Reading List: Chisels",
    ]
  `);
});

it("finds nothing to import where Safari has no bookmarks file, and throws where it can't look", async () => {
  fs.rmSync(path.join(folder, "Bookmarks.plist"));
  expect(await readSafariProfiles(folder)).toEqual([]);
  fs.mkdirSync(path.join(folder, "Bookmarks.plist"));
  await expect(readSafariProfiles(folder)).rejects.toThrow();
});
