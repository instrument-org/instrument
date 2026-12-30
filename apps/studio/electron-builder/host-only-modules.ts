// Fails main's build when it has a module only the workspace's host process
// may run: what runs the workspace, what writes the chats' records, the synced
// stores and the key files, and the workspace's places, each of which a second
// process would write beside the host or read as if it were the host.
//
// It reads what the bundler kept rather than what the source imports: a module
// whose code was all dropped as unused is not in main, so an entry main shares
// with the host may still import one. That holds only of a build of main alone,
// since a bundle shared with the host keeps whatever either of them uses.

import type { Plugin } from "vite";

const HOST_ONLY_MODULES = [
  /\/packages\/workspace\/src\/machines\//,
  /\/packages\/workspace\/src\/rpc\/(index\.ts|routes\/)/,
  /\/packages\/workspace\/src\/lib\/workspace(-db|-places)?\.ts$/,
  /\/packages\/workspace\/src\/lib\/local-records\/held-copies\.ts$/,
  /\/packages\/workspace\/src\/lib\/model-access\/key-store\.ts$/,
  /\/packages\/workspace\/src\/lib\/records\/(chat|installed)-records\.ts$/,
  /\/packages\/workspace\/src\/lib\/synced-store\/held-stores\.ts$/,
  /\/packages\/workspace\/src\/lib\/workspace-host\/(boot|copier-from-main|host(-[a-z-]+)?|shell-from-main|start-workspace)\.ts$/,
  /\/packages\/workspace\/src\/lib\/workspace-host\/internal\//,
];

/** What the bundler kept of one module. */
type KeptModule = { code: string; exports: readonly string[] };

/** A module id as a path with forward slashes, without a virtual prefix or a query. */
function plainId(id: string): string {
  return id.replace(/^\0/, "").replace(/\?.*$/, "").replaceAll("\\", "/");
}

/** Whether `code` names one of `names`, as the bundler writes it: whole, or with `$1` after it. */
function namesOneOf(code: string, names: readonly string[]): boolean {
  return names.some((name) => new RegExp(`\\b${name}\\b`).test(code));
}

/**
 * Each host-only module in `kept`, as the chain of imports from one of
 * `entries` to it, shortest first. The last link is a module whose kept code
 * names something the host-only one exports, where there is one, since others
 * may import it for what was dropped.
 */
export function hostOnlyChains({
  entries,
  importsOf,
  kept,
}: {
  entries: readonly string[];
  importsOf: (id: string) => readonly string[];
  kept: ReadonlyMap<string, KeptModule>;
}): string[][] {
  const reachedFrom = new Map<string, string | undefined>(
    entries.map((id) => [id, undefined]),
  );
  const importers = new Map<string, string[]>();
  for (const id of reachedFrom.keys()) {
    for (const imported of importsOf(id)) {
      importers.set(imported, [...(importers.get(imported) ?? []), id]);
      if (!reachedFrom.has(imported)) {
        reachedFrom.set(imported, id);
      }
    }
  }
  const chainTo = (id: string) => {
    const chain: string[] = [];
    for (let at: string | undefined = id; at; at = reachedFrom.get(at)) {
      chain.unshift(at);
    }
    return chain;
  };
  return [...kept]
    .filter(
      ([id, { code }]) =>
        code !== "" &&
        HOST_ONLY_MODULES.some((pattern) => pattern.test(plainId(id))),
    )
    .map(([id, { exports }]) => {
      const user = importers
        .get(id)
        ?.find((importer) =>
          namesOneOf(kept.get(importer)?.code ?? "", exports),
        );
      return user === undefined ? chainTo(id) : [...chainTo(user), id];
    })
    .toSorted((a, b) => a.length - b.length);
}

/** A Vite plugin for main's build that fails it on any chain `hostOnlyChains` finds. */
export function noHostOnlyModules(): Plugin {
  return {
    apply: "build",
    generateBundle(_options, bundle) {
      const kept = new Map<string, KeptModule>();
      const entries: string[] = [];
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") {
          continue;
        }
        if (output.isEntry && output.facadeModuleId) {
          entries.push(output.facadeModuleId);
        }
        for (const [id, module] of Object.entries(output.modules)) {
          kept.set(id, {
            code: module.code ?? "",
            exports: module.renderedExports,
          });
        }
      }
      const chains = hostOnlyChains({
        entries,
        importsOf: (id) => {
          const module = this.getModuleInfo(id);
          return module
            ? [...module.importedIds, ...module.dynamicallyImportedIds]
            : [];
        },
        kept,
      });
      if (chains.length === 0) {
        return;
      }
      const shown = chains
        .slice(0, 5)
        .map(
          (chain) =>
            `  ${chain
              .map((id) =>
                plainId(id).replace(/^.*\/(?=(apps|packages)\/)/, ""),
              )
              .join("\n    -> ")}`,
        )
        .join("\n");
      this.error(
        `Main's build has ${chains.length} module(s) only the workspace's host process may run (HOST_ONLY_MODULES in electron-builder/host-only-modules.ts). Ask the host through lib/workspace-host-client.ts, take the value as an argument, or move what main needs to a module of its own:\n${shown}`,
      );
    },
    name: "no-host-only-modules",
  };
}
