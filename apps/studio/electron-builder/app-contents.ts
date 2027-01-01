// What a packaged app contains, by name and version, as data: the npm
// packages, the programs, and what each skill installs from its lockfiles.
// Each release leg writes one `contents-<platform>-<arch>.json` beside its
// installers, never into the app, and the publish job joins them into the
// release's `contents/<version>.json` (scripts/merge-contents.ts), which the
// team's security check compares with published vulnerabilities.

import { PACKAGED_RESOURCES } from "@instrument-org/shared";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

/** `GitHub` names a program by its repository, for one no package index has. */
type Ecosystem = "GitHub" | "npm" | "PyPI";

type Package = { ecosystem: Ecosystem; name: string; version: string };

export type ContentsItem = Package & {
  /** Where it is: `app`, or the names of the skills that install it. */
  in: string[];
};

/** The programs an app carries that no `node_modules` manifest names, by their license entry's folder. */
const PROGRAMS: Record<string, { ecosystem: Ecosystem; name: string }> = {
  "7zip": { ecosystem: "GitHub", name: "ip7z/7zip" },
  ffmpeg: { ecosystem: "GitHub", name: "FFmpeg/FFmpeg" },
  git: { ecosystem: "GitHub", name: "git/git" },
  ripgrep: { ecosystem: "GitHub", name: "BurntSushi/ripgrep" },
  uv: { ecosystem: "PyPI", name: "uv" },
};

/** The programs under one license entry whose version names each, as in `jq 1.8.2, SQLite 3.55.0`. */
const PROGRAMS_TOGETHER: Record<string, Record<string, string>> = {
  "data-tools": { jq: "jqlang/jq", SQLite: "sqlite/sqlite" },
  uutils: {
    coreutils: "uutils/coreutils",
    diffutils: "uutils/diffutils",
    findutils: "uutils/findutils",
    grep: "uutils/grep",
  },
};

/** The version that opens a license entry's own, as `2.56.1` in `2.56.1-2, from dugite 3.3.2`. */
const leadingVersion = (text: string) => /^\d+(?:\.\d+)+/.exec(text)?.[0];

/** The programs among an app's license entries. */
export function programsIn(
  entries: { folder: string; version: string }[],
): Package[] {
  return entries.flatMap(({ folder, version }): Package[] => {
    const together = PROGRAMS_TOGETHER[folder];
    if (together) {
      return version.split(", ").flatMap((each) => {
        const [name = "", own = ""] = each.split(" ");
        const repository = together[name];
        const found = leadingVersion(own);
        return repository && found
          ? [{ ecosystem: "GitHub", name: repository, version: found }]
          : [];
      });
    }
    const program = PROGRAMS[folder];
    const found = leadingVersion(version);
    return program && found ? [{ ...program, version: found }] : [];
  });
}

/** What `uv sync` installs from a skill's `uv.lock`: its own dependencies and theirs, without its extras. */
export function uvLockPackages(lock: string): Package[] {
  const packages = lock
    .split("[[package]]")
    .slice(1)
    .map((block) => {
      const field = (name: string) =>
        new RegExp(`^${name} = "([^"]+)"`, "m").exec(block)?.[1] ?? "";
      const dependencies =
        /^dependencies = \[\r?\n([\s\S]*?)^\]/m.exec(block)?.[1] ?? "";
      return {
        dependencies: [...dependencies.matchAll(/name = "([^"]+)"/g)].flatMap(
          ([, name]) => (name ? [name] : []),
        ),
        name: field("name"),
        own: /^source = \{ (?:virtual|editable) = /m.test(block),
        version: field("version"),
      };
    });
  const wanted = new Set<string>();
  const queue = packages.filter(({ own }) => own);
  for (const { dependencies } of queue) {
    for (const name of dependencies) {
      if (!wanted.has(name)) {
        wanted.add(name);
        queue.push(...packages.filter((each) => each.name === name));
      }
    }
  }
  return packages
    .filter(({ name, own }) => !own && wanted.has(name))
    .map(({ name, version }) => ({ ecosystem: "PyPI", name, version }));
}

