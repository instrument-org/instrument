// Checks a candidate app directory against released builds before the API
// serves it: every installed build reads the served copy, so an entry that
// one of them cannot read, or that throws while it works out a card, breaks
// that build until the directory changes again.
//
//   node scripts/check-directory-against-releases.ts [--seed <file>] [--before <file>] [--tag <tag>]...
//
// --seed defaults to the directory this checkout assembled
// (packages/directory/scripts/assemble-directory.ts).
//
// With no --tag, checks the newest stable release (`vX.Y.Z`) and the newest
// beta (`vX.Y.Z-beta.N`). For each tag it checks the release out detached in
// a temporary worktree, installs the workspace package's dependencies, and
// runs the probe beside this file there: it applies the candidate with that
// build's own `applyServedAppCatalog`, its revision moved to now so the build
// takes it, and runs every entry through each card-detail function the build
// exports. It fails, naming the slug, function and tag, on a throw, on any
// result but "used", and on an entry the build dropped or swapped for its own
// copy. A field the build does not read is printed as a warning: new fields
// are how the directory grows, but one whose absence changes what an entry
// claims (as `homePathOnly` did) is the same kind of break.
//
// --before is a directory to compare with, for a change that should leave how
// each listed service is set up alone (a new field, a way added beside the
// others): the assembled file from the commit before the change. Each release
// reads both, and it also fails on a service in both whose `catalogWayIn`
// differs between them.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const CARD_FUNCTIONS = [
  "catalogWayIn",
  "catalogSignInKind",
  "directoryKeyWay",
  "catalogEntryLocalServer",
  "catalogOtherWays",
  "catalogEntryIconApp",
  "isDesktopAppOnly",
];
const WORKSPACE = "packages/workspace";
const PROBE_TEST = `${WORKSPACE}/src/directory-release-probe.test.ts`;
/**
 * The assembled directory, and what assembles it: in the directory package,
 * or in the workspace package in a build from before it had one. A build
 * older still has the seed committed and no assembler.
 */
const LAYOUTS = [
  {
    assembler: "packages/directory/scripts/assemble-directory.ts",
    seed: "packages/directory/catalog-seed.json",
  },
  {
    assembler: `${WORKSPACE}/scripts/assemble-directory.ts`,
    seed: `${WORKSPACE}/src/lib/apps/catalog-seed.json`,
  },
] as const;

const repo = path.resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: {
    before: { type: "string" },
    seed: {
      default: LAYOUTS[0].seed,
      type: "string",
    },
    tag: { multiple: true, type: "string" },
  },
});

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
}

function newestTag(pattern: RegExp): string | undefined {
  return git(
    "-c",
    "versionsort.suffix=-",
    "tag",
    "--list",
    "v*",
    "--sort=-v:refname",
  )
    .split("\n")
    .find((tag) => pattern.test(tag));
}

function releaseTags(): string[] {
  const tags = [
    newestTag(/^v\d+\.\d+\.\d+$/),
    newestTag(/^v\d+\.\d+\.\d+-beta\.\d+$/),
  ].filter((tag) => tag !== undefined);
  if (tags.length === 0) {
    throw new Error("No release tags found; fetch tags first");
  }
  return tags;
}

/** Where the checkout defines each card-detail function, as absolute paths. */
function cardFunctions(checkout: string) {
  const source = path.join(checkout, WORKSPACE, "src");
  const files = fs
    .readdirSync(source, { recursive: true, withFileTypes: true })
    .filter(
      (file) =>
        file.isFile() &&
        file.name.endsWith(".ts") &&
        !file.name.endsWith(".test.ts"),
    )
    .map((file) => {
      const at = path.join(file.parentPath, file.name);
      return { at, text: fs.readFileSync(at, "utf8") };
    });
  return CARD_FUNCTIONS.flatMap((name) =>
    files
      .filter(({ text }) =>
        new RegExp(`^export function ${name}\\b`, "m").test(text),
      )
      .map(({ at }) => ({ file: at, name })),
  );
}

