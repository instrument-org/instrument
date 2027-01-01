/**
 * Moves the in-app browser's ad-blocking scripts to the newest file that has
 * been on Ghostery's main branch for a week, and says what changed:
 *
 *   pnpm --filter @instrument-org/studio content-blocking-scripts:update [--dry-run]
 *
 * It writes the commit and SHA-256 the app checks the file against
 * (`content-blocking-scripts.json`) and the license and source notice that go
 * beside our copy of it. The "Sync download mirror" workflow uploads all three.
 *
 * The scripts run in the pages a person is signed in to, so a file is written
 * only when every word in its code is also in uBlock Origin's source, which
 * Ghostery builds it from. The week is counted from when GitHub received the
 * push, since whoever makes a commit chooses the date on it.
 */
import { parseFilters, Resources } from "@ghostery/adblocker";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import pin from "../src/electron-main/browser-view/content-blocking-scripts.json" with { type: "json" };
import {
  fetchLists,
  FILTER_LISTS,
  GHOSTERY_SCRIPTS_PATH,
  ghosteryScriptsUrl,
  SCRIPTS_FOLDER,
  UBLOCK_LISTS,
} from "../src/electron-main/browser-view/content-blocking-sources.ts";

const MIN_AGE_DAYS = 7;

const PIN_FILE = path.resolve(
  import.meta.dirname,
  "../src/electron-main/browser-view/content-blocking-scripts.json",
);
const LICENSE_DIR = path.resolve(
  import.meta.dirname,
  "../licenses",
  SCRIPTS_FOLDER,
);
export const SOURCE_FILE = path.join(LICENSE_DIR, "SOURCE.txt");

/** Ghostery's own, in the address inside its stand-in for an SVG picture. */
const KNOWN_WORDS = new Set(["githubusercontent", "mathiasbynens"]);

type Commit = {
  commit: { committer: { date: string }; message: string };
  sha: string;
};

/** The commit a branch was at, at `time`, from its pushes, newest first. */
export function tipAt(
  pushes: { after: string; timestamp: string }[],
  time: Date,
): string {
  const push = pushes.find((each) => new Date(each.timestamp) <= time);
  if (!push) {
    throw new Error(`GitHub lists no push before ${time.toISOString()}`);
  }
  return push.after;
}

/** The scripts and stand-ins `after` adds, removes and alters, by name. */
export function changedScripts(before: Resources, after: Resources) {
  const byName = ({ resources, scriptlets }: Resources) =>
    new Map(
      [...scriptlets, ...resources].map((each) => [
        each.name,
        JSON.stringify(each),
      ]),
    );
  const [was, is] = [byName(before), byName(after)];
  return {
    added: [...is.keys()].filter((name) => !was.has(name)),
    altered: [...is.keys()].filter(
      (name) => was.has(name) && was.get(name) !== is.get(name),
    ),
    removed: [...was.keys()].filter((name) => !is.has(name)),
  };
}

/** How many of `lists`' rules run a script, and the scripts `resources` lacks, one for each rule. */
export function rulesWithoutScript(lists: string, resources: Resources) {
  const names = parseFilters(lists, {
    loadNetworkFilters: false,
  }).cosmeticFilters.flatMap((rule) =>
    rule.isScriptInject() && !rule.isUnhide()
      ? (rule.parseScript()?.name ?? [])
      : [],
  );
  return {
    rules: names.length,
    without: names.filter((name) => resources.getScriptlet(name) === undefined),
  };
}

function words(code: string) {
  return new Set(
    code
      .replaceAll(/\\x[\da-f]{2}|\\u[\da-f]{4}/gi, " ")
      .match(/\b[a-z_$][\w$]{2,}/gi),
  );
}

/**
 * The words in the scripts' code that `source` does not have, each after the
 * script it is in. Minifying shortens names to one or two letters and leaves
 * every other word as it was written, so most code from anywhere else shows.
 */
export function wordsNotIn(source: string, resources: Resources): string[] {
  const known = words(source);
  return [
    ...resources.scriptlets,
    ...resources.resources.filter(
      (each) => !each.contentType.includes("base64"),
    ),
  ].flatMap(({ body, name }) =>
    [...words(body)]
      .filter((word) => !known.has(word) && !KNOWN_WORDS.has(word))
      .map((word) => `${name}: ${word}`),
  );
}

function gh<T>(address: string) {
  // GitHub's answer, in the shape its API documents.
  return JSON.parse(
    execFileSync("gh", ["api", address], { encoding: "utf8" }),
  ) as T;
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} fetching ${url}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/** The text of `files` in uBlock Origin's repository at `commit`, joined. */
function uBlockText(archive: Buffer, commit: string, files: string[]) {
  return execFileSync(
    "tar",
    ["-xzOf", "-", ...files.map((file) => `uBlock-${commit}/${file}`)],
    { encoding: "utf8", input: archive, maxBuffer: 64 * 1024 * 1024 },
  );
}

const dayOf = ({ commit }: Commit) => commit.committer.date.slice(0, 10);

