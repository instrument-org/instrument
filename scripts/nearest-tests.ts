// Which tests a landing runs when its change reaches more of them than it
// should run: the nearest by import distance, up to a limit in total across
// the packages. scripts/land-checks.sh asks before it runs related tests.
//
//   node scripts/nearest-tests.ts <limit> <out>
//
// Each line of input is one package: its folder and the changed files to look
// from, by their path from it, separated by tabs, as `vitest related` would be
// given them. <out> gets nothing when they reach <limit> test files or fewer,
// and otherwise a line per file to run: its package's folder, a tab, and its
// path from there. Exits nonzero when the order can't be worked out.
//
//   node scripts/nearest-tests.ts --browser <limit> <out>
//
// Studio's browser tests instead, which land-checks.sh runs apart: <out>
// always gets the ones to run (`pickBrowserTests` says which).
//
// The imports come from Rolldown, the bundler inside Vite, which reads every
// test's in a few seconds. Vitest builds the same graph only by compiling
// each file, which takes Studio's a minute or more, and gives no distances.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const top = path.join(import.meta.dirname, "..");

/** What Vitest loads for every test of a package, by path from its folder. A
 * change these import reaches all of its tests, but is no nearer to any. One
 * missing here only leaves tests out of the count. */
const LOADED_FOR_EVERY_TEST: Record<string, string[]> = {
  "apps/studio": ["src/tests/setup.ts", "vitest.config.ts"],
  "packages/ai-gateway": ["vitest.config.ts"],
  "packages/shared": ["vitest.config.ts"],
  "packages/workspace": ["src/test/setup.ts", "vitest.config.ts"],
  scripts: ["vitest.config.ts"],
};

/** Every file a file imports, by absolute path. */
type Imports = ReadonlyMap<string, readonly string[]>;

type PluginContext = {
  getModuleIds: () => Iterable<string>;
  getModuleInfo: (id: string) => {
    dynamicallyImportedIds: string[];
    importedIds: string[];
  };
  resolve: (
    id: string,
    importer: string,
    options: { skipSelf: boolean },
  ) => Promise<null | { id: string }>;
};

/** A test file and how many imports it is from the nearest changed file: 0 is
 * a changed test, and undefined one only its package's setup reaches. */
export type ReachedTest = { distance: number | undefined; file: string };

/** The imports of the given files and of everything of ours they load. */
export async function readImports(entries: string[]): Promise<Imports> {
  const vite = createRequire(
    path.join(top, "apps/studio/package.json"),
  ).resolve("vite");
  const { scan } = (await import(
    pathToFileURL(createRequire(vite).resolve("rolldown/experimental")).href
  )) as { scan: (options: object) => Promise<Promise<void>> };
  const imports = new Map<string, string[]>();
  await scan({
    input: Object.fromEntries(entries.map((file) => [file, file])),
    logLevel: "silent",
    platform: "node",
    plugins: [
      {
        buildEnd(this: PluginContext) {
          for (const id of this.getModuleIds()) {
            const module = this.getModuleInfo(id);
            imports.set(id, [
              ...module.importedIds,
              ...module.dynamicallyImportedIds,
            ]);
          }
        },
        name: "our-files-only",
        async resolveId(
          this: PluginContext,
          id: string,
          importer: string | undefined,
        ) {
          if (importer === undefined) {
            return null;
          }
          const external = { external: true, id };
          // `./worker.ts?worker` loads worker.ts.
          let bare = id.replace(/\?.*$/, "");
          if (bare.startsWith("@/")) {
            const [group = "", name = ""] = path
              .relative(top, importer)
              .split(path.sep);
            bare = path.join(top, group, name, "src", bare.slice(2));
          }
          if (!/^(?:\.|\/|@instrument-org\/)/.test(bare)) {
            return external;
          }
          const resolved = await this.resolve(bare, importer, {
            skipSelf: true,
          });
          return resolved &&
            /\.[cm]?[jt]sx?$/.test(resolved.id) &&
            !resolved.id.includes("node_modules")
            ? resolved
            : external;
        },
      },
    ],
  });
  return imports;
}

/** How many imports each file is from the nearest changed one. */
export function importDistances(imports: Imports, changed: readonly string[]) {
  const importers = new Map<string, string[]>();
  for (const [file, imported] of imports) {
    for (const each of imported) {
      const known = importers.get(each);
      if (known) {
        known.push(file);
      } else {
        importers.set(each, [file]);
      }
    }
  }
  const distances = new Map<string, number>(changed.map((file) => [file, 0]));
  // A Map visits what is added to it while it is being read.
  for (const [file, distance] of distances) {
    for (const importer of importers.get(file) ?? []) {
      if (!distances.has(importer)) {
        distances.set(importer, distance + 1);
      }
    }
  }
  return distances;
}

/** Whether a test is named after a changed file in its own folder:
 * `chat.test.ts` and `chat-order.test.ts` for `chat.ts`. */
function isNamedAfter(test: string, changed: string) {
  const { dir, name } = path.parse(changed);
  const testName = path.basename(test);
  return (
    path.dirname(test) === dir &&
    testName.startsWith(name) &&
    /^[-.]/.test(testName.slice(name.length))
  );
}

/** How many folders two files share, counted from the top. */
function sharedFolders(a: string, b: string) {
  const left = path.dirname(a).split(path.sep);
  const right = path.dirname(b).split(path.sep);
  const differs = left.findIndex((folder, index) => folder !== right[index]);
  return differs === -1 ? left.length : differs;
}

