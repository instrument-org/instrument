/**
 * The line an `agent-browser` result ends with when its tab is on a site the
 * app ships a guide for: the site and where the guide is, nothing of its text.
 */
export function siteGuideModelNote({
  guide,
  host,
}: {
  /** The guide's `SKILL.md`, as the shell names it. */
  guide: string;
  host: string;
}): string {
  return `There is a guide to ${host} at \`${guide}\`: read it before going further on the site, and the files it names when your task needs them.\n`;
}
