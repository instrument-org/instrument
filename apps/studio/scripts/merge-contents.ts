/**
 * Joins what each release leg's app contains (`contents-<platform>-<arch>.json`,
 * written by electron-builder/app-contents.ts) into one list for the release,
 * `<dir>/contents/<version>.json`, and removes the legs' own.
 *
 *   node merge-contents.ts <dir> --version <version>
 *
 * Dependency-free so the publish job runs it with Node alone.
 */
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import type { ContentsItem } from "../electron-builder/app-contents.ts";

const LEG = /^contents-(?<platform>[a-z0-9]+)-[a-z0-9]+\.json$/;

export type ReleaseContents = {
  items: (ContentsItem & {
    /** The platforms whose app has it, as `process.platform` names them. */
    platforms: string[];
  })[];
  version: string;
};

export function mergeContents(
  legs: { items: ContentsItem[]; platform: string }[],
  version: string,
): ReleaseContents {
  const joined = new Map<string, ReleaseContents["items"][number]>();
  for (const { items, platform } of legs) {
    for (const item of items) {
      const key = `${item.ecosystem} ${item.name} ${item.version}`;
      const known = joined.get(key);
      joined.set(key, {
        ...item,
        in: [...new Set([...(known?.in ?? []), ...item.in])].toSorted(),
        platforms: [
          ...new Set([...(known?.platforms ?? []), platform]),
        ].toSorted(),
      });
    }
  }
  return {
    items: [...joined]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([, item]) => item),
    version,
  };
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { version: { type: "string" } },
  });
  const [dir] = positionals;
  if (!dir || !values.version) {
    throw new Error("Usage: merge-contents.ts <dir> --version <version>");
  }
  const files = readdirSync(dir).filter((name) => LEG.test(name));
  if (files.length === 0) {
    throw new Error(`No contents-<platform>-<arch>.json in ${dir}`);
  }
  const merged = mergeContents(
    files.map((name) => ({
      // Written by electron-builder/app-contents.ts on each leg.
      items: JSON.parse(
        readFileSync(path.join(dir, name), "utf8"),
      ) as ContentsItem[],
      platform: LEG.exec(name)?.groups?.platform ?? "",
    })),
    values.version,
  );
  mkdirSync(path.join(dir, "contents"), { recursive: true });
  writeFileSync(
    path.join(dir, "contents", `${values.version}.json`),
    `${JSON.stringify(merged)}\n`,
  );
  for (const name of files) {
    rmSync(path.join(dir, name));
  }
  console.log(
    `Listed ${merged.items.length} packages from ${files.length} builds in contents/${values.version}.json`,
  );
}
