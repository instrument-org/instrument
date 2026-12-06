import { parseFrontmatter } from "@instrument-org/workspace/electron";
import { z } from "zod";

import {
  type GithubPlace,
  type OfferedSkill,
  placesInInstallCommands,
  type SkillPlace,
  skillPlaceOfAddress,
} from "@/shared/skill-sources";

/** What a page offers to add: its skills, and where they are from, as the strip names it. */
export type SkillOffer = { from: string; skills: OfferedSkill[] };

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** How long one request may take before the place is taken to have nothing. */
const REQUEST_MS = 5_000;
/** How long a place's answer is kept before it is asked again. */
const KEEP_MS = 10 * 60_000;
/** The most skills one offer puts forward, so a huge repository costs a bounded number of reads. */
const MOST_SKILLS = 60;
/** The largest SKILL.md read, in characters; only its frontmatter is needed. */
const MOST_CHARACTERS = 200_000;

const kept = new Map<string, { at: number; answer: Promise<unknown> }>();

/** One answer per key for a while, shared by everyone who asks meanwhile. */
function keep<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = kept.get(key);
  if (hit !== undefined && now - hit.at < KEEP_MS) {
    // Cast: every key holds the answer of the one `ask` that made it.
    return hit.answer as Promise<T>;
  }
  const answer = ask();
  kept.set(key, { answer, at: now });
  return answer;
}

/** Forgets every kept answer, for tests. */
export function forgetSkillOffers(): void {
  kept.clear();
}

async function readText(
  fetcher: Fetch,
  url: string,
  accept?: string,
): Promise<string | undefined> {
  try {
    const response = await fetcher(url, {
      headers: accept === undefined ? {} : { accept },
      signal: AbortSignal.timeout(REQUEST_MS),
    });
    if (!response.ok) {
      return undefined;
    }
    const text = await response.text();
    return text.slice(0, MOST_CHARACTERS);
  } catch {
    return undefined;
  }
}

/** A SKILL.md's name and description, or nothing for a file that is not one. */
async function readSkill(
  fetcher: Fetch,
  url: string,
  fallbackName: string,
): Promise<{ description: string; name: string } | undefined> {
  const text = await keep(`file:${url}`, () => readText(fetcher, url));
  if (text === undefined) {
    return undefined;
  }
  const parsed = parseFrontmatter(text);
  if (!parsed.ok) {
    return undefined;
  }
  return {
    description: parsed.description,
    name: parsed.title ?? fallbackName,
  };
}

const TreeSchema = z.object({
  tree: z.array(z.object({ path: z.string(), type: z.string() })),
});

/** The folders of a repository that hold a SKILL.md, `""` for its top. */
async function skillFoldersOf(
  fetcher: Fetch,
  place: GithubPlace,
): Promise<string[] | undefined> {
  const key = `tree:${place.owner}/${place.repo}@${place.ref}`;
  return keep(key, async () => {
    const text = await readText(
      fetcher,
      `https://api.github.com/repos/${place.owner}/${place.repo}/git/trees/${encodeURIComponent(place.ref)}?recursive=1`,
      "application/vnd.github+json",
    );
    if (text === undefined) {
      return undefined;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return undefined;
    }
    const parsed = TreeSchema.safeParse(raw);
    if (!parsed.success) {
      return undefined;
    }
    return parsed.data.tree.flatMap((entry) => {
      if (entry.type !== "blob" || !/(^|\/)SKILL\.md$/i.test(entry.path)) {
        return [];
      }
      const at = entry.path.lastIndexOf("/");
      return [at === -1 ? "" : entry.path.slice(0, at)];
    });
  });
}

/**
 * Whether a skill folder belongs to what a place points at. A repository's
 * top leaves out skills in hidden folders (`.claude/skills`,
 * `.agents/skills`) and in `node_modules`, which are the repository's own
 * tooling rather than skills it publishes; a folder inside one of those
 * takes them in.
 */
function isUnder(folder: string, path: string): boolean {
  if (path !== "") {
    return folder === path || folder.startsWith(`${path}/`);
  }
  return !folder
    .split("/")
    .some((segment) => segment.startsWith(".") || segment === "node_modules");
}

function lastSegment(path: string, fallback: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? fallback;
}

