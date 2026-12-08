import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  SHIPPED_CUTOUTS_DIR,
  SHIPPED_LOOKS_FILE,
  ShippedIconLooksSchema,
} from "../src/shared/icon-look";

const ICONS_DIR = path.resolve(
  import.meta.dirname,
  "../../../packages/workspace/directory-icons",
);

// A failure here is fixed by `pnpm --filter @instrument-org/studio directory-icons:measure`.
describe("the directory's icon looks", () => {
  it("are measured from every icon as it is now", async () => {
    const looks = ShippedIconLooksSchema.parse(
      JSON.parse(
        await fs.readFile(path.join(ICONS_DIR, SHIPPED_LOOKS_FILE), "utf8"),
      ),
    );
    const icons = (await fs.readdir(ICONS_DIR)).filter((file) =>
      /\.(?:png|svg)$/.test(file),
    );
    const stale: string[] = [];
    for (const file of icons) {
      const digest = createHash("sha256")
        .update(await fs.readFile(path.join(ICONS_DIR, file)))
        .digest("hex");
      if (looks[file]?.digest !== digest) {
        stale.push(file);
      }
    }
    const gone = Object.keys(looks).filter((file) => !icons.includes(file));
    expect({ gone, stale }).toEqual({ gone: [], stale: [] });
  });

  it("have a cutout file for each cutout they name, and no other", async () => {
    const looks = ShippedIconLooksSchema.parse(
      JSON.parse(
        await fs.readFile(path.join(ICONS_DIR, SHIPPED_LOOKS_FILE), "utf8"),
      ),
    );
    const named = Object.entries(looks)
      .filter(([, look]) => look.cutoutInk !== undefined)
      .map(([file]) => file.replace(/\.(?:png|svg)$/, ".png"))
      .toSorted();
    const files = (
      await fs.readdir(path.join(ICONS_DIR, SHIPPED_CUTOUTS_DIR))
    ).toSorted();
    expect(files).toEqual(named);
  });
});
