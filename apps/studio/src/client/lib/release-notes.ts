import { type RPCOutput } from "@/client/rpc/client";
import { APP_NAME, WHATS_NEW_MEDIA_URLS } from "@instrument-org/shared";
import semver from "semver";

export type Release = RPCOutput["releases"]["list"]["releases"][number];

/**
 * Which releases the page shows in full and which folded, from the newest
 * first list. Opened after an update (`since`), every version between the one
 * left and the one running is in full, set apart from the rest; otherwise only the
 * running one is. A version left that the list doesn't have (a beta left for
 * a stable build, a tag never published, one older than the list goes back)
 * counts every listed release newer than it. Newer releases than that sit above it folded, except one
 * already downloaded, which the page leads with on its own.
 */
export function planPage(
  releases: Release[],
  {
    current,
    since,
    staged,
  }: {
    current: string | undefined;
    since: string | undefined;
    staged: string | undefined;
  },
) {
  const indexOf = (version: string | undefined) =>
    version === undefined
      ? -1
      : releases.findIndex((release) => release.version === version);
  // A build with no release of its own, a dev run's, reads as the newest.
  const at = Math.max(indexOf(current), 0);
  const left = leftIndex(releases, since);
  const fresh = left > at + 1;
  const end = fresh ? left : at + 1;
  return {
    current: releases[at]?.version === current ? current : undefined,
    folded: releases.slice(end),
    fresh,
    full: releases.slice(at, end),
    newer: releases
      .slice(0, at)
      .filter((release) => release.version !== staged),
    staged: releases.find((release) => release.version === staged),
  };
}

/**
 * Where the version an update left sits in the list: its own index, the index
 * of the first release older than it, or the list's length when every listed
 * release is newer. -1 without one, or for one that isn't a version.
 */
function leftIndex(releases: Release[], since: string | undefined) {
  if (since === undefined || !semver.valid(since)) return -1;
  const at = releases.findIndex(
    (release) =>
      semver.valid(release.version) && semver.lte(release.version, since),
  );
  return at === -1 ? releases.length : at;
}

/**
 * A beta or alpha by its full version and number, so a beta of 2.0.1 never reads as
 * one of 2.0.0; any other build by its version.
 */
export function versionLabel(version: string) {
  const early = /^(?<line>\d+\.\d+\.\d+)-(?<stage>alpha|beta)\.(?<n>\d+)$/.exec(
    version,
  )?.groups;
  return early?.line && early.stage && early.n
    ? `${early.line} ${early.stage} ${early.n}`
    : `Version ${version}`;
}

/**
 * The notes below their opening paragraph, which the page shows on its own as
 * the lede, less the What's new section the page shows above every version.
 * Notes with no summary are a commit list, shown whole.
 */
export function detailOf({ body, summary }: Release) {
  if (summary === null) {
    return body;
  }
  const section = whatsNewSection(body);
  const rest = section
    ? `${body.slice(0, section.start)}${body.slice(section.end)}`
    : body;
  const heading = rest.search(/^#{2,3}\s/m);
  return heading === -1 ? "" : rest.slice(heading).trim();
}

/** What shows a feature: a picture, or a looping video and its poster. */
type FeatureMedia = { poster: string; video: string | undefined };

/** A link to try a feature, the one ending its bullet in the notes. */
export type FeatureLink = { href: string; label: string };

/** One feature a release's What's new section leads with. */
export type Feature = {
  /** Its line as the notes write it, in Markdown. */
  line: string;
  link: FeatureLink | undefined;
  /** Its picture or video, once the release's media is in. */
  media: FeatureMedia | undefined;
  title: string;
  version: string;
};

/**
 * How long a release whose media is on its way is waited on before the page
 * and the card take its features as words alone, so a follow-up nobody
 * finished never leaves them waiting.
 */
export const PICTURES_WAIT_MS = 24 * 60 * 60 * 1000;

const WHATS_NEW_HEADING = /^##\s+What's new\s*$/im;
const NEXT_SECTION = /^##\s/m;
const FEATURE = /^[-*]\s+\*\*(?<title>.+?)\.?\*\*\s*(?<line>.*)$/;
/** A Markdown link ending a feature's line, which the page shows as a button. */
const TRAILING_LINK =
  /\s*\[(?<label>[^\]]+)\]\((?<href>https:\/\/[^)\s]+)\)\s*$/;
const NOTE = /<!--\s*whats-new\b(?<note>[\s\S]*?)-->/;
/**
 * `<!-- [![alt](poster)](video) -->` or `<!-- ![alt](picture) -->`, on a line
 * of its own. The comment keeps it out of a build older than What's new,
 * which draws the notes as Markdown and has no image policy for the bucket.
 */