type PnpmLock = {
  importers?: Record<
    string,
    Partial<
      Record<
        "dependencies" | "optionalDependencies",
        Record<string, { version: string }>
      >
    >
  >;
  snapshots?: Record<
    string,
    null | Partial<
      Record<"dependencies" | "optionalDependencies", Record<string, string>>
    >
  >;
};

/** What `pnpm install --prod` installs from a skill's `pnpm-lock.yaml`. */
export function pnpmLockPackages(lock: string): Package[] {
  const { importers, snapshots } = parse(lock) as PnpmLock; // pnpm's own lockfile.
  // A version that is a whole key is another package under this name.
  const keyOf = (name: string, version: string) =>
    snapshots && version in snapshots ? version : `${name}@${version}`;
  const queue = Object.values(importers ?? {}).flatMap(
    ({ dependencies, optionalDependencies }) =>
      Object.entries({ ...dependencies, ...optionalDependencies }).map(
        ([name, { version }]) => keyOf(name, version),
      ),
  );
  const seen = new Set(queue);
  for (const key of seen) {
    const found = snapshots?.[key];
    for (const [name, version] of Object.entries({
      ...found?.dependencies,
      ...found?.optionalDependencies,
    })) {
      seen.add(keyOf(name, version));
    }
  }
  return [...seen].flatMap((key) => {
    const [, name, version] = /^(.+?)@(\d[^(]*)/.exec(key) ?? [];
    return name && version ? [{ ecosystem: "npm", name, version }] : [];
  });
}

/** What the skills in these folders install, each package under its skill's name. */
function skillPackages(skillsDirs: string[]): ContentsItem[] {
  return skillsDirs.flatMap((skillsDir) =>
    readdirSync(skillsDir).flatMap((skill) => {
      const read = (
        file: string,
        packagesOf: (lock: string) => Package[],
      ): ContentsItem[] => {
        const lock = path.join(skillsDir, skill, file);
        return existsSync(lock)
          ? packagesOf(readFileSync(lock, "utf8")).map((each) => ({
              ...each,
              in: [skill],
            }))
          : [];
      };
      return [
        ...read("uv.lock", uvLockPackages),
        ...read("pnpm-lock.yaml", pnpmLockPackages),
      ];
    }),
  );
}

/** One item per package and version, holding every place it is, sorted. */
export function joinContents(items: ContentsItem[]): ContentsItem[] {
  const joined = new Map<string, ContentsItem>();
  for (const item of items) {
    const key = `${item.ecosystem} ${item.name} ${item.version}`;
    const places = new Set([...(joined.get(key)?.in ?? []), ...item.in]);
    joined.set(key, { ...item, in: [...places].toSorted() });
  }
  return [...joined]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([, item]) => item);
}

/** Writes what the app packaged in `resourcesDir` contains to `file`. */
export function writeAppContents({
  electronVersion,
  entries,
  file,
  packages,
  resourcesDir,
}: {
  electronVersion: string;
  /** The license entries written for the app, one per program. */
  entries: { folder: string; version: string }[];
  file: string;
  /** Every npm package the app carries. */
  packages: { name: string; version: string }[];
  resourcesDir: string;
}): ContentsItem[] {
  const inApp: Package[] = [
    { ecosystem: "npm", name: "electron", version: electronVersion },
    ...packages.map(
      ({ name, version }): Package => ({ ecosystem: "npm", name, version }),
    ),
    ...programsIn(entries),
  ];
  const items = joinContents([
    ...inApp.map((each) => ({ ...each, in: ["app"] })),
    ...skillPackages([
      path.join(resourcesDir, PACKAGED_RESOURCES.registry, "skills"),
      path.join(resourcesDir, PACKAGED_RESOURCES.systemSkills),
    ]),
  ]);
  writeFileSync(file, `${JSON.stringify(items)}\n`);
  return items;
}