function lineOf(each: Commit) {
  return `${each.sha.slice(0, 10)} ${dayOf(each)} ${each.commit.message.split("\n")[0] ?? ""}`;
}

async function main() {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" } } });

  const history = `repos/ghostery/adblocker/commits?path=${GHOSTERY_SCRIPTS_PATH}`;
  const cutoff = new Date(Date.now() - MIN_AGE_DAYS * 24 * 60 * 60 * 1000);
  const tip = tipAt(
    gh("repos/ghostery/adblocker/activity?ref=refs/heads/master&per_page=100"),
    cutoff,
  );
  const [chosen] = gh<Commit[]>(`${history}&sha=${tip}&per_page=1`);
  const commits = gh<Commit[]>(`${history}&per_page=100`);
  const at = commits.findIndex(({ sha }) => sha === chosen?.sha);
  if (!chosen || at === -1) {
    throw new Error(
      `Ghostery's main branch no longer has the commit it had on ${cutoff.toISOString()}`,
    );
  }
  const pinnedAt = commits.findIndex(({ sha }) => sha === pin.commit);
  const isNewer = pinnedAt === -1 || pinnedAt > at;

  const [pinned, bytes, lists] = await Promise.all([
    download(ghosteryScriptsUrl(pin.commit)),
    download(ghosteryScriptsUrl(chosen.sha)),
    fetchLists([...FILTER_LISTS, ...UBLOCK_LISTS], (url) => fetch(url)),
  ]);
  const read = (from: Buffer) =>
    Resources.parse(from.toString(), { checksum: "" });
  const [before, after] = [read(pinned), read(bytes)];

  console.log(`Pinned: ${pin.commit.slice(0, 10)} ${pin.date}`);
  if (isNewer) {
    console.log(`Newer:  ${lineOf(chosen)}`);
  } else {
    console.log(
      `Nothing newer has been on Ghostery's main branch for ${MIN_AGE_DAYS} days.`,
    );
  }
  if (at > 0) {
    console.log("Too new to take:");
    for (const each of commits.slice(0, at)) {
      console.log(`  ${lineOf(each)}`);
    }
  }
  const missing = (resources: Resources) => {
    const { rules, without } = rulesWithoutScript(lists, resources);
    const names = [...new Set(without)].join(", ");
    return `${without.length} of ${rules} rules in today's lists need a script it lacks${names && ` (${names})`}`;
  };
  console.log(`The pinned file: ${missing(before)}.`);
  if (!isNewer) {
    return;
  }
  console.log(`The newer file: ${missing(after)}.`);

  for (const [what, names] of Object.entries(changedScripts(before, after))) {
    console.log(`${names.length} ${what}${names.length ? ":" : ""}`);
    for (const name of names) {
      console.log(`  ${name}`);
    }
  }

  const [source] = gh<Commit[]>(
    `repos/gorhill/uBlock/commits?until=${chosen.commit.committer.date}&per_page=1`,
  );
  if (!source) {
    throw new Error("uBlock Origin has no commit from before the file's");
  }
  const archive = await download(
    `https://codeload.github.com/gorhill/uBlock/tar.gz/${source.sha}`,
  );
  const unknown = wordsNotIn(
    uBlockText(archive, source.sha, ["src/js", "src/web_accessible_resources"]),
    after,
  );
  if (unknown.length > 0) {
    console.error(
      `Not written. uBlock Origin's source at ${lineOf(source)} has none of these words, so read the scripts they are in. When they are harmless, add them to KNOWN_WORDS:`,
    );
    for (const each of unknown) {
      console.error(`  ${each}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(
    `Every word in its code is in uBlock Origin's source at ${lineOf(source)}`,
  );

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  console.log(`${bytes.length} bytes, SHA-256 ${sha256}`);
  if (values["dry-run"]) {
    console.log("Dry run: nothing written.");
    return;
  }
  writeFileSync(
    PIN_FILE,
    `${JSON.stringify({ commit: chosen.sha, date: dayOf(chosen), sha256 }, null, 2)}\n`,
  );
  writeFileSync(
    path.join(LICENSE_DIR, "LICENSE.txt"),
    uBlockText(archive, source.sha, ["LICENSE.txt"]),
  );
  writeFileSync(
    SOURCE_FILE,
    `resources.json is uBlock Origin's scripts and its stand-ins for blocked files, licensed under GPL-3.0-or-later (LICENSE.txt).
Ghostery builds them into one file, and this is an unmodified copy: https://github.com/ghostery/adblocker/blob/${chosen.sha}/${GHOSTERY_SCRIPTS_PATH}
Source: uBlock Origin on ${dayOf(chosen)}, in src/js and src/web_accessible_resources: https://github.com/gorhill/uBlock/tree/${source.sha}
`,
  );
  console.log(
    `Wrote content-blocking-scripts.json and licenses/${SCRIPTS_FOLDER}/. Commit them, and once they are on main run the "Sync download mirror" workflow.`,
  );
}

if (import.meta.main) {
  await main();
}
