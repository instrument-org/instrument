/**
 * The schemes of a link that opens a page of the system's own settings:
 * a System Settings pane on a Mac
 * (`x-apple.systempreferences:com.apple.Date-Time-Settings.extension`), a
 * Settings page on Windows (`ms-settings:dateandtime`). An agent that cannot
 * make a change only an administrator can (the time zone, sharing, a
 * network) gives the person one of these to make it themselves.
 *
 * Linux has none: each desktop opens its settings by a command of its own
 * (`gnome-control-center datetime`, `systemsettings kcm_clock`), never a URL.
 */
export const SETTINGS_LINK_SCHEMES = {
  darwin: "x-apple.systempreferences:",
  win32: "ms-settings:",
} as const;

/**
 * The scheme of a settings link on a Node or Electron platform, with its
 * colon as `URL.protocol` writes it, or undefined where there is none.
 */
export function settingsLinkSchemeOf(platform: string): string | undefined {
  return platform === "darwin" || platform === "win32"
    ? SETTINGS_LINK_SCHEMES[platform]
    : undefined;
}

/**
 * The platform whose settings a link opens, read from its scheme, or
 * undefined for an address that is no settings link. A reply written on one
 * computer reads the same on another; whether this computer opens it is
 * `openExternal`'s to decide.
 */
export function settingsLinkPlatform(
  href: string,
): keyof typeof SETTINGS_LINK_SCHEMES | undefined {
  const scheme = URL.parse(href)?.protocol.toLowerCase();
  if (scheme === SETTINGS_LINK_SCHEMES.darwin) {
    return "darwin";
  }
  return scheme === SETTINGS_LINK_SCHEMES.win32 ? "win32" : undefined;
}

/** Whether an address is a settings link on any system. */
export function isSettingsLink(href: string): boolean {
  return settingsLinkPlatform(href) !== undefined;
}
