/**
 * Stops a release whose downloads grew far more than one release's work
 * explains, which is how files packed by mistake show up.
 *
 *   node check-download-sizes.ts <dir> --tag <v1.2.3> [--allow <v1.2.3>]
 *
 * Compares each installer in `<dir>` with the same one on the last published
 * GitHub release and exits 1 when any is missing or grew by more than
 * MAX_GROWTH. `--allow`
 * names the one tag whose change is meant. Dependency-free so the publish job
 * runs it with Node alone.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

// Before this check existed, 8.3% was the most one release grew a download by
// on purpose, and 13.8% the least that files packed by mistake did.
const MAX_GROWTH = 0.1;

type Sizes = { files: { name: string; size: number }[]; tag: string };

/**
 * Each installer on the previous release beside this release's own, paired by
 * name without the version. `artifacts` are the files as the build legs left
 * them, where Windows' installer still has its channel's name.
 */
export function compareDownloads(previous: Sizes, artifacts: Sizes) {
  const version = artifacts.tag.slice(1);
  const now = new Map(
    artifacts.files.map((file) => [
      file.name.replace(
        /^Instrument-(alpha|beta|latest)-Setup\.exe$/,
        `Instrument-win-${version}-x64-Setup.exe`,
      ),
      file.size,
    ]),
  );
  return previous.files
    .filter((file) => file.name.startsWith("Instrument-"))
    .map((file) => {
      const name = file.name.replace(previous.tag.slice(1), version);
      const size = now.get(name);
      const growth = size === undefined ? undefined : size / file.size - 1;
      return { growth, name, now: size, was: file.size };
    });
}

function gh<T>(...args: string[]) {
  // The caller names the fields it asked gh for.
  return JSON.parse(execFileSync("gh", args, { encoding: "utf8" })) as T;
}

function lastPublished(tag: string): Sizes {
  const releases = gh<{ tagName: string }[]>(
    "release",
    "list",
    "--exclude-drafts",
    "--limit=2",
    "--json=tagName",
  );
  const release = releases.find((candidate) => candidate.tagName !== tag);
  if (!release) {
    throw new Error("No published release to compare sizes with.");
  }
  const { assets } = gh<{ assets: Sizes["files"] }>(
    "release",
    "view",
    release.tagName,
    "--json=assets",
  );
  return { files: assets, tag: release.tagName };
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { allow: { type: "string" }, tag: { type: "string" } },
  });
  const [dir] = positionals;
  const { allow, tag } = values;
  if (!dir || !tag) {
    throw new Error("Usage: check-download-sizes.ts <dir> --tag <tag>");
  }

  const previous = lastPublished(tag);
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => ({
      name: entry.name,
      size: statSync(path.join(entry.parentPath, entry.name)).size,
    }));
  const rows = compareDownloads(previous, { files, tag });

  const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;
  const table = [
    `| Download | ${previous.tag} | ${tag} | Change |`,
    "| --- | --- | --- | --- |",
    ...rows.map(
      (row) =>
        `| ${row.name} | ${mb(row.was)} | ${row.now === undefined ? "missing" : mb(row.now)} | ${row.growth === undefined ? "" : `${(row.growth * 100).toFixed(1)}%`} |`,
    ),
  ].join("\n");
  console.log(table);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
  }

  // A download that can't be found counts too: one renamed would otherwise
  // go unchecked from then on.
  const refused = rows.filter(
    (row) => row.growth === undefined || row.growth > MAX_GROWTH,
  );
  if (rows.length > 0 && refused.length === 0) return;
  const message = `${refused.map((row) => row.name).join(", ") || "Every download"} is missing or grew more than ${MAX_GROWTH * 100}% since ${previous.tag}.`;
  if (allow === tag) {
    console.log(`::warning::${message} Allowed for ${tag}.`);
    return;
  }
  console.log(
    `::error::${message} Nothing was published. Look for files packed by mistake; if the change is meant, run \`gh variable set ALLOW_LARGER_DOWNLOADS --body ${tag}\` and re-run the failed job.`,
  );
  process.exitCode = 1;
}

if (import.meta.main) {
  main();
}
