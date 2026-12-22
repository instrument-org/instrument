// land: every landing. It reads source as text, which `vitest related` cannot
// trace to the change that breaks it, so scripts/land.sh always runs it.
// turn end: apps/studio/src/electron-main/**, apps/studio/src/shared/**
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import boundary from "./workspace-boundary.json";

/**
 * Where main reaches the running workspace, held to a list that may only
 * shrink, while main is untangled from it so the workspace can run in its own
 * process (`docs/plans/workspace-in-its-host-process.md`).
 *
 * `workspace-boundary.json` sorts every value main and `src/shared` import
 * from the workspace package:
 *
 * - `pure`: reads nothing of the running workspace, so either process can
 *   import it. A new import of one is fine anywhere. The app directory is
 *   one: each process keeps a copy of its own, with its own change event,
 *   and main uses a served copy in its copy before telling the host
 *   (`lib/app-catalog.ts`).
 * - `reaches`: reads or changes the running workspace (its config, synced
 *   stores, chat records, publisher, actor, or module state the workspace
 *   writes), with the files that import it. A file not listed fails.
 *
 * `readsRunningWorkspace` lists the files that use the RPC context's
 * `workspaceConfig` or `workspaceRef`, or take the whole context from
 * `hostContext`, which reach the workspace without importing anything.
 *
 * Files are named from main's folder, so a file in `src/shared` is
 * `../shared/<file>`. Main, the renderer and the host all import `src/shared`,
 * so it imports only `pure` values.
 */

const MAIN_DIR = import.meta.dirname;
const SHARED_DIR = path.join(MAIN_DIR, "../shared");

type Imports = {
  /** Value names imported from the workspace package, each with its files. */
  values: Map<string, Set<string>>;
  /** Files using the RPC context's handles on the running workspace. */
  contextReaders: string[];
  /** Files that name the package in an import this scan cannot read. */
  unread: string[];
};

function importedNames(list: string): string[] {
  return list
    .split(",")
    .map((specifier) => specifier.trim())
    .filter((specifier) => specifier !== "" && !specifier.startsWith("type "))
    .map((specifier) => specifier.split(/\s+as\s+|\s*:\s*/)[0] ?? specifier);
}

function scanMain(): Imports {
  const values = new Map<string, Set<string>>();
  const contextReaders: string[] = [];
  const unread: string[] = [];
  const note = (name: string, file: string) => {
    const files = values.get(name) ?? new Set();
    files.add(file);
    values.set(name, files);
  };
  const files = [MAIN_DIR, SHARED_DIR]
    .flatMap((dir) =>
      fs
        .readdirSync(dir, { recursive: true })
        .map((file) => path.join(dir, String(file))),
    )
    .filter(
      (file) =>
        /\.(ts|tsx|mts)$/.test(file) &&
        !/\.test\.tsx?$/.test(file) &&
        !file.endsWith(".d.ts"),
    );
  for (const file of files) {
    const name = path.relative(MAIN_DIR, file).split(path.sep).join("/");
    let source = fs.readFileSync(file, "utf8");
    if (/\b(workspace(Config|Ref)|hostContext)\b/.test(source)) {
      contextReaders.push(name);
    }
    source = source
      .replaceAll(
        /import\s+type\s*\{[^}]*\}\s*from\s*"@instrument-org\/workspace[^"]*";/g,
        "",
      )
      .replaceAll(
        /import\s*\{([^}]*)\}\s*from\s*"@instrument-org\/workspace[^"]*";/g,
        (_, list: string) => {
          for (const imported of importedNames(list)) note(imported, name);
          return "";
        },
      )
      .replaceAll(
        /import\s+\w+\s+from\s*"(@instrument-org\/workspace[^"]*)";/g,
        (_, specifier: string) => {
          note(specifier, name);
          return "";
        },
      )
      .replaceAll(
        /\{([^{}]*)\}\s*=\s*await\s+import\(\s*"@instrument-org\/workspace[^"]*"\s*\)/g,
        (_, list: string) => {
          for (const imported of importedNames(list)) note(imported, name);
          return "";
        },
      );
    if (source.includes('"@instrument-org/workspace')) {
      unread.push(name);
    }
  }
  return { contextReaders: contextReaders.sort(), unread, values };
}

const reaches: Record<string, string[] | undefined> = boundary.reaches;
const pure = new Set(boundary.pure);

describe("main's reach into the running workspace", () => {
  const scanned = scanMain();

  it("reads every import of the workspace package", () => {
    expect(
      scanned.unread,
      "These files import the workspace package in a form this test does not read; import named values instead.",
    ).toEqual([]);
  });

  it("grows nowhere", () => {
    const unsorted = [...scanned.values.keys()].filter(
      (name) => !pure.has(name) && reaches[name] === undefined,
    );
    expect
      .soft(
        unsorted,
        "Sort each new workspace import in workspace-boundary.json: `pure` if it reads nothing of the running workspace (its config, synced stores, chat records, publisher, actor, or module state the workspace writes), else `reaches` with its files.",
      )
      .toEqual([]);

    expect
      .soft(
        [...scanned.values].flatMap(([name, files]) =>
          [...files]
            .filter((file) => file.startsWith("../shared/") && !pure.has(name))
            .map((file) => `${name} in ${file}`),
        ),
        "Main, the renderer and the host all import src/shared, so it imports only `pure` values from the workspace package.",
      )
      .toEqual([]);

    const newPlaces = [...scanned.values].flatMap(([name, files]) =>
      [...files]
        .filter((file) => reaches[name] && !reaches[name].includes(file))
        .map((file) => `${name} in ${file}`),
    );
    expect
      .soft(
        newPlaces,
        "Main is being untangled from the running workspace (docs/plans/workspace-in-its-host-process.md). Reach it through a file already listed for the value, or ask before adding this file to `reaches`.",
      )
      .toEqual([]);

    expect
      .soft(
        scanned.contextReaders.filter(
          (file) => !boundary.readsRunningWorkspace.includes(file),
        ),
        "These files use the RPC context's workspaceConfig or workspaceRef, or take it from hostContext. Reach the workspace through a file already listed in `readsRunningWorkspace`.",
      )
      .toEqual([]);
  });

  it("lists no place main stopped reaching", () => {
    const gone = Object.entries(reaches).flatMap(([name, files = []]) =>
      files
        .filter((file) => !scanned.values.get(name)?.has(file))
        .map((file) => `${name} in ${file}`),
    );
    expect
      .soft(
        gone,
        "Main no longer reaches the workspace here: take these out of `reaches` in workspace-boundary.json, so the list only shrinks.",
      )
      .toEqual([]);
    expect
      .soft(
        boundary.readsRunningWorkspace.filter(
          (file) => !scanned.contextReaders.includes(file),
        ),
        "Take these out of `readsRunningWorkspace` in workspace-boundary.json.",
      )
      .toEqual([]);
  });
});
