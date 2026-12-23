import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { type AbsolutePath } from "../schemas/paths";

/**
 * What a skill published by someone else is looked at for before it is added
 * to the workspace: packages it carries, encoded data in its scripts, and a
 * GitHub repository made days ago. Each is rare in published skills and
 * common in malicious ones (JFrog's LeaderboardCoup report, December 2026),
 * so each is worth a question to the user and none is a refusal. Patterns
 * ordinary skills share with malicious ones, such as reading environment
 * variables, running commands or piping an installer to a shell, are left to
 * the agent reading the skill.
 */

/** A repository younger than this is worth telling the user about. */
const NEW_REPOSITORY_DAYS = 14;

/** An unbroken run of encoded text this long is no key, hash or name. */
const ENCODED_RUN = /[A-Za-z0-9+/=_-]{2000,}/;

/** The most of one script that is read, past any script a person wrote. */
const MAX_SCRIPT_BYTES = 8 * 1024 * 1024;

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
      // A link is neither, so nothing outside the skill's folder is read.
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") {
          packages.push(relative);
        } else if (entry.name !== ".git") {
          await walk(relative);
        }
      } else if (
        entry.isFile() &&
        SCRIPT_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) &&
        ENCODED_RUN.test(await readStart(path.join(skillDir, relative)))
      ) {
        encoded.push(relative);
      }
    }
  }
  await walk("");

  return [
    ...packages.map(
      (folder) =>
        `It carries installed packages in ${folder}, which published skills don't. Code there is easy to miss: a skill's file list leaves the folder out.`,
    ),
    ...(encoded.length === 0
      ? []
      : [
          `${named(encoded)} a long run of encoded text, which can be hidden code.`,
        ]),
  ];
}

function named(files: string[]): string {
  const [first = "", ...rest] = files;
  return rest.length === 0
    ? `${first} has`
    : `${first} and ${rest.length} more script(s) have`;
}

async function readStart(file: string): Promise<string> {
  const handle = await fs.open(file);
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, MAX_SCRIPT_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.toString("latin1", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** The `owner/repo` an address names: on GitHub, or a skills.sh page of one. */
function githubRepositoryOf(address: string): string | undefined {
  const url = URL.parse(
    /^https?:\/\//.test(address) ? address : `https://github.com/${address}`,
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
  const [owner = "", repo = ""] = url.pathname.split("/").filter(Boolean);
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
