import { nativeTheme, systemPreferences } from "electron";

/**
 * What macOS restyles every app's icon by, as one string to compare: the
 * icon style in System Settings › Appearance, its tint, the accent color an
 * automatic tint takes, and, for a style that follows it, dark mode.
 * Undefined off macOS.
 */
export function macIconStyle(): string | undefined {
  if (process.platform !== "darwin") {
    return undefined;
  }
  const setting = (key: string) =>
    systemPreferences.getUserDefault(key, "string");
  const theme = setting("AppleIconAppearanceTheme");
  return [
    theme,
    setting("AppleIconAppearanceTintColor"),
    setting("AppleIconAppearanceCustomTintColor"),
    theme.startsWith("Tinted") ? setting("AppleAccentColor") : "",
    theme.endsWith("Automatic") && nativeTheme.shouldUseDarkColors
      ? "dark"
      : "",
  ].join("|");
}
