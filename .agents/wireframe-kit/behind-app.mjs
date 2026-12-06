// Which kit files the app may have moved past: a kit file's header names the Studio
// components it draws (chat-screen.tsx, ...), and each commit that touched one of them
// after the kit file last changed is a change the kit may not show. Any failure (no git,
// a shallow clone) reports nothing, so a build never stops on it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { KIT_FILES, here } from "./kit.mjs";

/** Commits to a kit file's components below this don't make it worth a warning. */
const AT_LEAST = 5;

/** @param {string[]} args @param {string} [cwd] */
const git = (args, cwd = here) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** @returns {{ file: string, commits: number, since: string }[]} */
export function filesBehindApp() {
  try {
    const root = git(["rev-parse", "--show-toplevel"]);
    /** @type {Map<string, string[]>} */
    const byName = new Map();
    for (const source of git(["ls-files", "apps/studio/src/client"], root).split("\n")) {
      const name = path.basename(source);
      byName.set(name, [...(byName.get(name) ?? []), source]);
    }
    const behind = [];
    for (const file of KIT_FILES) {
      const kitPath = path.join(here, "kit", file);
      const header = fs
        .readFileSync(kitPath, "utf8")
        .split("\n")
        .filter((line, i, lines) => lines.slice(0, i + 1).every((l) => l.startsWith("//")))
        .join("\n");
      const sources = [...new Set(header.match(/[\w.-]+\.tsx?\b/g) ?? [])].flatMap(
        (name) => byName.get(name) ?? [],
      );
      if (sources.length === 0) continue;
      const [sha, since] = git(["log", "-1", "--format=%H %cs", "--", kitPath]).split(" ");
      if (!sha) continue;
      const commits = Number(git(["rev-list", "--count", `${sha}..HEAD`, "--", ...sources], root));
      if (commits >= AT_LEAST) behind.push({ commits, file, since });
    }
    return behind;
  } catch {
    return [];
  }
}