const MEDIA =
  /^<!--\s*(?:\[!\[[^\]]*\]\((?<poster>[^)\s]+)\)\]\((?<video>[^)\s]+)\)|!\[[^\]]*\]\((?<picture>[^)\s]+)\))\s*-->$/;

/** The `## What's new` section of a body, from its heading to the next `##`. */
function whatsNewSection(body: string) {
  const heading = WHATS_NEW_HEADING.exec(body);
  if (!heading) return null;
  const from = heading.index + heading[0].length;
  const next = body.slice(from).search(NEXT_SECTION);
  const end = next === -1 ? body.length : from + next;
  return { end, start: heading.index, text: body.slice(from, end) };
}

/**
 * `url` when it is in the release bucket's own folder, on either domain, the
 * one place the window's policy lets the page load media from.
 */
const fromBucket = (url: string | undefined) =>
  url !== undefined &&
  WHATS_NEW_MEDIA_URLS.some((folder) => url.startsWith(folder))
    ? url
    : undefined;

/** A media line's picture, or its video and poster; undefined for anything else or from anywhere else. */
function mediaOf(line: string): FeatureMedia | undefined {
  const match = MEDIA.exec(line)?.groups;
  if (!match) return undefined;
  const picture = fromBucket(match.picture);
  if (picture) return { poster: picture, video: undefined };
  const poster = fromBucket(match.poster);
  const video = fromBucket(match.video);
  return poster && video?.endsWith(".mp4") ? { poster, video } : undefined;
}

/**
 * A release's What's new: each feature as its notes write it, a bullet led
 * by its name in bold, with the picture or video in a comment on a line under
 * it once the media is in, and whether that media is still on its way. The section's
 * note, an HTML comment nobody reading the notes sees, says `status: pending`
 * while the media waits for approval and `status: ready` once it is in. Null
 * when the release has no What's new.
 */
export function whatsNewOf(
  release: Pick<Release, "body" | "publishedAt" | "version">,
  now: number,
): null | { features: Feature[]; waiting: boolean } {
  const section = whatsNewSection(release.body);
  if (!section) return null;
  const note = NOTE.exec(section.text)?.groups?.note ?? "";
  const status = /^\s*status\s*:\s*(?<status>\S+)\s*$/m.exec(note)?.groups
    ?.status;
  const features: Feature[] = [];
  for (const raw of section.text.replace(NOTE, "").split("\n")) {
    const line = raw.trim();
    const match = FEATURE.exec(line)?.groups;
    if (match?.title) {
      const text = match.line?.trim() ?? "";
      const link = TRAILING_LINK.exec(text);
      const { href, label } = link?.groups ?? {};
      features.push({
        line: link ? text.slice(0, link.index) : text,
        link: href && label ? { href, label } : undefined,
        media: undefined,
        title: match.title,
        version: release.version,
      });
      continue;
    }
    const last = features.at(-1);
    if (last && !last.media && /^\s/.test(raw)) last.media = mediaOf(line);
  }
  if (features.length === 0) return null;
  const waiting =
    status === "pending" &&
    now - Date.parse(release.publishedAt) < PICTURES_WAIT_MS;
  return { features, waiting };
}

/** What the What's new card at the sidebar's foot shows. */
export type UpdateCardContent = {
  line: string;
  media: FeatureMedia | undefined;
  title: string;
};

/**
 * The What's new card for an update from `from` to `to`, from the releases
 * between them, newest first: the first feature that has a video, else the
 * first with a picture, with its own line. A restart the person may have
 * watched happen says why ahead of that line, so it doesn't read as a crash,
 * and says it alone when there is no feature to show. Otherwise null when no
 * feature has a picture, and while a release's media is on its way, so the
 * card comes up once with its picture.
 */
export function updateCardOf({
  from,
  now,
  releases,
  restarted,
  to,
}: {
  from: string;
  now: number;
  releases: Release[] | undefined;
  restarted: boolean;
  to: string;
}): null | UpdateCardContent {
  const between = releases
    ? planPage(releases, { current: to, since: from, staged: undefined }).full
    : [];
  const whatsNew = between.map((release) => whatsNewOf(release, now));
  const waiting = whatsNew.some((each) => each?.waiting);
  const features = whatsNew.flatMap((each) => each?.features ?? []);
  const lead = waiting
    ? undefined
    : (features.find((feature) => feature.media?.video) ??
      features.find((feature) => feature.media));
  if (restarted) {
    const why = `${APP_NAME} restarted to finish updating`;
    if (lead) {
      return {
        line: `${why}. ${lead.line}`,
        media: lead.media,
        title: lead.title,
      };
    }
    const label = versionLabel(to).replace(/^Version /, "");
    return { line: `You’re on ${label} now.`, media: undefined, title: why };
  }
  return lead
    ? { line: lead.line, media: lead.media, title: lead.title }
    : null;
}
