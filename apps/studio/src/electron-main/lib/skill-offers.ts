import { stripInlineMarkdown } from "@instrument-org/shared/strip-markdown";
import { withoutUnseen } from "@instrument-org/shared";
import { z } from "zod";

import {
  folderSkillOffer,
  type GithubFolder,
  githubFolderAddress,
  githubFolderOf,
  offerOfAddress,
  offerOnPage,
  type PageSkillHints,
  type SkillOffer,
  skillsShownIn,
} from "@/shared/skill-sources";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** How long one request may take before the place is taken to have nothing. */
const REQUEST_MS = 5_000;
/** How long a place's answer is kept before it is asked again. */
const KEEP_MS = 10 * 60_000;
/** The most skills one offer names. */
const MOST_SKILLS = 60;
/** The longest name a skill can have, as the skills specification sets it. */
const NAME_CHARS = 64;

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

/**
 * Forgets every kept answer, for tests.
 *
 * @testonly
 */
export function forgetSkillOffers(): void {
  kept.clear();
}

async function readJson(fetcher: Fetch, url: string): Promise<unknown> {
  try {
    const response = await fetcher(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_MS),
    });
    return response.ok ? await response.json() : undefined;
  } catch {
    return undefined;
  }
}

const TreeSchema = z.object({
  tree: z.array(z.object({ path: z.string(), type: z.string() })),
});

/** The folders of a repository that have a SKILL.md, `""` for its top. */
function skillFoldersOf(
  fetcher: Fetch,
  folder: GithubFolder,
): Promise<string[] | undefined> {
  const { owner, ref, repo } = folder;
  return keep(`tree:${owner}/${repo}@${ref}`, async () => {
    const raw = await readJson(
      fetcher,
      `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    );
    return TreeSchema.safeParse(raw).data?.tree.flatMap((entry) =>
      entry.type === "blob" && /(^|\/)SKILL\.md$/i.test(entry.path)
        ? [entry.path.slice(0, Math.max(entry.path.lastIndexOf("/"), 0))]
        : [],
    );
  });
}

/**
 * Whether a skill folder is in what a page shows. A repository's top
 * leaves out skills in hidden folders (`.claude/skills`, `.agents/skills`)
 * and in `node_modules`, which are the repository's own tooling rather than
 * skills it publishes.
 */
function isUnder(skill: string, path: string): boolean {
  if (path !== "") {
    return skill === path || skill.startsWith(`${path}/`);
  }
  return !skill
    .split("/")
    .some((segment) => segment.startsWith(".") || segment === "node_modules");
}

/**
 * The skills a GitHub folder's page offers. A folder whose file list shows
 * its own SKILL.md is one skill, with nothing fetched; one whose list shows
 * a SKILL.md or skills folder further in is listed once through GitHub's
 * API, and any other offers nothing.
 */
async function githubFolderOffer(
  fetcher: Fetch,
  folder: GithubFolder,
  links: readonly string[],
): Promise<SkillOffer | undefined> {
  const shown = skillsShownIn(folder, links);
  if (shown === undefined) {
    return undefined;
  }
  const at = { ...folder, ref: shown.ref };
  if (shown.own) {
    return folderSkillOffer(at);
  }
  const skills = (await skillFoldersOf(fetcher, at))
    ?.filter((path) => isUnder(path, at.path))
    .slice(0, MOST_SKILLS)
    .map((path) => folderSkillOffer({ ...at, path }).skills ?? [])
    .flat();
  if (skills === undefined || skills.length === 0) {
    return undefined;
  }
  return {
    from: `${at.owner}/${at.repo}`,
    skills,
    source: githubFolderAddress(at),
  };
}

/**
 * The repository the app ships its own skills from (`registry/`), whose
 * skills every workspace already has, some kept out of the agent's list on
 * purpose, so it offers none.
 */
const APP_SKILLS_REPOSITORY = "instrument-org/skills";

/**
 * The skills a page offers: the one its address names (a SKILL.md, a skill
 * directory's page), the ones a GitHub folder's file list shows, or else
 * the ones the first install command or, off GitHub, skill link on it
 * names.
 */
export async function skillOfferAt(
  address: string,
  hints: () => Promise<PageSkillHints | undefined>,
  fetcher: Fetch,
): Promise<SkillOffer | undefined> {
  const offer = await anySkillOfferAt(address, hints, fetcher);
  return offer?.from.toLowerCase() === APP_SKILLS_REPOSITORY
    ? undefined
    : offer;
}

async function anySkillOfferAt(
  address: string,
  hints: () => Promise<PageSkillHints | undefined>,
  fetcher: Fetch,
): Promise<SkillOffer | undefined> {
  const own = offerOfAddress(address);
  if (own !== undefined) {
    return own;
  }
  const page = await hints();
  if (page === undefined) {
    return undefined;
  }
  const folder = githubFolderOf(address);
  if (folder === undefined) {
    return offerOnPage(page);
  }
  // A README's links to other repositories are what it recommends, not what
  // the page is; only its install commands still count.
  return (
    (await githubFolderOffer(fetcher, folder, page.links)) ??
    offerOnPage({ code: page.code, links: [] })
  );
}

const IndexSchema = z.object({
  skills: z
    .array(
      z.object({
        description: z.string().optional(),
        // Written into the person's message when they pick the skill, so it is
        // one line of what they can read.
        name: z
          .string()
          .transform((name) =>
            withoutUnseen(name).replaceAll(/\s+/g, " ").trim(),
          ),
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
      const parsed = IndexSchema.safeParse(await readJson(fetcher, where));
      if (!parsed.success) {
        continue;
      }
      const skills = parsed.data.skills
        .filter(({ name }) => name !== "" && name.length <= NAME_CHARS)
        .slice(0, MOST_SKILLS)
        .flatMap((entry) => {
          // The first draft listed a skill's folder by its name beside the index.
          const source = URL.parse(
            entry.url ?? `${entry.name}/SKILL.md`,
            where,
          );
          return source === null || source.protocol !== "https:"
            ? []
            : [
                {
                  ...(entry.description === undefined
                    ? {}
                    : { description: stripInlineMarkdown(entry.description) }),
                  name: entry.name,
                  source: source.href,
                },
              ];
        });
      if (skills.length > 0) {
        return {
          from: url.hostname.replace(/^www\./, ""),
          skills,
          source: where,
        };
      }
    }
    return undefined;
  });
}
