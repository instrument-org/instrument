// Fails the workspace's build when the workspace package, or anything it pulls in,
// imports Electron. The workspace runs in a process of its own
// (`@instrument-org/workspace/workspace-host`), where Electron's main-process
// modules do not exist, and later in plain Node with no Electron at all
// (docs/plans/agent-turn-off-the-main-thread.md).
//
// It reads that build's module graph, so an import through another
// monorepo package or a dependency the build bundles counts as much as one
// written in the workspace's own files, and so does a dynamic import. What
// it cannot look inside is a package the build leaves external (Studio's
// `dependencies` and `mainKeepsExternal` in electron.vite.config.ts), which
// loads from node_modules at run time: those count by name, `electron` and
// the `electron-*` packages, which are the ones among them that import it.

import type { Plugin } from "vite";

/** The monorepo packages the workspace's process runs: the workspace and what it imports of ours. */
const GUARDED = /\/packages\/(workspace|ai-gateway|shared)\//;
/**
 * Electron, and the Electron-only packages the build leaves external
 * (`electron-store`, `electron-log`...), which load it at run time where the
 * build cannot look.
 */
const ELECTRON = /^electron(-[\w-]+)?(\/|$)/;

/**
 * What the guard reads of one module in the build's graph: what it imports.
 * Rolldown lists no importers on an external module such as `electron`, so
 * the graph is walked from the imports.
 */
type ModuleImports = {
  dynamicallyImportedIds: readonly string[];
  importedIds: readonly string[];
};

/** A module id as a path with forward slashes, without a virtual prefix or a query. */
function plainId(id: string): string {
  return id.replace(/^\0/, "").replace(/\?.*$/, "").replaceAll("\\", "/");
}

/**
 * Each guarded module that reaches Electron, as the chain of imports from it
 * to Electron, shortest first. Walks back from Electron through every
 * importer, so each module gets its shortest way there.
 */
export function electronImportChains(
  moduleIds: Iterable<string>,
  importsOf: (id: string) => ModuleImports | null,
): string[][] {
  const importers = new Map<string, string[]>();
  const towardElectron = new Map<string, string | undefined>();
  const queue: string[] = [];
  const reached = (id: string) => {
    if (ELECTRON.test(id) && !towardElectron.has(id)) {
      towardElectron.set(id, undefined);
      queue.push(id);
    }
  };
  for (const id of moduleIds) {
    reached(id);
    const imports = importsOf(id);
    for (const imported of [
      ...(imports?.importedIds ?? []),
      ...(imports?.dynamicallyImportedIds ?? []),
    ]) {
      reached(imported);
      const list = importers.get(imported);
      if (list) {
        list.push(id);
      } else {
        importers.set(imported, [id]);
      }
    }
  }
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const importer of importers.get(next) ?? []) {
      if (!towardElectron.has(importer)) {
        towardElectron.set(importer, next);
        queue.push(importer);
      }
    }
  }
  const chains: string[][] = [];
  for (const id of towardElectron.keys()) {
    const file = plainId(id);
    if (!GUARDED.test(file) || file.includes("/node_modules/")) {
      continue;
    }
    const chain = [id];
    for (
      let step = towardElectron.get(id);
      step;
      step = towardElectron.get(step)
    ) {
      chain.push(step);
    }
    chains.push(chain);
  }
  return chains.toSorted((a, b) => a.length - b.length);
}

/** A Vite plugin that fails the build on any chain `electronImportChains` finds. */
export function noElectronInWorkspace(): Plugin {
  return {
    apply: "build",
    generateBundle() {
      const chains = electronImportChains(this.getModuleIds(), (id) =>
        this.getModuleInfo(id),
      );
      if (chains.length === 0) {
        return;
      }
      const shown = chains
        .slice(0, 5)
        .map((chain) => `  ${chain.map(plainId).join("\n    -> ")}`)
        .join("\n");
      this.error(
        `${chains.length} module(s) of the workspace package or what it imports reach Electron, which its own process does not have. Pass what it needs in from Studio instead. Shortest first:\n${shown}`,
      );
    },
    name: "no-electron-in-workspace",
  };
}
