/**
 * The tints a project can be drawn on. Kept short and far apart: the color is
 * read out of the corner of the eye to tell one project's mark from another, so
 * what matters is that two of them are never mistaken for each other.
 */

import {
  PROJECT_COLOR_HEXES,
  PROJECT_COLORS,
  PROJECT_HUES,
  type ProjectIconName,
} from "@instrument-org/shared/project-marks";

export { PROJECT_COLORS };

/** What stands in when a project was never given a color and has no name to take one from. */
const FALLBACK_COLOR = "#007fc3";

/**
 * Whether a color is one of the pale tier, which the tint keeps pale. A color
 * from outside the palette is deep: it was chosen to be itself rather than
 * picked off a row.
 */
export function isPaleProjectColor(color: string) {
  const at = PROJECT_COLORS.indexOf(color);
  return at !== -1 && at < PROJECT_HUES;
}

/**
 * The color a project is drawn in, wherever one is drawn: whatever the user
 * picked, and failing that one taken from the name, so a project nobody marked
 * still keeps one color for as long as it is called that.
 */
export function projectColor(project: {
  color?: string;
  name?: string;
}): string {
  if (project.color) {
    return project.color;
  }
  const name = project.name ?? "";
  let sum = 0;
  for (const character of name) {
    sum += character.codePointAt(0) ?? 0;
  }
  // Off the deep tier: an unpicked color has to hold its own against the picked
  // ones beside it, and the pale row is chosen rather than fallen back on.
  const deep = PROJECT_COLORS.slice(PROJECT_HUES);
  return deep[sum % deep.length] ?? FALLBACK_COLOR;
}

/**
 * The icons a new project is offered, in the order they are given out: the
 * feather first, then things a person would actually file work under rather
 * than whatever the picker's first row happens to hold.
 */
const STARTER_ICONS = [
  "feather",
  "microscope",
  "needle",
  "notebook",
  "receipt",
  "airplane",
  "house",
  "books",
  "briefcase",
  "headphones",
  "wrench",
  "film-slate",
  "orange-slice",
  "plant",
  "camera",
  "map-trifold",
  "flask",
  "calculator",
  "compass",
  "target",
  "package",
  "folder-simple",
  "lightbulb",
] as const satisfies readonly ProjectIconName[];

/**
 * An icon for a project about to be made: the first starter no project wears
 * yet, so a row of new projects does not come out as a line of the same
 * picture. Back to the feather once every starter is in use.
 */
export function starterIcon(taken: readonly string[]): ProjectIconName {
  return STARTER_ICONS.find((icon) => !taken.includes(icon)) ?? "feather";
}

/**
 * A color for a project about to be made, stepped through the palette by how
 * many projects wear an icon already, from the pale green, so new projects
 * in a row come out in different colors as well as different icons.
 */
export function starterColor(taken: readonly string[]): string {
  const start = PROJECT_COLORS.indexOf(PROJECT_COLOR_HEXES["pale-green"]);
  return (
    PROJECT_COLORS[(start + taken.length) % PROJECT_COLORS.length] ??
    FALLBACK_COLOR
  );
}