/** The skills a place on GitHub has, each read from its own SKILL.md. */
async function skillsOnGithub(
  fetcher: Fetch,
  place: GithubPlace,
): Promise<OfferedSkill[]> {
  const base = `https://github.com/${place.owner}/${place.repo}`;
  const raw = (folder: string) =>
    `https://raw.githubusercontent.com/${place.owner}/${place.repo}/${place.ref}/${folder === "" ? "" : `${folder}/`}SKILL.md`;
  const source = (folder: string) =>
    folder === "" ? base : `${base}/tree/${place.ref}/${folder}`;
  const describe = async (folder: string) => {
    const skill = await readSkill(
      fetcher,
      raw(folder),
      lastSegment(folder, place.repo),
    );
    return skill === undefined ? [] : [{ ...skill, source: source(folder) }];
  };
  // A folder that is a skill itself needs no listing of the repository.
  if (place.skill === undefined && place.path !== "") {
    const own = await describe(place.path);
    if (own.length > 0) {
      return own;
    }
  }
  const folders = await skillFoldersOf(fetcher, place);
  if (folders === undefined) {
    return [];
  }
  const chosen = folders
    .filter((folder) =>
      place.skill === undefined
        ? isUnder(folder, place.path)
        : lastSegment(folder, place.repo) === place.skill,
    )
    .slice(0, MOST_SKILLS);
  const described = await Promise.all(chosen.map(describe));
  return described.flat();
}

async function skillsAt(
  fetcher: Fetch,
  place: SkillPlace,
): Promise<OfferedSkill[]> {
  if (place.kind === "github") {
    return skillsOnGithub(fetcher, place);
  }
  const url = new URL(place.url);
  const skill = await readSkill(
    fetcher,
    url.href,
    lastSegment(url.pathname.replace(/\/[^/]*$/, ""), url.hostname),
  );
  return skill === undefined ? [] : [{ ...skill, source: url.href }];
}

function fromOf(place: SkillPlace): string {
  return place.kind === "github"
    ? `${place.owner}/${place.repo}`
    : new URL(place.url).hostname;
}

/** What a page's own content says about skills: its code blocks' text and the links in it. */
export type PageSkillHints = { code: string[]; links: string[] };

/**
 * The skills a page offers: those its address names (a SKILL.md, a folder
 * or repository holding some, a skill directory's page), or else the first
 * place an install command in its code or a link in it names that really
 * has one. Nothing when no SKILL.md could be read at any of them.
 */
export async function skillOfferAt(
  address: string,
  hints: () => Promise<PageSkillHints | undefined>,
  fetcher: Fetch,
): Promise<SkillOffer | undefined> {
  const own = skillPlaceOfAddress(address);
  if (own !== undefined) {
    const skills = await skillsAt(fetcher, own);
    return skills.length > 0 ? { from: fromOf(own), skills } : undefined;
  }
  const page = await hints();
  if (page === undefined) {
    return undefined;
  }
  const places: SkillPlace[] = [
    ...placesInInstallCommands(page.code),
    ...page.links.flatMap((link) => skillPlaceOfAddress(link) ?? []),
  ];
  for (const place of places.slice(0, 5)) {
    const skills = await skillsAt(fetcher, place);
    if (skills.length > 0) {
      return { from: fromOf(place), skills };
    }
  }
  return undefined;
}

const IndexSchema = z.object({
  skills: z
    .array(
      z.object({
        description: z.string().min(1),
        digest: z.string().optional(),
        name: z.string().min(1),
        sha256: z.string().optional(),
        url: z.string().optional(),
      }),
    )
    .min(1),
});

/**
 * Where a site publishes its skills index: the discovery draft's path, then
 * the one its first draft used, which some sites still serve.
 */
const INDEX_PATHS = [
  "/.well-known/agent-skills/index.json",
  "/.well-known/skills/index.json",
] as const;

/**
 * The skills a site publishes in a `.well-known` skills index, read once
 * per origin for a while. Only over https, and never for GitHub, whose
 * repositories are read on their own.
 */
export async function siteSkillsAt(
  address: string,
  fetcher: Fetch,
): Promise<SkillOffer | undefined> {
  const url = URL.parse(address);
  if (
    url === null ||
    url.protocol !== "https:" ||
    url.hostname === "github.com"
  ) {
    return undefined;
  }
  return keep(`index:${url.origin}`, async () => {
    for (const path of INDEX_PATHS) {
      const where = `${url.origin}${path}`;
      const text = await readText(fetcher, where, "application/json");
      if (text === undefined) {
        continue;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        continue;
      }
      const parsed = IndexSchema.safeParse(raw);
      if (!parsed.success) {
        continue;
      }
      const skills = parsed.data.skills
        .slice(0, MOST_SKILLS)
        .flatMap((entry) => {
          // The first draft listed a skill's folder by its name beside the index.
          const source = URL.parse(
            entry.url ?? `${entry.name}/SKILL.md`,
            where,
          );
          if (source === null || source.protocol !== "https:") {
            return [];
          }
          const digest = entry.digest?.replace(/^sha256:/, "") ?? entry.sha256;
          return [
            {
              description: entry.description,
              ...(digest === undefined ? {} : { digest }),
              name: entry.name,
              source: source.href,
            },
          ];
        });
      return skills.length > 0
        ? { from: url.hostname.replace(/^www\./, ""), skills }
        : undefined;
    }
    return undefined;
  });
}
