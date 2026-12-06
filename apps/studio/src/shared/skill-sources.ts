/**
 * Where a skill could be, read from an address or from the words on a page,
 * before anything is fetched: the main process confirms each place by
 * reading a real SKILL.md there (`skill-offers.ts`), so a guess here costs a
 * request and never shows an offer on its own.
 */

/** A folder in a GitHub repository, at a branch, tag or commit; `HEAD` for the default branch. */
export type GithubPlace = {
  kind: "github";
  owner: string;
  /** The folder inside the repository, `""` for its top. */
  path: string;
  ref: string;
  repo: string;
  /** Only this skill, by its folder's name, when the page names one. */
  skill?: string;
};

/** A SKILL.md anywhere on the web, by its address. */
type FilePlace = { kind: "file"; url: string };

export type SkillPlace = FilePlace | GithubPlace;

const SKILL_FILE = /(^|\/)skill\.md$/i;

const GITHUB_NAME = /^[\w.-]+$/;

/** The folder a path names, `""` for the top. */
function folderOf(path: string): string {
  const at = path.lastIndexOf("/");
  return at === -1 ? "" : path.slice(0, at);
}

function githubPlace(
  owner: string | undefined,
  repo: string | undefined,
  ref = "HEAD",
  path = "",
): GithubPlace | undefined {
  if (
    owner === undefined ||
    repo === undefined ||
    !GITHUB_NAME.test(owner) ||
    !GITHUB_NAME.test(repo)
  ) {
    return undefined;
  }
  return {
    kind: "github",
    owner,
    path: path.replace(/\/+$/, ""),
    ref,
    repo: repo.replace(/\.git$/, ""),
  };
}

/**
 * GitHub's own pages that are not a repository, which the first segment of
 * an address names.
 */
const GITHUB_PAGES = new Set([
  "about",
  "apps",
  "collections",
  "explore",
  "features",
  "issues",
  "login",
  "marketplace",
  "new",
  "notifications",
  "orgs",
  "pricing",
  "pulls",
  "search",
  "settings",
  "sponsors",
  "topics",
  "trending",
]);

/**
 * The place an address itself names as a skill or a folder of skills: a
 * repository on GitHub (its top, a folder or a SKILL.md in it), a file on
 * `raw.githubusercontent.com`, a skill's page on skills.sh, or any address
 * ending in SKILL.md.
 */
export function skillPlaceOfAddress(address: string): SkillPlace | undefined {
  const url = URL.parse(address);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return undefined;
  }
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => decodeURIComponent(segment));
  const host = url.hostname.replace(/^www\./, "");
  if (host === "github.com") {
    const [owner, repo, view, ref, ...rest] = segments;
    if (owner === undefined || GITHUB_PAGES.has(owner)) {
      return undefined;
    }
    if (view === undefined) {
      return githubPlace(owner, repo);
    }
    if ((view !== "tree" && view !== "blob") || ref === undefined) {
      return undefined;
    }
    const path = rest.join("/");
    if (view === "blob") {
      return SKILL_FILE.test(path)
        ? githubPlace(owner, repo, ref, folderOf(path))
        : undefined;
    }
    return githubPlace(owner, repo, ref, path);
  }
  if (host === "raw.githubusercontent.com") {
    const [owner, repo, ref, ...rest] = segments;
    const path = rest.join("/");
    return SKILL_FILE.test(path)
      ? githubPlace(owner, repo, ref, folderOf(path))
      : undefined;
  }
  if (host === "skills.sh") {
    // skills.sh/<owner>/<repo>, or /<skill> after it for one of its skills.
    const [owner, repo, skill] = segments;
    const place = githubPlace(owner, repo);
    return place === undefined || skill === undefined
      ? place
      : { ...place, skill };
  }
  return SKILL_FILE.test(url.pathname)
    ? { kind: "file", url: url.href }
    : undefined;
}

/**
 * Whether an address alone names a place a skill could be, so the strip over
 * the page holds the app offer back until the main process has looked.
 */
export function mayOfferSkill(address: string): boolean {
  return skillPlaceOfAddress(address) !== undefined;
}

/** A repository as an install command names it: `owner/repo`, or its GitHub address. */
function repositoryNamed(target: string): GithubPlace | undefined {
  const bare = target.replace(/^["']|["']$/g, "");
  if (/^https?:\/\//.test(bare)) {
    const place = skillPlaceOfAddress(bare);
    return place?.kind === "github" ? place : undefined;
  }
  const [owner, repo, ...rest] = bare.split("/");
  return githubPlace(owner, repo, "HEAD", rest.join("/"));
}

/**
 * The commands people paste to install skills, each with the repository
 * it names: `npx skills add owner/repo` (and its `--skill name`, or the
 * `bunx`, `pnpm dlx` and `yarn dlx` forms), and a plugin marketplace added
 * by `/plugin marketplace add owner/repo`.
 */
const INSTALL_COMMANDS: readonly RegExp[] = [
  /(?:npx|bunx|pnpm\s+dlx|yarn\s+dlx)\s+(?:-y\s+)?skills(?:@[\w.-]+)?\s+add\s+(\S+)([^\n]*)/g,
  /(?:^|\s)\/?(?:claude\s+)?plugin\s+marketplace\s+add\s+(\S+)()/g,
];

/**
 * The repositories install commands in a page's code name, in the order
 * they appear, each once.
 */
export function placesInInstallCommands(
  texts: readonly string[],
): GithubPlace[] {
  const found = new Map<string, GithubPlace>();
  for (const text of texts) {
    for (const pattern of INSTALL_COMMANDS) {
      for (const match of text.matchAll(pattern)) {
        const place = repositoryNamed(match[1] ?? "");
        if (place === undefined) {
          continue;
        }
        const skill = /(?:--skill|-s)\s+([\w.-]+)/.exec(match[2] ?? "")?.[1];
        const named = skill === undefined ? place : { ...place, skill };
        const key = `${named.owner}/${named.repo}/${named.path}#${skill ?? ""}`;
        if (!found.has(key)) {
          found.set(key, named);
        }
      }
    }
  }
  return [...found.values()];
}

/** One skill an offer puts forward. */
export type OfferedSkill = {
  description: string;
  /** Its SKILL.md's sha256, where the place publishing it gives one. */
  digest?: string;
  name: string;
  /** The address a chat adds it from: its folder, or its file. */
  source: string;
};

/**
 * The words a new chat starts with to add skills: the address of each, so
 * the chat reads the skill where it is published.
 */
export function addSkillsAsk(skills: readonly OfferedSkill[]): string {
  const line = (skill: OfferedSkill) =>
    `${skill.source}${skill.digest === undefined ? "" : ` (sha256 ${skill.digest})`}`;
  const [only] = skills;
  if (only !== undefined && skills.length === 1) {
    return `Add the skill at ${line(only)} to my skills.`;
  }
  return `Add these skills to my skills:\n${skills.map((skill) => `- ${skill.name}: ${line(skill)}`).join("\n")}`;
}
