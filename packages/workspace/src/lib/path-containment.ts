/**
 * Is one path at or inside another, and what is the remainder.
 *
 * Written once because the spelling has two ways to be wrong and neither
 * announces itself. Compare with `startsWith` alone and the root itself stops
 * matching, or with no trailing slash and `/notes-old` matches `/notes`. What
 * follows the root is the remainder, whose leading slash one caller keeps to
 * build a URL and another drops to build a folder-relative path -- an
 * off-by-one that reads as a typo either way round.
 *
 * The root is usually a folder the chat reaches, but the private dir inside
 * the chat's folder is asked about the same way, so this takes any prefix.
 *
 * It compares spelling and nothing else (`shellPathWithin` in `host-path.ts`
 * takes an accented name's two spellings as one). Callers that accept a path
 * from the agent normalize it first (`normalizePath`, or the shell's own
 * `resolvePath`), since `/a/../a` is contained and does not look it.
 *
 * A dependency-free leaf, so the renderer can ask this of a path it is about
 * to draw without the bash sandbox coming with them.
 */

/**
 * Path of `path` within `root`, or null when it is outside.
 *
 * Mirrors just-bash `MountableFs` routing: the root itself yields "/" and
 * anything inside yields the remainder including its leading slash.
 */
export function relativeWithin(root: string, path: string): null | string {
  if (path === root) {
    return "/";
  }
  if (path.startsWith(`${root}/`)) {
    return path.slice(root.length);
  }
  return null;
}
