// Fails the main build when a chunk one of its entries can load is another
// entry. Every entry of that build is a program that runs as it loads: the
// app (`boot.ts`), the workspace's host, the agent's shell, the records
// copier, each worker. A program that loads another runs it in its own
// process, and the host's ends a process that is not one of its own, so main
// loading it quits the app.
//
// Nothing in the source has to import an entry for that. The bundler puts a
// module an entry shares with other code into the entry's own chunk where it
// can, and whatever else needs that module then imports the entry. Only the
// finished chunks show it, and an `import()` runs what it loads just as an
// `import` does, so both count.

import type { Plugin, Rolldown } from "vite";

/** What the guard reads of one output chunk. */
type ChunkImports = Pick<
  Rolldown.OutputChunk,
  "dynamicImports" | "fileName" | "imports" | "isEntry"
>;

/**
 * Each way an entry's chunks reach another entry's, as the chunks from the one
 * to the other, one for each pair of them.
 */
export function entriesLoadedByAnother(chunks: ChunkImports[]): string[][] {
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const chains: string[][] = [];
  for (const entry of chunks.filter((chunk) => chunk.isEntry)) {
    const seen = new Set([entry.fileName]);
    const queue = [[entry.fileName]];
    for (let chain = queue.shift(); chain; chain = queue.shift()) {
      const chunk = byName.get(chain.at(-1) ?? "");
      for (const imported of [
        ...(chunk?.imports ?? []),
        ...(chunk?.dynamicImports ?? []),
      ]) {
        const next = byName.get(imported);
        if (!next || seen.has(imported)) {
          continue;
        }
        seen.add(imported);
        if (next.isEntry) {
          // What it goes on to load is its own chains' to report.
          chains.push([...chain, imported]);
        } else {
          queue.push([...chain, imported]);
        }
      }
    }
  }
  return chains;
}

/** A Vite plugin that fails the build on any chain `entriesLoadedByAnother` finds. */
export function entriesApart(): Plugin {
  return {
    apply: "build",
    generateBundle(_options, bundle) {
      const chains = entriesLoadedByAnother(
        Object.values(bundle).filter((output) => output.type === "chunk"),
      );
      if (chains.length === 0) {
        return;
      }
      const shown = chains
        .map((chain) => `  ${chain.join("\n    -> ")}`)
        .join("\n");
      this.error(
        `${chains.length} entry chunk(s) of the main build would run inside another program, which runs what it loads. Import what the first needs from a narrower module than one the entry shares, such as a package's whole barrel:\n${shown}`,
      );
    },
    name: "entries-apart",
  };
}