/**
 * The tests to run, nearest first, or undefined to run them all: they are
 * within the limit, or none has a distance to choose by. A changed test and
 * one named after a changed file always run, past the limit too. Of tests
 * equally far, those in folders nearer a changed file go first.
 */
export function pickNearest(
  reached: readonly ReachedTest[],
  changed: readonly string[],
  limit: number,
): string[] | undefined {
  if (
    reached.length <= limit ||
    reached.every((test) => test.distance === undefined)
  ) {
    return undefined;
  }
  const ranked = rank(reached, changed);
  const always = ranked.filter((test) => test.distance === 0).length;
  return ranked.slice(0, Math.max(limit, always)).map((test) => test.file);
}

/** The most browser tests further off than the limit that run for naming a
 * changed file. */
const NAMING_LIMIT = 10;

/** What a test calls a file whose name has more than one word, in lowercase:
 * `message-card`, `message card` and `messagecard` for `message-card.tsx`. */
function namesFor(file: string) {
  const name = path.basename(file).replace(/\..*$/, "").toLowerCase();
  return name.includes("-")
    ? [name, name.replaceAll("-", " "), name.replaceAll("-", "")]
    : [];
}

/**
 * The browser tests to run, given what each changed file reaches: the nearest
 * to each file in turn, so that one file many tests import leaves room for the
 * others'. A window's test imports most of the client, so nearly every change
 * reaches most of them, and one that reads what a component shows may be many
 * imports from it: past the limit, those whose text names a changed file run
 * too.
 */
export function pickBrowserTests(
  changes: readonly { changed: string; reached: readonly ReachedTest[] }[],
  limit: number,
  read: (file: string) => string,
): string[] {
  const nearest = changes.map(({ changed, reached }) =>
    rank(reached, [changed]).map(({ file }) => file),
  );
  const longest = Math.max(0, ...nearest.map((files) => files.length));
  const inTurn = [
    ...new Set(
      Array.from({ length: longest }, (_, at) =>
        nearest.flatMap((files) => files[at] ?? []),
      ).flat(),
    ),
  ];
  const names = changes
    .map(({ changed }) => changed)
    .filter((file) => !/\.test\.tsx?$/.test(file))
    .flatMap(namesFor);
  const naming = inTurn
    .slice(limit)
    .filter((file) => {
      const text = read(file).toLowerCase();
      return names.some((name) => text.includes(name));
    })
    .slice(0, NAMING_LIMIT);
  return [...inTurn.slice(0, limit), ...naming];
}

/** The tests by distance. One named after a changed file counts as changed. */
function rank(reached: readonly ReachedTest[], changed: readonly string[]) {
  return reached
    .map(({ distance = Number.MAX_SAFE_INTEGER, file }) => ({
      distance: changed.some((each) => isNamedAfter(file, each)) ? 0 : distance,
      file,
      shared: Math.max(...changed.map((each) => sharedFolders(file, each))),
    }))
    .toSorted(
      (a, b) =>
        a.distance - b.distance ||
        b.shared - a.shared ||
        a.file.localeCompare(b.file),
    );
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const browser = args[0] === "--browser";
  const [limit, out] = browser ? args.slice(1) : args;
  if (!limit || !out) {
    console.error(
      "usage: node scripts/nearest-tests.ts [--browser] <limit> <out>",
    );
    process.exit(2);
  }
  const packages = readFileSync(0, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [folder = "", ...files] = line.split("\t");
      const absolute = (file: string) => path.resolve(top, folder, file);
      return {
        changed: files.map(absolute),
        folder,
        loadedForEveryTest: browser
          ? []
          : (LOADED_FOR_EVERY_TEST[folder] ?? []).map(absolute),
      };
    });
  const wanted = browser
    ? /\.browser\.test\.tsx?$/
    : /(?<!\.browser)\.test(?:-d)?\.tsx?$/;
  const tests = execFileSync(
    "git",
    ["ls-files", "--", ...packages.map((each) => each.folder)],
    { cwd: top, encoding: "utf8", maxBuffer: 1 << 28 },
  )
    .split("\n")
    .filter((file) => wanted.test(file))
    .map((file) => path.join(top, file));
  const imports = await readImports([
    ...tests,
    ...packages.flatMap((each) => each.loadedForEveryTest),
  ]);
  const reached = packages.flatMap(
    ({ changed, folder, loadedForEveryTest }) => {
      const distances = importDistances(imports, changed);
      const all = loadedForEveryTest.some((file) => distances.has(file));
      return tests
        .filter((file) => file.startsWith(path.join(top, folder, path.sep)))
        .filter((file) => all || distances.has(file))
        .map((file) => ({ distance: distances.get(file), file }));
    },
  );
  const changed = packages.flatMap((each) => each.changed);
  const picked = browser
    ? pickBrowserTests(
        changed.map((file) => {
          const distances = importDistances(imports, [file]);
          return {
            changed: file,
            reached: tests
              .filter((test) => distances.has(test))
              .map((test) => ({ distance: distances.get(test), file: test })),
          };
        }),
        Number(limit),
        (file) => readFileSync(file, "utf8"),
      )
    : pickNearest(reached, changed, Number(limit));
  if (picked && !browser) {
    console.log(
      `land: this change reaches ${reached.length} test files; running the ${picked.length} nearest it, and CI runs the rest after the push`,
    );
  }
  writeFileSync(
    out,
    (picked ?? [])
      .map((file) => {
        const { folder = "" } =
          packages.find((each) =>
            file.startsWith(path.join(top, each.folder, path.sep)),
          ) ?? {};
        return `${folder}\t${path.relative(path.join(top, folder), file)}\n`;
      })
      .join(""),
  );
}
