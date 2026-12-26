// Fails when what the app loads before its first window grows past its
// budget, or takes in a package that belongs behind a dynamic import, and when
// any file of main or the renderer has a character V8 stores the whole file at
// two bytes a character for. Makes a production build and reads the startup
// manifests it writes (`electron-builder/startup-bundle.ts`):
//
//   pnpm --filter @instrument-org/studio check:startup
//
// The build goes to `out/startup-check/`, so a dev instance running from
// `out/` in the same checkout keeps its files.
//
// The banned packages are the guard: a banned package is moved behind an
// `import()` where it is first used rather than unbanned. Each budget sits
// about 20% above what loads today, so it catches an accident (a large
// package pulled into startup) and ordinary growth passes; the sizes print on
// every run.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  BUNDLES,
  type BundleName,
} from "../electron-builder/bundled-packages.ts";
import {
  readStartupBundle,
  type StartupBundle,
} from "../electron-builder/startup-bundle.ts";

const STUDIO_DIR = path.resolve(import.meta.dirname, "..");
// Absolute: the renderer's build resolves a relative one against its root.
const OUT_DIR = path.join(STUDIO_DIR, "out", "startup-check");

const MB = 1024 * 1024;

const STARTUP = {
  // Everything main evaluates to start: `boot.ts`, `before-ready.ts` and
  // `index.ts`. just-bash is not banned yet: the workspace's file layers
  // import it throughout.
  main: {
    banned: [
      "@anthropic-ai/claude-agent-sdk",
      "@ghostery/adblocker",
      "@milkdown/crepe",
      "@zip.js/zip.js",
      "katex",
      "htmlparser2",
      "parse5",
    ],
    budgetBytes: 12.6 * MB,
  },
  // What main evaluates before its first window is up: `boot.ts` and
  // `before-ready.ts`, which settle the workspace's folders and make the
  // window, and none of the agent. Code there imports the workspace from
  // `@instrument-org/workspace/launch` and reaches the rest through
  // `index.ts`, which loads once the window is up.
  "main before-window": {
    banned: ["@modelcontextprotocol/sdk", "ai", "just-bash"],
    budgetBytes: 1.2 * MB,
    hint: "Load it from `index.ts` or with `import()` once the window is up, or import the workspace from `@instrument-org/workspace/launch`.",
  },
  preload: {
    banned: [],
    budgetBytes: 0.05 * MB,
  },
  // Everything a window loads before it can draw.
  renderer: {
    banned: [
      "@anthropic-ai/claude-agent-sdk",
      "@excalidraw/excalidraw",
      "@milkdown/crepe",
      "just-bash",
      "katex",
      "mermaid",
      "pele",
      "prosemirror-view",
    ],
    budgetBytes: 13 * MB,
  },
} satisfies Partial<
  Record<
    BundleName | `${BundleName} ${string}`,
    { banned: string[]; budgetBytes: number; hint?: string }
  >
>;

/** What is wrong with one build's startup path, one line per problem. */
export function startupProblems(
  name: string,
  startup: StartupBundle,
  {
    banned,
    budgetBytes,
    hint = "Import it with `import()` where it is first used.",
  }: { banned: string[]; budgetBytes: number; hint?: string },
) {
  const problems: string[] = [];
  if (startup.bytes > budgetBytes) {
    const largest = Object.entries(startup.packages)
      .slice(0, 5)
      .map(([pkg, bytes]) => `${pkg} ${(bytes / MB).toFixed(2)} MB`)
      .join(", ");
    problems.push(
      `${name}: ${(startup.bytes / MB).toFixed(2)} MB loads at startup, over its ${(budgetBytes / MB).toFixed(2)} MB budget. Largest: ${largest}.`,
    );
  }
  const loaded = new Set([
    ...Object.keys(startup.packages),
    ...startup.externals,
  ]);
  for (const pkg of banned) {
    if (loaded.has(pkg)) {
      problems.push(`${name}: ${pkg} loads at startup. ${hint}`);
    }
  }
  return problems;
}

/**
 * Where a built file first has a character above U+00FF, which makes V8 store
 * all of it at two bytes a character, or undefined when it has none.
 */
export function wideCharacterProblem(file: string, code: string) {
  const found = /[\u{100}-\u{10ffff}]/u.exec(code);
  if (!found) {
    return undefined;
  }
  const before = code.slice(0, found.index).split("\n");
  const codePoint = (found[0].codePointAt(0) ?? 0).toString(16).toUpperCase();
  const around = code
    .slice(Math.max(0, found.index - 50), found.index + 30)
    .replaceAll(/\s+/g, " ")
    .trim();
  return `${file}:${before.length}:${(before.at(-1) ?? "").length + 1}: ${found[0]} (U+${codePoint.padStart(4, "0")}) in \`${around}\` doubles the memory the file takes. Write it as a \\u escape in the source: the build cannot escape one in a tagged template or a comment it keeps.`;
}

if (import.meta.main) {
  execFileSync("pnpm", ["run", "build", "--outDir", OUT_DIR], {
    cwd: STUDIO_DIR,
    shell: process.platform === "win32",
    stdio: "inherit",
  });
  const problems: string[] = [];
  for (const name of Object.keys(STARTUP) as (keyof typeof STARTUP)[]) {
    const limits = STARTUP[name];
    const [bundle, part] = name.split(" ") as [BundleName, string?]; // The keys above.
    const startup = readStartupBundle(bundle, OUT_DIR, part);
    if (!startup) {
      problems.push(
        `${name}: no startup manifest under ${OUT_DIR}. Keep recordStartupBundle("${bundle}") in electron.vite.config.ts.`,
      );
      continue;
    }
    problems.push(...startupProblems(name, startup, limits));
    console.log(
      `${name}: ${(startup.bytes / MB).toFixed(2)} MB of ${(limits.budgetBytes / MB).toFixed(2)} MB at startup, ${startup.files.length} files`,
    );
  }
  for (const name of ["main", "renderer"] as const) {
    const dir = path.join(OUT_DIR, BUNDLES[name]);
    for (const file of readdirSync(dir, { recursive: true })
      .map(String)
      .filter((entry) => /\.[cm]?js$/.test(entry))) {
      const problem = wideCharacterProblem(
        path.join(name, file),
        readFileSync(path.join(dir, file), "utf8"),
      );
      if (problem) {
        problems.push(problem);
      }
    }
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
}
