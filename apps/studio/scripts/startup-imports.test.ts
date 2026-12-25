// land: every landing. It reads main's source and the workspace's as text,
// which `vitest related` cannot trace.
// turn end: apps/studio/src/electron-main/**/*.ts, apps/studio/src/shared/**/*.ts, packages/*/src/**/*.ts, packages/*/package.json

import { readFileSync } from "node:fs";
import path from "node:path";
import { parseSync } from "vite";
import { describe, expect, it } from "vitest";

import { MAIN_STARTUP_BANS } from "./check-startup-bundle.ts";

const STUDIO = path.resolve(import.meta.dirname, "..");
const REPO = path.resolve(STUDIO, "../..");

/** What main evaluates to start, as `electron.vite.config.ts` measures it. */
const MAIN_STARTUP_ROOTS = ["boot.ts", "before-ready.ts", "index.ts"].map(
  (file) => path.join(STUDIO, "src/electron-main", file),
);

/** Each monorepo package's folder and its `exports`, by name. */
function monorepoPackages() {
  const found = new Map<string, { dir: string; exports: unknown }>();
  for (const name of ["ai-gateway", "directory", "shared", "workspace"]) {
    const dir = path.join(REPO, "packages", name);
    const manifest: unknown = JSON.parse(
      readFileSync(path.join(dir, "package.json"), "utf8"),
    );
    const { exports, name: packageName } = manifest as {
      exports: unknown;
      name: string;
    }; // A package.json of this repo, read for these two fields.
    found.set(packageName, { dir, exports });
  }
  return found;
}

const SOURCE_EXTENSIONS = ["", ".ts", ".tsx", "/index.ts"];

/** A module whose imports load more: anything but data (JSON, a stylesheet). */
const SCRIPT = /\.[cm]?[jt]sx?$/;

function sourceFile(base: string): string {
  if (path.extname(base) && !SCRIPT.test(base)) {
    // Data, which may be generated and imports nothing.
    return base;
  }
  const candidates = [
    ...SOURCE_EXTENSIONS.map((extension) => base + extension),
    ...(base.endsWith(".js") ? [base.replace(/\.js$/, ".ts")] : []),
  ];
  for (const candidate of candidates) {
    try {
      readFileSync(candidate);
      return candidate;
    } catch {
      // Not this spelling.
    }
  }
  throw new Error(`No source file for ${base}`);
}

type Reached = { file: string } | { external: string };

/**
 * What `specifier` imported from `from` loads: one of this repo's files, or
 * an npm package by name. Undefined for an import with a query (a worker's
 * own bundle, a file's contents), which loads nothing into main.
 */
function resolve(
  from: string,
  specifier: string,
  packages: ReturnType<typeof monorepoPackages>,
): Reached | undefined {
  if (specifier.includes("?")) {
    return undefined;
  }
  if (specifier.startsWith(".")) {
    return { file: sourceFile(path.resolve(path.dirname(from), specifier)) };
  }
  if (specifier.startsWith("@/")) {
    return { file: sourceFile(path.join(STUDIO, "src", specifier.slice(2))) };
  }
  const [scope = "", name = ""] = specifier.split("/");
  const packageName = scope.startsWith("@") ? `${scope}/${name}` : scope;
  const local = packages.get(packageName);
  if (!local) {
    return { external: packageName };
  }
  const entry = `.${specifier.slice(packageName.length)}`;
  const target = (local.exports as Record<string, unknown>)[entry];
  if (typeof target !== "string") {
    throw new Error(`${packageName} exports no ${entry}`);
  }
  return { file: sourceFile(path.join(local.dir, target)) };
}

/**
 * Every module `roots` evaluate (by default, what main evaluates to start), by
 * the static imports and re-exports that carry a value, with the module that
 * first imported each.
 */
function startupGraph(roots = MAIN_STARTUP_ROOTS) {
  const packages = monorepoPackages();
  const importedBy = new Map<string, string | undefined>(
    roots.map((root) => [root, undefined]),
  );
  const externals = new Map<string, string>();
  const queue = [...roots];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (!SCRIPT.test(file)) {
      continue;
    }
    const { module } = parseSync(file, readFileSync(file, "utf8"));
    const specifiers = [
      ...module.staticImports
        .filter(
          ({ entries }) =>
            entries.length === 0 || entries.some(({ isType }) => !isType),
        )
        .map(({ moduleRequest }) => moduleRequest.value),
      ...module.staticExports.flatMap(({ entries }) =>
        entries.flatMap(({ isType, moduleRequest }) =>
          moduleRequest && !isType ? [moduleRequest.value] : [],
        ),
      ),
    ];
    for (const specifier of specifiers) {
      const reached = resolve(file, specifier, packages);
      if (reached === undefined) {
        continue;
      }
      if ("external" in reached) {
        if (!externals.has(reached.external)) {
          externals.set(reached.external, file);
        }
      } else if (!importedBy.has(reached.file)) {
        importedBy.set(reached.file, file);
        queue.push(reached.file);
      }
    }
  }
  return { externals, importedBy };
}

/** How main's startup reaches `file`, from its root, by repo paths. */
function chainTo(
  file: string,
  importedBy: Map<string, string | undefined>,
): string {
  const chain: string[] = [];
  for (let at: string | undefined = file; at; at = importedBy.get(at)) {
    chain.unshift(path.relative(REPO, at).replaceAll("\\", "/"));
  }
  return chain.join(" > ");
}

describe("main's startup", () => {
  const { externals, importedBy } = startupGraph();

  it("loads none of the workspace's actor, routers or shell", () => {
    const banned = [...importedBy.keys()].flatMap((file) => {
      const relative = path.relative(REPO, file).replaceAll("\\", "/");
      return MAIN_STARTUP_BANS.modules.some((pattern) => pattern.test(relative))
        ? [chainTo(file, importedBy)]
        : [];
    });
    const packages = MAIN_STARTUP_BANS.packages.flatMap((name) => {
      const from = externals.get(name);
      return from ? [`${chainTo(from, importedBy)} > ${name}`] : [];
    });
    expect([...banned, ...packages]).toEqual([]);
  });
});

describe("the AI gateway's entry for main", () => {
  it("loads neither the AI SDK nor the MCP SDK", () => {
    const { externals, importedBy } = startupGraph([
      path.join(REPO, "packages/ai-gateway/src/electron.ts"),
    ]);
    const loaded = [
      "ai",
      "@ai-sdk/gateway",
      "@modelcontextprotocol/sdk",
    ].flatMap((name) => {
      const from = externals.get(name);
      return from ? [`${chainTo(from, importedBy)} > ${name}`] : [];
    });
    expect(loaded).toEqual([]);
  });
});
