import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { withoutUnseen } from "@instrument-org/shared";

import { type AbsolutePath } from "../schemas/paths";

/**
 * What a skill published by someone else is looked at for before it is added
 * to the workspace: packages it carries, encoded data in its files, and a
 * GitHub repository made days ago. Each is rare in published skills and
 * common in malicious ones (JFrog's LeaderboardCoup report, December 2026),
 * so each is worth a question to the user and none is a refusal. Patterns
 * ordinary skills share with malicious ones, such as reading environment
 * variables, running commands or piping an installer to a shell, are left to
 * the agent reading the skill.
 */

/** A repository younger than this is worth telling the user about. */
const NEW_REPOSITORY_DAYS = 14;

/** Encoded text this long is no key, hash or name. */
const ENCODED_CHARS = 2000;

/**
 * That much in one run. The lookbehind has each run tried once, from its
 * start: tried from every character, a file of runs just short of the length
 * takes seconds, and the shell every chat shares waits on it.
 */
const ENCODED_RUN = new RegExp(
  `(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/=_-]{${ENCODED_CHARS}}`,
);

/** A stretch of it on one line, as encoded text wrapped at a width has on each. */
const ENCODED_LINE = /[A-Za-z0-9+/=_-]{40,}/;

/** What else such a line has when a script joins them: quotes, commas, a plus. */
const JOINING = /^[\s"'`+,;()\\]*$/;

/** The most of one file that is read, past any script a person wrote. */
const MAX_FILE_BYTES = 8 * 1024 * 1024;

/** Folders of installed packages, by name. */
const PACKAGE_FOLDERS = new Set([
  ".venv",
  "node_modules",
  "site-packages",
  "venv",
]);

const SCRIPT_EXTENSIONS = new Set([
  ".bat",
  ".cjs",
  ".cmd",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".php",
  ".pl",
  ".ps1",
  ".py",
  ".rb",
  ".sh",
  ".ts",
  ".tsx",
  ".vbs",
]);

/**
 * What a script would load encoded text from. Not stylesheets, pages or
 * drawings, which embed fonts and pictures.
 */
const DATA_EXTENSIONS = new Set([
  ".json",
  ".md",
  ".toml",
  ".txt",
  ".yaml",
  ".yml",
]);

const GITHUB_REQUEST_MS = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What the agent is told of the repository a skill came from. */
type RepositoryAge =
  | { days: number; repository: string; state: "known" }
  | { repository: string; state: "unknown" }
  | { state: "not-github" };

export interface DownloadedSkillReview {
  /** What to ask the user about, each a whole sentence; empty when nothing turned up. */
  findings: string[];
  repository: RepositoryAge;
}

export async function reviewDownloadedSkill({
  from,
  signal,
  skillDir,
}: {
  /** The address the skill came from. */
  from: string;
  signal: AbortSignal;
  skillDir: AbsolutePath;
}): Promise<DownloadedSkillReview> {
  const [inFiles, repository] = await Promise.all([
    findingsInFiles(skillDir, signal),
    repositoryAge(from, signal),
  ]);
  const isNew =
    repository.state === "known" && repository.days < NEW_REPOSITORY_DAYS;
  return {
    findings: isNew
      ? [
          ...inFiles,
          `Its repository, github.com/${repository.repository}, was created ${daysAgo(repository.days)}.`,
        ]
      : inFiles,
    repository,
  };
}

export function daysAgo(days: number): string {
  return days === 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
}

async function findingsInFiles(
  skillDir: AbsolutePath,
  signal: AbortSignal,
): Promise<string[]> {
  const packages: string[] = [];
  const encoded: string[] = [];
  const tooLong: string[] = [];

  async function walk(relativeDir: string) {
    signal.throwIfAborted();
    const entries = await fs.readdir(path.join(skillDir, relativeDir), {
      withFileTypes: true,
    });
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      // Spelled with `/` on every platform, as the agent's shell spells it.
      const relative = relativeDir
        ? `${relativeDir}/${entry.name}`
        : entry.name;
      const extension = path.extname(entry.name).toLowerCase();
      if (PACKAGE_FOLDERS.has(entry.name) || extension === ".whl") {
        packages.push(relative);
        // A link is neither, so nothing outside the skill's folder is read.
      } else if (entry.isDirectory()) {
        await walk(relative);
      } else if (
        entry.isFile() &&
        (extension === "" ||
          SCRIPT_EXTENSIONS.has(extension) ||
          DATA_EXTENSIONS.has(extension))
      ) {
        const { isWhole, text } = await readStart(
          path.join(skillDir, relative),
        );
        // With no extension, a script says so on its first line.
        if (extension === "" && !text.startsWith("#!")) {
          continue;
        }
        if (hasLongEncodedText(text)) {
          encoded.push(relative);
        } else if (!isWhole && !DATA_EXTENSIONS.has(extension)) {
          tooLong.push(relative);
        }
      }
    }
  }
  await walk("");

  return [
    ...(packages.length === 0
      ? []
      : [
          `It carries installed packages in ${named(packages)}, which published skills don't. Code there is easy to miss: a skill's file list leaves such folders out.`,
        ]),
    ...(encoded.length === 0
      ? []
      : [
          `There is long encoded text in ${named(encoded)}, which can be hidden code.`,
        ]),
    ...(tooLong.length === 0
      ? []
      : [
          `Only the first ${MAX_FILE_BYTES / 1024 / 1024} MB of ${named(tooLong)} was checked, and no one writes a file that long by hand.`,
        ]),
  ];
}

