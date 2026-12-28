import { APP_NAME_SLUG, instrumentLinkOf } from "@instrument-org/shared";
import { LINK_LABEL, linkLabelOf } from "@instrument-org/shared/link-label";

/** An app named in a prompt: what it is called, and the slug its address carries. */
export interface AppMention {
  name: string;
  slug: string;
}

/** A project named in a prompt: what it is called, and the id its address carries. */
export interface ProjectMention {
  id: string;
  name: string;
}

export type AppMentionSegment =
  | { app: AppMention; type: "app" }
  | { project: ProjectMention; type: "project" }
  | { text: string; type: "text" };

// The Markdown link a reply writes for an app or a project, which the
// transcript draws as a chip: the composer writes the same one, so a thing
// named while writing and one named in a reply are one thing on screen and to
// the model. The label is the name as the person reads it; the address is
// checked by the app's own link parser below, so only a link into the app
// matches.
const APP_LINK_PATTERN = new RegExp(
  String.raw`\[(${LINK_LABEL})\]\(([a-z][\w+.-]*://(?:app|project)/[\w.:-]+)\)`,
  "g",
);

/** The wire form the composer serializes an app mention to. */
export function appMentionToken(app: AppMention) {
  return `[${linkLabelOf(app.name)}](${APP_NAME_SLUG}://app/${app.slug})`;
}

/** The wire form the composer serializes a project mention to. */
export function projectMentionToken(project: ProjectMention) {
  return `[${linkLabelOf(project.name)}](${APP_NAME_SLUG}://project/${project.id})`;
}

/** Split one line into the apps and projects it names and the text around them. */
export function splitAppMentions(line: string): AppMentionSegment[] {
  const segments: AppMentionSegment[] = [];
  let cursor = 0;
  for (const match of line.matchAll(APP_LINK_PATTERN)) {
    const [whole, name, href] = match;
    const link = href === undefined ? undefined : instrumentLinkOf(href);
    if (!name || (link?.kind !== "app" && link?.kind !== "project")) {
      continue;
    }
    if (match.index > cursor) {
      segments.push({ text: line.slice(cursor, match.index), type: "text" });
    }
    segments.push(
      link.kind === "app"
        ? { app: { name, slug: link.name }, type: "app" }
        : { project: { id: link.name, name }, type: "project" },
    );
    cursor = match.index + whole.length;
  }
  if (cursor < line.length) {
    segments.push({ text: line.slice(cursor), type: "text" });
  }
  return segments;
}
