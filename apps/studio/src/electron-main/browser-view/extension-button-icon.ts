import fs from "node:fs";
import path from "node:path";

/**
 * The picture for an extension's button where the extension keeps one for
 * each kind of toolbar and set the one for the other kind. An extension
 * can't see the toolbar, so it guesses: 1Password starts with its picture
 * for a light toolbar and moves to the dark one only once its own popup has
 * opened and reported a dark browser, which here may be never, since the
 * connect popover opens in the popup's place. On a dark toolbar the light
 * picture's pale plate behind the lock reads as a lock cut off at its
 * edges.
 *
 * Answers the path of the picture for the toolbar the app draws, when
 * `iconPath` names the other and the extension's folder `dir` has both;
 * undefined to draw what the extension set. The two are told apart by
 * 1Password's file names (`light_bg`, `dark_bg`), the only ones known.
 */
export function buttonIconFor(
  dir: string,
  iconPath: string,
  dark: boolean,
): string | undefined {
  const [set, wanted] = dark
    ? ["light_bg", "dark_bg"]
    : ["dark_bg", "light_bg"];
  if (!iconPath.includes(set)) {
    return undefined;
  }
  const other = iconPath.replace(set, wanted);
  const file = path.resolve(dir, `./${other}`);
  return file.startsWith(dir + path.sep) && fs.existsSync(file)
    ? other
    : undefined;
}
