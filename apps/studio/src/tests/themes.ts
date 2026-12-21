import { applyThemeClass } from "@/client/lib/initial-theme";
import { it } from "vitest";

const THEMES = ["light", "dark"] as const;

/**
 * `it`, once in each theme: the test's name ends "in light" or "in dark", and
 * the body runs with that theme on the root and is handed its name.
 *
 * The theme goes on through `applyThemeClass`, the app's own way of setting
 * one, so the root carries the class the app gives it (`dark` or `light`) and
 * the stylesheet's `color-scheme` follows from that. The root's classes are put
 * back afterward, pass or fail.
 *
 * A component under a `ThemeProvider` applies the provider's theme over this
 * one as it mounts, so give it `defaultTheme={theme}`.
 */
export function itInEachTheme(
  name: string,
  body: (theme: (typeof THEMES)[number]) => Promise<void> | void,
) {
  // oxlint-disable-next-line vitest/expect-expect -- the assertions are in `body`
  it.each(THEMES)(`${name} in %s`, async (theme) => {
    const root = document.documentElement;
    const classes = root.className;
    applyThemeClass(theme);
    try {
      await body(theme);
    } finally {
      root.className = classes;
    }
  });
}
