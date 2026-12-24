// Which kit files the app may have moved past: a kit file's header names the Studio
// components it draws (chat-screen.tsx, ...), and each commit that touched one of them
// after the kit file last changed is a change the kit may not show. A piece whose own
// comment names its components is counted by itself, from when its lines last changed, so
// an edit elsewhere in the file leaves its count alone. Any failure (no git, a shallow
// clone) reports nothing, so a build never stops on it.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { KIT_FILES, here } from "./kit.mjs";

/** Commits to a kit file's components below this don't make it worth a warning. */
const AT_LEAST = 5;

/** Nor below this for one piece, whose comment names only what it draws. */
const PIECE_AT_LEAST = 2;

/** A top-level piece: the comment over it, its name, and its lines up to the next one. */
const PIECE =
  /^(\/\*\*(?:(?!\*\/)[^])*\*\/\n|(?:\/\/.*\n)+)?const (\w+) =[^]*?(?=^(?:const|\/\*\*|\/\/)|(?![^]))/gm;

const run = promisify(execFile);

/** @param {string[]} args @param {string} [cwd] */
const git = async (args, cwd = here) =>
  (await run("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 })).stdout.trim();

/** The commit each line of a kit file last changed in, all zeros where it is not committed. @param {string} file */
const blame = async (file) =>
  (await git(["blame", "-s", "-l", "--no-abbrev", "--root", "--", file]))
    .split("\n")
    .map((line) => line.slice(0, 40));

/** @returns {Promise<{ file: string, commits: number, pieces: string[], since: string }[]>} */
export async function filesBehindApp() {
  try {
    const root = await git(["rev-parse", "--show-toplevel"]);
    const kitFile = (/** @type {string} */ file) => path.join(here, "kit", file);
    const [log, ...blamed] = await Promise.all([
      git(
        ["log", "--format=%x00%H %cs", "--name-only", "--", "apps/studio/src/client", path.relative(root, here)],
        root,
      ),
      ...KIT_FILES.map((file) => blame(kitFile(file))),
    ]);
    // Newest first, each commit with the names of the files it touched.
    const history = log
      .split("\0")
      .slice(1)
      .map((entry) => {
        const [commit, ...touched] = entry.trim().split(/\n+/);
        const [sha, day] = commit.split(" ");
        return { day, names: new Set(touched.map((file) => path.basename(file))), sha };
      });
    /** @param {string} text @param {string[]} shas */
    const commitsBehind = (text, shas) => {
      const names = [...new Set(text.match(/[\w.-]+\.tsx?\b/g) ?? [])];
      const last = names.length > 0 ? history.findIndex(({ sha }) => shas.includes(sha)) : 0;
      return history
        .slice(0, Math.max(last, 0))
        .filter((commit) => names.some((name) => commit.names.has(name))).length;
    };
    return KIT_FILES.flatMap((file, i) => {
      const changed = history.find(({ names }) => names.has(file));
      if (!changed) return [];
      const lines = blamed[i];
      const text = fs.readFileSync(kitFile(file), "utf8");
      const commits = commitsBehind(/^(?:\/\/.*\n)*/.exec(text)?.[0] ?? "", [changed.sha]);
      const pieces = [...text.matchAll(PIECE)].flatMap(({ 0: piece, 1: comment = "", 2: name, index }) => {
        const from = text.slice(0, index).split("\n").length - 1;
        const own = lines.slice(from, from + piece.trimEnd().split("\n").length);
        const count = own.some((line) => /^0+$/.test(line)) ? 0 : commitsBehind(comment, own);
        return count >= PIECE_AT_LEAST ? [`${name} (${count})`] : [];
      });
      return commits >= AT_LEAST || pieces.length > 0 ? [{ commits, file, pieces, since: changed.day }] : [];
    });
  } catch {
    return [];
  }
}
