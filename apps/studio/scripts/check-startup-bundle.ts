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
// `import()` where it is first used rather than unbanned. Main also bans
// the modules that run the workspace, which runs in its host process alone.
// Each budget sits about 20% above what loads today, so it catches an
// accident (a large package pulled into startup) and ordinary growth
// passes; the sizes print on every run.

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

/**
 * What main's startup leaves out: packages it loads with `import()` where
 * first used, and the workspace itself, its machines, routers and host, which
 * run in the host process alone. Module patterns match paths from the repo
 * root. `startup-imports.test.ts` checks main's source against both, so a
 * break shows without a build.
 */
export const MAIN_STARTUP_BANS = {
  modules: [
    /^packages\/workspace\/src\/machines\//,
    /^packages\/workspace\/src\/lib\/workspace\.ts$/,
    /^packages\/workspace\/src\/rpc\/(index\.ts|routes\/)/,
    /^packages\/workspace\/src\/lib\/workspace-host\/(boot|copier-from-main|host(-[a-z-]+)?|shell-from-main|start-workspace)\.ts$/,
    /^packages\/workspace\/src\/lib\/workspace-host\/internal\//,
  ],
  packages: [
    "@ai-sdk/gateway",
    "@anthropic-ai/claude-agent-sdk",
    "@ghostery/adblocker",
    "@milkdown/crepe",
    "@modelcontextprotocol/sdk",
    "@zip.js/zip.js",
    "ai",
    "htmlparser2",
    "just-bash",
    "katex",
    "parse5",
  ],
};

const STARTUP = {
  // Everything main evaluates to start: `boot.ts`, `before-ready.ts` and
  // `index.ts`.
  main: {
    banned: MAIN_STARTUP_BANS.packages,
    // Importing anything from the package's barrel keeps every module it
    // re-exports that does something as it loads, so a re-export of one
    // would load the workspace in main with no import of it there.
    bannedModules: MAIN_STARTUP_BANS.modules,
    budgetBytes: 7.8 * MB,
    moduleHint:
      "The workspace runs in its host process alone: keep it out of what main imports from @instrument-org/workspace, re-exports included.",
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
  // Everything the workspace's host evaluates to start, from `host-main.ts`.
  // HTML is read into Markdown in a worker of its own.
  "main workspace-host": {
    banned: ["htmlparser2"],
    budgetBytes: 10.1 * MB,
    hint: "Import it with `import()` where it is first used, or keep it in the worker that uses it.",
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
    {
      banned: string[];
      bannedModules?: RegExp[];
      budgetBytes: number;
      hint?: string;
      moduleHint?: string;
    }
  >
>;

/** What is wrong with one build's startup path, one line per problem. */
export function startupProblems(
  name: string,
  startup: StartupBundle,
  {
    banned,
    bannedModules = [],
    budgetBytes,
    hint = "Import it with `import()` where it is first used.",
    moduleHint = hint,
  }: {
    banned: string[];
    bannedModules?: RegExp[];
    budgetBytes: number;
    hint?: string;
    moduleHint?: string;
  },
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
  for (const module of startup.packageModules) {
    if (bannedModules.some((pattern) => pattern.test(module))) {
      problems.push(`${name}: ${module} loads at startup. ${moduleHint}`);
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
