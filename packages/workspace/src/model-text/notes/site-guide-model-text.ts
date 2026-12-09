/**
 * What an `agent-browser` result ends with when its tab is on a site the app
 * ships a guide for: the guide itself when it is short (`body`, its
 * `SKILL.md` without the frontmatter), otherwise where it is.
 */
export function siteGuideModelNote({
  body,
  guide,
  host,
}: {
  body: string | undefined;
  /** The guide's `SKILL.md`, as the shell names it. */
  guide: string;
  host: string;
}): string {
  if (body !== undefined) {
    return `The guide to ${host} (\`${guide}\`), for working on the site:\n\n${body.trim()}\n`;
  }
  return `There is a guide to ${host} at \`${guide}\`: read it before going further on the site, and the files it names when your task needs them.\n`;
}
