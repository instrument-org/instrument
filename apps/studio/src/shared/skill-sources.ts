/**
 * Skill offers read from an address or from what a page shows, with nothing
 * fetched: a SKILL.md's own address, a skill directory's page, an install
 * command, or a link to a SKILL.md or a skills folder. Only a GitHub folder
 * whose file list shows skills is listed over the network
 * (`skill-offers.ts`).
 */

/** One skill an offer names. */
type OfferedSkill = {
  /** What it is for, where the place it is offered from says. */
  description?: string;
  name: string;
  /** The address a chat adds it from: its folder, its file, or the repository holding it. */
  source: string;
};

/** What a page offers to add. */
export type SkillOffer = {
  /** Where the skills are from, as the strip names it: `owner/repo` or a site's host. */
  from: string;
  /** The address a chat adds several from: a folder, a repository or a skills index. */
  source: string;
  /** The skills, by name, where they are known; left out when only the place is. */
  skills?: OfferedSkill[];
};

/** A folder in a GitHub repository, at a branch, tag or commit; `HEAD` for the default branch. */
export type GithubFolder = {
  owner: string;
  /** The folder inside the repository, `""` for its top. */
  path: string;
  ref: string;
  repo: string;
};

/** What a page shows that could name a skill: its code blocks' text and the links in it. */
export type PageSkillHints = { code: string[]; links: string[] };

const SKILL_FILE = /(^|\/)skill\.md$/i;

const GITHUB_NAME = /^[\w.-]+$/;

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

/** The first segments of skills.sh's own pages, which name no repository. */
const SKILLS_SH_PAGES = new Set([
  "agent",
  "docs",
  "p",
  "package",
  "site",
  "topic",
]);

/** The folder a path names, `""` for the top. */
function folderOf(path: string): string {
  const at = path.lastIndexOf("/");
  return at === -1 ? "" : path.slice(0, at);
}

function lastSegment(path: string): string | undefined {
  return path.split("/").filter(Boolean).at(-1);
}

function githubFolder(
  owner: string | undefined,
  repo: string | undefined,
  ref = "HEAD",
  path = "",
): GithubFolder | undefined {
  if (
    owner === undefined ||
    repo === undefined ||
    !GITHUB_NAME.test(owner) ||
    !GITHUB_NAME.test(repo)
  ) {
    return undefined;
  }
  return {
    owner,
    path: path.replace(/\/+$/, ""),
    ref,
    repo: repo.replace(/\.git$/, ""),
  };
}

/** A GitHub address: a repository's top, a folder in it, or a file in it. */
type GithubAddress = GithubFolder & { file?: string };

/** A part of an address decoded, or as it is written where its percent signs decode to nothing. */
function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function githubAddressOf(url: URL): GithubAddress | undefined {
  const host = url.hostname.replace(/^www\./, "");
  if (host !== "github.com" && host !== "raw.githubusercontent.com") {
    return undefined;
  }
  const segments = url.pathname.split("/").filter(Boolean).map(decoded);
  if (host === "raw.githubusercontent.com") {
    const [owner, repo, ref, ...rest] = segments;
    const path = rest.join("/");
    const folder = githubFolder(owner, repo, ref, folderOf(path));
    return folder && { ...folder, file: path };
  }
  const [owner, repo, view, ref, ...rest] = segments;
  if (owner === undefined || GITHUB_PAGES.has(owner)) {
    return undefined;
  }
  if (view === undefined) {
    return githubFolder(owner, repo);
  }
  if ((view !== "tree" && view !== "blob") || ref === undefined) {
    return undefined;
  }
  const path = rest.join("/");
  if (view === "tree") {
    return githubFolder(owner, repo, ref, path);
  }
  const folder = githubFolder(owner, repo, ref, folderOf(path));
  return folder && { ...folder, file: path };
}

export function githubFolderAddress(folder: GithubFolder): string {
  const top = `https://github.com/${folder.owner}/${folder.repo}`;
  return folder.path === "" && folder.ref === "HEAD"
    ? top
    : `${top}/tree/${folder.ref}/${folder.path}`.replace(/\/$/, "");
}

/**
 * The GitHub folder an address shows, a repository's top or a folder in
 * it, whose file list may show skills.
 */
export function githubFolderOf(address: string): GithubFolder | undefined {
  const url = URL.parse(address);
  if (url === null) {
    return undefined;
  }
  const place = githubAddressOf(url);
  return place === undefined || place.file !== undefined
    ? undefined
    : {
        owner: place.owner,
        path: place.path,
        ref: place.ref,
        repo: place.repo,
      };
}

/** The offer of the one skill a folder holds, named for the folder. */
export function folderSkillOffer(folder: GithubFolder): SkillOffer {
  const source = githubFolderAddress(folder);
  return {
    from: `${folder.owner}/${folder.repo}`,
    skills: [{ name: lastSegment(folder.path) ?? folder.repo, source }],
    source,
  };
}

/**
 * The offer an address makes on its own: a SKILL.md (on GitHub, on
 * `raw.githubusercontent.com` or anywhere), or a page of skills.sh, which
 * names a repository and maybe one skill in it.
 */
