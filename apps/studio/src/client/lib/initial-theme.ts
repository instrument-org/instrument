// The theme class lands twice. The preload puts it on <html> before the
// document is parsed, from the preference the main process holds, which is what
// keeps the render-blocking stylesheet from painting a light background on a
// dark-mode launch. ThemeProvider then applies it again from its own
// preferences query, and on every change after that. Both go through here.
//
// Each tab's router has a ThemeProvider of its own, so this runs as every tab
// is drawn. It leaves a class that is already right untouched: taking `dark`
// off the root and putting it back has the browser work out the style of the
// whole window again.

type Theme = "dark" | "light" | "system";

export function applyThemeClass(theme: Theme) {
  const root = window.document.documentElement;
  const resolved = resolveTheme(theme);
  root.classList.toggle("dark", resolved === "dark");
  root.classList.toggle("light", resolved === "light");
}

function resolveTheme(theme: Theme): "dark" | "light" {
  if (theme === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return theme;
}
