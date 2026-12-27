import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import {
  CUTOUT_FILE,
  DIRECTORY_DIR,
  directorySlugs,
  ICON_FILES,
  ICON_INFO_FILE,
} from "../../../packages/directory/scripts/assemble-directory.ts";
import { ShippedIconLooksSchema } from "../src/shared/icon-look";

/** Every service: its folder's files and, where it has an icon, the icon's bytes and its look. */
function readServices() {
  return Promise.all(
    directorySlugs().map(async (slug) => {
      const folder = path.join(DIRECTORY_DIR, slug);
      const files = await fs.readdir(folder);
      const name = ICON_FILES.find((file) => files.includes(file));
      if (name === undefined) {
        return { files, slug };
      }
      const [bytes, text] = await Promise.all([
        fs.readFile(path.join(folder, name)),
        fs.readFile(path.join(folder, ICON_INFO_FILE), "utf8"),
      ]);
      const info: { look?: unknown } = JSON.parse(text);
      const look =
        info.look === undefined
          ? undefined
          : ShippedIconLooksSchema.parse({ [slug]: info.look })[slug];
      return { files, icon: { bytes, look }, slug };
    }),
  );
}

// A failure here is fixed by `pnpm --filter @instrument-org/studio directory-icons:measure`.
describe("the directory's icon looks", () => {
  // Read once: thousands of small files, slow on a busy disk.
  let services: Awaited<ReturnType<typeof readServices>> = [];
  beforeAll(async () => {
    services = await readServices();
  });

  it("are measured from every icon as it is now", () => {
    expect(services).not.toEqual([]);
    const stale = services
      .filter(
        ({ icon }) =>
          icon &&
          icon.look?.digest !==
            createHash("sha256").update(icon.bytes).digest("hex"),
      )
      .map(({ slug }) => slug);
    expect(stale).toEqual([]);
  });

  it("have a cutout file for each cutout they name, and no other", () => {
    const named = services
      .filter(({ icon }) => icon?.look?.cutoutInk !== undefined)
      .map(({ slug }) => slug);
    const files = services
      .filter((service) => service.files.includes(CUTOUT_FILE))
      .map(({ slug }) => slug);
    expect(files).toEqual(named);
  });
});