export function offerOfAddress(address: string): SkillOffer | undefined {
  const url = URL.parse(address);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return undefined;
  }
  const github = githubAddressOf(url);
  if (github !== undefined) {
    return github.file !== undefined && SKILL_FILE.test(github.file)
      ? folderSkillOffer(github)
      : undefined;
  }
  const host = url.hostname.replace(/^www\./, "");
  if (host === "skills.sh") {
    // skills.sh/<owner>/<repo>, or /<skill> after it for one of its skills. A
    // skill published by a website has the site's host in the owner's place
    // or after `site/`; no GitHub owner has a dot in its name.
    const [owner, repo, skill] = url.pathname.split("/").filter(Boolean);
    if (
      owner === undefined ||
      owner.includes(".") ||
      SKILLS_SH_PAGES.has(owner)
    ) {
      return undefined;
    }
    const folder = githubFolder(owner, repo);
    return folder && repositoryOffer(folder, skill);
  }
  if (!SKILL_FILE.test(url.pathname)) {
    return undefined;
  }
  return {
    from: host,
    skills: [
      { name: lastSegment(folderOf(url.pathname)) ?? host, source: url.href },
    ],
    source: url.href,
  };
}

/**
 * Whether an address alone names a place a skill could be, so the strip over
 * the page holds the app offer back until the main process has looked.
 */
export function mayOfferSkill(address: string): boolean {
  return (
    offerOfAddress(address) !== undefined ||
    githubFolderOf(address) !== undefined
  );
}

/** The skills a repository folder offers: one by name, or the folder's skills unnamed. */
function repositoryOffer(folder: GithubFolder, skill?: string): SkillOffer {
  const source = githubFolderAddress(folder);
  return {
    from: `${folder.owner}/${folder.repo}`,
    ...(skill === undefined ? {} : { skills: [{ name: skill, source }] }),
    source,
  };
}

/** A repository as an install command names it: `owner/repo`, or its GitHub address. */
function repositoryNamed(target: string): GithubFolder | undefined {
  const bare = target.replace(/^["']|["']$/g, "");
  if (/^https?:\/\//.test(bare)) {
    return githubFolderOf(bare);
  }
  const [owner, repo, ...rest] = bare.split("/");
  return githubFolder(owner, repo, "HEAD", rest.join("/"));
}

/**
 * The command people paste to install skills, with the repository it names:
 * `npx skills add owner/repo` (and its `--skill name`, or the `bunx`,
 * `pnpm dlx` and `yarn dlx` forms).
 */
const INSTALL_COMMAND =
  /(?:npx|bunx|pnpm\s+dlx|yarn\s+dlx)\s+(?:-y\s+)?skills(?:@[\w.-]+)?\s+add\s+(\S+)([^\n]*)/g;

/** A link to a skills folder on GitHub. */
const SKILLS_FOLDER_LINK = /github\.com\/[^/]+\/[^/]+\/tree\/[^#?]*skills/i;

/**
 * The offer a page's content makes: the first install command in its code,
 * or else the first link to a SKILL.md or to a skills folder on GitHub.
 */
export function offerOnPage(page: PageSkillHints): SkillOffer | undefined {
  for (const text of page.code) {
    for (const match of text.matchAll(INSTALL_COMMAND)) {
      const folder = repositoryNamed(match[1] ?? "");
      if (folder !== undefined) {
        const skill = /(?:--skill|-s)\s+([\w.-]+)/.exec(match[2] ?? "")?.[1];
        return repositoryOffer(folder, skill);
      }
    }
  }
  for (const link of page.links) {
    const offer = offerOfAddress(link);
    if (offer !== undefined) {
      return offer;
    }
    const folder = SKILLS_FOLDER_LINK.test(link)
      ? githubFolderOf(link)
      : undefined;
    if (folder !== undefined) {
      return repositoryOffer(folder);
    }
  }
  return undefined;
}

/**
 * What the links on a GitHub folder's page show of the skills in it: its
 * own SKILL.md, which makes the folder one skill, or a SKILL.md or skills
 * folder further in, worth listing the repository for. The ref is the one
 * the links use, for a page whose address gives none.
 */
export function skillsShownIn(
  folder: GithubFolder,
  links: readonly string[],
): { own: boolean; ref: string } | undefined {
  let found: { own: boolean; ref: string } | undefined;
  for (const link of links) {
    const url = URL.parse(link);
    const place = url && githubAddressOf(url);
    if (
      place == null ||
      place.owner !== folder.owner ||
      place.repo !== folder.repo
    ) {
      continue;
    }
    const where = place.file ?? place.path;
    const isUnder =
      folder.path === "" ||
      where === folder.path ||
      where.startsWith(`${folder.path}/`);
    if (!isUnder) {
      continue;
    }
    const isSkill = place.file !== undefined && SKILL_FILE.test(place.file);
    const ref = folder.ref === "HEAD" ? place.ref : folder.ref;
    if (isSkill && place.path === folder.path) {
      return { own: true, ref };
    }
    if (isSkill || (place.file === undefined && /skills/i.test(place.path))) {
      found ??= { own: false, ref };
    }
  }
  return found;
}

/**
 * The words a new chat starts with to add an offer's skills: one by name
 * and address, several by name from where they are, or, where their names
 * are not known, the place, for the chat to ask which.
 */
export function addSkillsAsk(offer: SkillOffer): string {
  const skills = offer.skills ?? [];
  const [only] = skills;
  if (only !== undefined && skills.length === 1) {
    return `Add the "${only.name}" skill from ${only.source} to my skills.`;
  }
  if (skills.length > 1) {
    const names = skills.map((skill) => `"${skill.name}"`).join(", ");
    return `Add these skills from ${offer.source} to my skills: ${names}.`;
  }
  return `Add skills from ${offer.source} to my skills. Ask me which ones first.`;
}