/** Installs what the workspace package needs; the output of a failed install. */
function installDependencies(checkout: string): string | undefined {
  let output = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const install = spawnSync(
      "pnpm",
      [
        "install",
        "--frozen-lockfile",
        // The app's own downloads (Electron, ffmpeg) and git hooks are for
        // running the app, not for reading its directory code.
        "--ignore-scripts",
        "--filter",
        "@instrument-org/workspace...",
      ],
      { cwd: checkout, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    if (install.status === 0) {
      return undefined;
    }
    output = `${install.stdout}${install.stderr}`;
    if (attempt < 3) {
      console.log(`install failed (attempt ${attempt}/3), retrying in 15s`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15_000);
    }
  }
  return output;
}

type Outcome = {
  checked: string[];
  entries: number;
  failures: string[];
  notes: string[];
  result: string;
  warnings: string[];
};

function checkTag(tag: string, candidate: unknown, before?: unknown): string[] {
  const started = performance.now();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "directory-check-"));
  const checkout = path.join(scratch, "checkout");
  try {
    git("worktree", "add", "--quiet", "--detach", checkout, tag);
    console.log(`[${tag}] installing dependencies`);
    const install = installDependencies(checkout);
    if (install !== undefined) {
      return [`${tag}: pnpm install failed\n${install}`];
    }
    // A build whose directory is assembled from folders assembles it on
    // install, which `--ignore-scripts` skips.
    const layout = LAYOUTS.find(({ assembler }) =>
      fs.existsSync(path.join(checkout, assembler)),
    );
    if (
      layout !== undefined &&
      !fs.existsSync(path.join(checkout, layout.seed))
    ) {
      execFileSync("node", [path.join(checkout, layout.assembler)], {
        cwd: checkout,
        stdio: "ignore",
      });
    }
    const catalogFile = path.join(
      checkout,
      WORKSPACE,
      "src/lib/apps/catalog.ts",
    );
    const functions = cardFunctions(checkout);
    if (functions.length === 0) {
      return [`${tag}: found none of ${CARD_FUNCTIONS.join(", ")}`];
    }
    const notes = CARD_FUNCTIONS.filter(
      (name) => !functions.some((found) => found.name === name),
    ).map((name) => `${name} not exported by this build; skipped`);

    // A build takes only a directory newer than its own.
    const served = (name: string, directory: unknown) => {
      const file = path.join(scratch, name);
      fs.writeFileSync(
        file,
        JSON.stringify({
          ...(directory as object),
          revision: new Date().toISOString(),
        }),
      );
      return file;
    };
    const candidateFile = served("candidate.json", candidate);
    const beforeFile = before && served("before.json", before);
    const input = path.join(scratch, "input.json");
    fs.writeFileSync(
      input,
      JSON.stringify({ beforeFile, catalogFile, candidateFile, functions }),
    );
    const out = path.join(scratch, "out.json");
    fs.copyFileSync(
      path.join(
        import.meta.dirname,
        "check-directory-against-releases.probe.ts",
      ),
      path.join(checkout, PROBE_TEST),
    );
    console.log(`[${tag}] reading the candidate`);
    const probe = spawnSync(
      "pnpm",
      [
        "--filter",
        "@instrument-org/workspace",
        "exec",
        "vitest",
        "run",
        path.relative(
          path.join(checkout, WORKSPACE),
          path.join(checkout, PROBE_TEST),
        ),
      ],
      {
        cwd: checkout,
        encoding: "utf8",
        env: {
          ...process.env,
          DIRECTORY_PROBE_IN: input,
          DIRECTORY_PROBE_OUT: out,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    if (!fs.existsSync(out)) {
      return [`${tag}: the probe did not run\n${probe.stdout}${probe.stderr}`];
    }
    const outcome = JSON.parse(fs.readFileSync(out, "utf8")) as Outcome;
    for (const note of [...notes, ...outcome.notes]) {
      console.log(`[${tag}] note: ${note}`);
    }
    for (const warning of outcome.warnings) {
      console.log(`[${tag}] warning: ${warning}`);
    }
    const seconds = ((performance.now() - started) / 1000).toFixed(0);
    console.log(
      `[${tag}] ${outcome.entries} entries through ${outcome.checked.join(", ")}: ` +
        `${outcome.failures.length} failure(s) in ${seconds}s`,
    );
    return outcome.failures.map((failure) => `${tag}: ${failure}`);
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", checkout], {
      cwd: repo,
    });
    fs.rmSync(scratch, { force: true, recursive: true });
  }
}

function readDirectory(file: string): unknown {
  return JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
}

const candidate = readDirectory(values.seed);
const before = values.before && readDirectory(values.before);
const tags = values.tag ?? releaseTags();
console.log(
  `Checking ${values.seed} against ${tags.join(", ")}${values.before ? `, compared with ${values.before}` : ""}`,
);
const failures = tags.flatMap((tag) => checkTag(tag, candidate, before));
if (failures.length > 0) {
  console.error(`\n${failures.length} failure(s):`);
  for (const failure of failures) {
    console.error(`  ${failure}`);
  }
  process.exit(1);
}
console.log("Every release reads the candidate directory.");
