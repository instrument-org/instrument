import { readFileSync } from "node:fs";
import path from "node:path";
import { parseSync } from "vite";

/*
 * What a file of this repo imports, read from source, for the tests that
 * hold what main may load (`startup-imports.test.ts`) and what the code
 * that answers the workspace's process may reach (`host-loops.test.ts`).
 */

export const STUDIO = path.resolve(import.meta.dirname, "..");
export const REPO = path.resolve(STUDIO, "../..");

/** `file` by its path in the repo. */
export function repoPath(file: string): string {
  return path.relative(REPO, file).replaceAll("\\", "/");
}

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

/** The module an `import()` names in `text`, its argument as written. */
function literalOf(text: string): string {
  const name = /^(["'`])([^"'`$]*)\1$/.exec(text)?.[2];
  if (name === undefined) {
    throw new Error(`import(${text}) names no module this can follow`);
  }
  return name;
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
 * Every module `roots` evaluate, by the static imports and re-exports that
 * carry a value, and with `dynamic` by each `import()` too, which loads its
 * module only once it runs: the module that first imported each, the npm
 * packages reached, and what each module imports of this repo's.
 */
export function importGraph(
  roots: readonly string[],
  { dynamic = false }: { dynamic?: boolean } = {},
) {
  const packages = monorepoPackages();
  const importedBy = new Map<string, string | undefined>(
    roots.map((root) => [root, undefined]),
  );
  const externals = new Map<string, string>();
  const imports = new Map<string, Set<string>>();
  const queue = [...roots];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (!SCRIPT.test(file)) {
      continue;
    }
    const source = readFileSync(file, "utf8");
    const { module } = parseSync(file, source);
    const imported = new Set<string>();
    imports.set(file, imported);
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
      ...(dynamic
        ? module.dynamicImports.map(({ moduleRequest }) =>
            literalOf(source.slice(moduleRequest.start, moduleRequest.end)),
          )
        : []),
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
      } else {
        imported.add(reached.file);
        if (!importedBy.has(reached.file)) {
          importedBy.set(reached.file, file);
          queue.push(reached.file);
        }
      }
    }
  }
  return { externals, importedBy, imports };
}

/** How the graph reaches `file`, from its root, by repo paths. */
export function chainTo(
  file: string,
  importedBy: Map<string, string | undefined>,
): string {
  const chain: string[] = [];
  for (let at: string | undefined = file; at; at = importedBy.get(at)) {
    chain.unshift(repoPath(at));
  }
  return chain.join(" > ");
}