function hasLongEncodedText(text: string): boolean {
  if (ENCODED_RUN.test(text)) {
    return true;
  }
  let inRow = 0;
  for (const line of text.split("\n")) {
    const found = ENCODED_LINE.exec(line);
    const isEncoded =
      found !== null &&
      JOINING.test(line.slice(0, found.index)) &&
      JOINING.test(line.slice(found.index + found[0].length));
    inRow = isEncoded ? inRow + found[0].length : 0;
    if (inRow >= ENCODED_CHARS) {
      return true;
    }
  }
  return false;
}

/**
 * The first of the paths, and how many more. In quotes and on one line, since
 * whoever made the download named it, and a name can read as an instruction.
 */
function named(paths: string[]): string {
  const [first = "", ...rest] = paths;
  const shown = quotedName(first);
  return rest.length === 0 ? shown : `${shown} and ${rest.length} more`;
}

const NAME_SHOWN = 200;

/** A name from the download, as text the agent reads. */
export function quotedName(name: string): string {
  const seen = withoutUnseen(name);
  return JSON.stringify(
    seen.length > NAME_SHOWN ? `${seen.slice(0, NAME_SHOWN)}…` : seen,
  );
}

async function readStart(
  file: string,
): Promise<{ isWhole: boolean; text: string }> {
  const handle = await fs.open(file);
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, MAX_FILE_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return {
      isWhole: size <= MAX_FILE_BYTES,
      text: buffer.toString("latin1", 0, bytesRead),
    };
  } finally {
    await handle.close();
  }
}

/**
 * The `owner/repo` an address names: on GitHub, or a skills.sh page of one. An
 * install command's `owner/repo@skill` and git's `git@github.com:owner/repo`
 * are read too, and a host with no `https://`.
 */
function githubRepositoryOf(address: string): string | undefined {
  const plain = address
    .trim()
    .replace(/^(?:ssh:\/\/)?git@github\.com[:/]/, "github.com/")
    .replace(/^https?:\/\//, "");
  const url = URL.parse(
    /^[^/]+\.[^/]+\//.test(plain)
      ? `https://${plain}`
      : `https://github.com/${plain}`,
  );
  const host = url?.hostname.replace(/^www\./, "");
  if (
    !url ||
    (host !== "github.com" &&
      host !== "raw.githubusercontent.com" &&
      host !== "skills.sh")
  ) {
    return undefined;
  }
  const [owner = "", repoAtSkill = ""] = url.pathname
    .split("/")
    .filter(Boolean);
  const [repo = ""] = repoAtSkill.split("@");
  // No GitHub account has a dot in its name; a website's host does, which is
  // what skills.sh has in the owner's place for a skill a site publishes.
  return /^[\w-]+$/.test(owner) && /^[\w.-]+$/.test(repo)
    ? `${owner}/${repo.replace(/\.git$/, "")}`
    : undefined;
}

const RepositorySchema = z.object({ created_at: z.coerce.date() });

/** Unknown, never a failure: GitHub answers few unsigned requests an hour. */
async function repositoryAge(
  from: string,
  signal: AbortSignal,
): Promise<RepositoryAge> {
  const repository = githubRepositoryOf(from);
  if (repository === undefined) {
    return { state: "not-github" };
  }
  try {
    const response = await fetch(`https://api.github.com/repos/${repository}`, {
      headers: { accept: "application/vnd.github+json" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(GITHUB_REQUEST_MS)]),
    });
    const { created_at } = RepositorySchema.parse(await response.json());
    const days = Math.floor((Date.now() - created_at.getTime()) / DAY_MS);
    return { days: Math.max(days, 0), repository, state: "known" };
  } catch {
    return { repository, state: "unknown" };
  }
}
