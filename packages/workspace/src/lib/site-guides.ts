import { splitFrontMatter } from "@instrument-org/shared";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";

import { siteGuideModelNote } from "../model-text/notes/site-guide-model-text";
import { type StoreId } from "../schemas/store-id";
import { type BrowserConfig } from "../types";
import { runtimeLayout } from "./runtime-dir";
import { shellPath } from "./shell-path";
import { pageOfTab, tabsActedInBy } from "./tab-activity";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * Browser commands and fetches a session runs after being told of a host's
 * guide before it is told again. Old command results are cleared from the history and a
 * rollover drops them, the line with them, and a long job on one site
 * outlasts both.
 */
const RETELL_AFTER = 30;

/**
 * The longest guide, frontmatter left out, shown whole in the result; a longer
 * one is named by its path. Agents told only the path act on the site
 * before reading it often enough that a short guide is worth its tokens.
 */
const SHOWN_WHOLE_CHARS = 2048;

/** How many session-and-host pairs keep what they were told; the oldest go first past it. */
const KEPT = 512;

/** The guide folder for each host the guides name, read once from the prepared `sites/`. */
let guidesByHost: Promise<Map<string, string>> | undefined;

/**
 * For each session and host it was told of, how many browser commands the
 * session has run since.
 */
const told = new Map<string, number>();

/**
 * The hosts a guide covers: the space-separated `metadata.hosts` of its
 * `SKILL.md`, lowercased. The Agent Skills spec's `metadata` maps strings to
 * strings, so a list is one string.
 */
export function siteGuideHosts(skillMd: string): string[] {
  const split = splitFrontMatter(skillMd);
  if (!split.ok) {
    return [];
  }
  let data: unknown;
  try {
    data = parseYaml(split.block) as unknown;
  } catch {
    return [];
  }
  const metadata =
    typeof data === "object" && data !== null && "metadata" in data
      ? data.metadata
      : undefined;
  const hosts =
    typeof metadata === "object" && metadata !== null && "hosts" in metadata
      ? metadata.hosts
      : undefined;
  return typeof hosts === "string"
    ? hosts.toLowerCase().split(/\s+/).filter(Boolean)
    : [];
}

async function readGuides(sitesDir: string): Promise<Map<string, string>> {
  const byHost = new Map<string, string>();
  const entries = await readdir(sitesDir, { withFileTypes: true }).catch(
    () => [],
  );
  for (const entry of entries.toSorted((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!entry.isDirectory()) {
      continue;
    }
    const dir = path.join(sitesDir, entry.name);
    const skillMd = await readFile(path.join(dir, "SKILL.md"), "utf8").catch(
      () => "",
    );
    for (const host of siteGuideHosts(skillMd)) {
      if (!byHost.has(host)) {
        byHost.set(host, dir);
      }
    }
  }
  return byHost;
}

/**
 * The guide folder for a page's host: the guide naming the host or the
 * nearest domain above it, so `www.amazon.com` finds the guide for
 * `amazon.com`.
 */
export function guideForHost(
  byHost: ReadonlyMap<string, string>,
  hostname: string,
): { dir: string; host: string } | undefined {
  const labels = hostname.toLowerCase().replace(/\.$/, "").split(".");
  for (let start = 0; start < labels.length - 1; start++) {
    const host = labels.slice(start).join(".");
    const dir = byHost.get(host);
    if (dir !== undefined) {
      return { dir, host };
    }
  }
  return undefined;
}

/**
 * The line an `agent-browser` result ends with when the tab the session last
 * drove is on a site the app has a guide for: once per session and site,
 * and again after `RETELL_AFTER` more browser commands.
 */
export async function siteGuideNote({
  browser,
  sessionId,
}: {
  browser: Pick<BrowserConfig, "getTargetAddress">;
  sessionId: StoreId.Session;
}): Promise<string | undefined> {
  const [tab] = tabsActedInBy(sessionId);
  const targetId = tab === undefined ? undefined : pageOfTab(tab);
  return siteGuideNoteFor({
    address:
      targetId === undefined ? undefined : browser.getTargetAddress(targetId),
    sessionId,
  });
}

/**
 * The line pointing a session at the guide for the site at `address`, a
 * page it drove or fetched: once per session and site, and again after
 * `RETELL_AFTER` more such commands.
 */
export async function siteGuideNoteFor({
  address,
  sessionId,
}: {
  address: string | undefined;
  sessionId: StoreId.Session;
}): Promise<string | undefined> {
  for (const [key, count] of told) {
    if (key.startsWith(`${sessionId} `)) {
      told.set(key, count + 1);
    }
  }
  const page = address === undefined ? null : URL.parse(address);
  if (page === null || !/^https?:$/.test(page.protocol)) {
    return undefined;
  }
  guidesByHost ??= readGuides(
    runtimeLayout(getWorkspaceConfig().runtimeDir).sites,
  );
  const byHost = await guidesByHost;
  // Read again next time while there are none, as on a first command racing
  // the launch's copy of the guides.
  if (byHost.size === 0) {
    guidesByHost = undefined;
  }
  const guide = guideForHost(byHost, page.hostname);
  if (guide === undefined) {
    return undefined;
  }
  const key = `${sessionId} ${guide.host}`;
  const since = told.get(key);
  if (since !== undefined && since <= RETELL_AFTER) {
    return undefined;
  }
  told.delete(key);
  told.set(key, 0);
  for (const oldest of told.keys()) {
    if (told.size <= KEPT) {
      break;
    }
    told.delete(oldest);
  }
  const skillMd = path.join(guide.dir, "SKILL.md");
  const split = splitFrontMatter(
    await readFile(skillMd, "utf8").catch(() => ""),
  );
  const body = split.ok ? split.body.trim() : "";
  return siteGuideModelNote({
    body:
      body.length > 0 && body.length <= SHOWN_WHOLE_CHARS ? body : undefined,
    guide: shellPath(skillMd),
    host: guide.host,
  });
}

/** Forgets the guides read and what each session was told, for a test. */
export function resetSiteGuidesForTest(): void {
  guidesByHost = undefined;
  told.clear();
}
