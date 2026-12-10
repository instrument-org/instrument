// Copied into a released build's checkout by check-directory-against-releases.ts
// and run there as a vitest test file, so it reads a candidate directory with
// that build's own code. What it finds goes to the JSON file
// DIRECTORY_PROBE_OUT names; the test fails only when it cannot run at all.
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

type Input = {
  /** The released build's catalog.ts. */
  catalogFile: string;
  /** The candidate directory document, its revision already newer. */
  candidateFile: string;
  /** Every card-detail function the build exports, by the file it is in. */
  functions: { file: string; name: string }[];
};

type Entry = { slug: string };
type Module = Record<string, unknown>;

/** Paths of fields the candidate gives that the build's entry no longer has. */
function strippedFields(raw: unknown, read: unknown, at: string): string[] {
  if (Array.isArray(raw) && Array.isArray(read)) {
    return raw.length === read.length
      ? raw.flatMap((item, index) =>
          strippedFields(item, read[index], `${at}[${index}]`),
        )
      : [];
  }
  if (!isObject(raw) || !isObject(read)) {
    return [];
  }
  // A Mac app's scripts are always the build's own (`withBuiltInScripts`).
  if (read.format === "app-scripts") {
    return [];
  }
  return Object.keys(raw).flatMap((key) =>
    key in read
      ? strippedFields(raw[key], read[key], `${at}.${key}`)
      : [`${at}.${key}`],
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function callable(module: Module, name: string) {
  const value = module[name];
  return typeof value === "function"
    ? // A module export of unknown shape, narrowed to a function only.
      (value as (...args: unknown[]) => unknown)
    : undefined;
}

it("reads the candidate directory", async () => {
  const input = JSON.parse(
    fs.readFileSync(String(process.env.DIRECTORY_PROBE_IN), "utf8"),
  ) as Input;
  const failures: string[] = [];
  const notes: string[] = [];
  const warnings: string[] = [];

  const catalog = (await import(input.catalogFile)) as Module;
  const apply = callable(catalog, "applyServedAppCatalog");
  const current = callable(catalog, "getAppCatalog");
  if (apply === undefined || current === undefined) {
    throw new Error("catalog.ts has no applyServedAppCatalog or getAppCatalog");
  }
  const builtIn = new Set(current() as Entry[]);
  const candidate = JSON.parse(
    fs.readFileSync(input.candidateFile, "utf8"),
  ) as { entries: unknown[] };
  const result = apply(candidate);
  if (result !== "used") {
    failures.push(`applyServedAppCatalog returned "${String(result)}"`);
  }
  const served = current() as Entry[];

  for (const raw of candidate.entries) {
    const slug = isObject(raw) ? String(raw.slug) : JSON.stringify(raw);
    const read = served.find((entry) => entry.slug === slug);
    if (read === undefined) {
      // A service new since the build, in a form it cannot read, is one it
      // never listed; one it already lists has to stay listed.
      if ([...builtIn].some((entry) => entry.slug === slug)) {
        failures.push(`${slug}: dropped (the build cannot read it)`);
      } else {
        notes.push(`${slug}: new since this build, which cannot read it`);
      }
    } else if (builtIn.has(read)) {
      failures.push(
        `${slug}: fell back to the build's own copy (the build cannot read it)`,
      );
    } else {
      for (const field of strippedFields(raw, read, slug)) {
        warnings.push(`${field}: not read by this build`);
      }
    }
  }

  const modules = new Map<string, Module>();
  const loaded: { call: (entry: Entry) => unknown; name: string }[] = [];
  for (const { file } of input.functions) {
    if (!modules.has(file)) {
      modules.set(file, (await import(file)) as Module);
    }
  }
  for (const { file, name } of input.functions) {
    const fn = callable(modules.get(file) ?? {}, name);
    if (fn === undefined) {
      notes.push(`${name} in ${file} is not a function; skipped`);
      continue;
    }
    const label = `${path.basename(file, ".ts")}.${name}`;
    if (name === "catalogSignInKind") {
      const wayIn = input.functions.find((f) => f.name === "catalogWayIn");
      const toWayIn =
        wayIn && callable(modules.get(wayIn.file) ?? {}, "catalogWayIn");
      if (toWayIn === undefined) {
        notes.push(`${label} skipped: needs catalogWayIn`);
        continue;
      }
      loaded.push({ call: (entry) => fn(toWayIn(entry)), name: label });
    } else {
      loaded.push({ call: (entry) => fn(entry), name: label });
    }
  }

  for (const entry of served) {
    for (const { call, name } of loaded) {
      try {
        call(entry);
      } catch (error) {
        failures.push(`${entry.slug}: ${name} threw: ${String(error)}`);
      }
    }
  }

  const out = String(process.env.DIRECTORY_PROBE_OUT);
  fs.writeFileSync(
    out,
    JSON.stringify({
      checked: loaded.map(({ name }) => name),
      entries: served.length,
      failures,
      notes,
      result,
      warnings,
    }),
  );
  expect(fs.existsSync(out)).toBe(true);
});
