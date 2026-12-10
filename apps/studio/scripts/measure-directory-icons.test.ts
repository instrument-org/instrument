import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  CUTOUT_FILE,
  DIRECTORY_DIR,
  directorySlugs,
  ICON_FILES,
  ICON_INFO_FILE,
} from "../../../packages/workspace/scripts/assemble-directory.ts";
import { ShippedIconLooksSchema } from "../src/shared/icon-look";

/** Each service with an icon: the icon's bytes and its look. */
async function readIcons() {
  const icons = [];
  for (const slug of directorySlugs()) {
    const folder = path.join(DIRECTORY_DIR, slug);
    const files = await fs.readdir(folder);
    const name = ICON_FILES.find((file) => files.includes(file));
    if (name === undefined) {
      continue;
    }
    const info: { look?: unknown } = JSON.parse(
      await fs.readFile(path.join(folder, ICON_INFO_FILE), "utf8"),
    );
    icons.push({
      bytes: await fs.readFile(path.join(folder, name)),
      look:
        info.look === undefined
          ? undefined
          : ShippedIconLooksSchema.parse({ [slug]: info.look })[slug],
      slug,
    });
  }
  return icons;
}

// A failure here is fixed by `pnpm --filter @instrument-org/studio directory-icons:measure`.
describe("the directory's icon looks", () => {
  it("are measured from every icon as it is now", async () => {
    const stale = (await readIcons())
      .filter(
        ({ bytes, look }) =>
          look?.digest !== createHash("sha256").update(bytes).digest("hex"),
      )
      .map(({ slug }) => slug);
    expect(stale).toEqual([]);
  });

  it("have a cutout file for each cutout they name, and no other", async () => {
    const named = (await readIcons())
      .filter(({ look }) => look?.cutoutInk !== undefined)
      .map(({ slug }) => slug);
    const files = [];
    for (const slug of directorySlugs()) {
      if (
        (await fs.readdir(path.join(DIRECTORY_DIR, slug))).includes(CUTOUT_FILE)
      ) {
        files.push(slug);
      }
    }
    expect(files).toEqual(named);
  });
});
