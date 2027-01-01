import { existsSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { app } from "electron";

/**
 * What the app is started with when the system opens it at login, off the
 * Mac: macOS says so itself (`wasOpenedAtLogin`), Windows' Run key and a
 * Linux autostart entry pass this along.
 */
const OPENED_AT_LOGIN_ARG = "--opened-at-login";

/**
 * Where the Linux desktop looks for apps to start at login: the XDG
 * autostart folder, one entry per app, named for this build's flavor so a
 * preview's never replaces the released app's.
 */
function autostartFile() {
  const config =
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  const name = app.getName().toLowerCase().replaceAll(/\s+/g, "-");
  return path.join(config, "autostart", `${name}.desktop`);
}

/**
 * One argument of a desktop entry's `Exec` line, quoted as the spec asks:
 * in double quotes with `"`, `` ` ``, `$` and `\` escaped by a backslash,
 * then every backslash doubled by the value's own string escaping, and `%`
 * doubled, since a lone one starts a field code.
 */
function execArg(arg: string) {
  if (/^[\w./-]+$/.test(arg)) {
    return arg;
  }
  const quoted = arg.replaceAll(/["`$\\]/g, (char) => `\\${char}`);
  return `"${quoted.replaceAll("\\", "\\\\").replaceAll("%", "%%")}"`;
}

/**
 * The autostart entry that starts the app at login on Linux: the AppImage
 * where it runs from one (its mount goes away when it exits), the installed
 * program otherwise.
 */
export function autostartEntry({
  executable,
  name,
}: {
  executable: string;
  name: string;
}): string {
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${name}`,
    `Exec=${[executable, OPENED_AT_LOGIN_ARG].map(execArg).join(" ")}`,
    "X-GNOME-Autostart-enabled=true",
    "",
  ].join("\n");
}

/** Writes the autostart entry whole, so the desktop never reads half of one. */
async function writeAutostartEntry() {
  const file = autostartFile();
  const partial = `${file}.${process.pid.toString()}.partial`;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    partial,
    autostartEntry({
      executable: process.env.APPIMAGE ?? process.execPath,
      name: app.getName(),
    }),
  );
  await rename(partial, file);
}

/** Whether the system opens the app when the person logs in. */
export function opensAtLogin(): boolean {
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- Node's platform list, and all but macOS and Windows go by the XDG autostart entry
  switch (process.platform) {
    case "darwin": {
      return app.getLoginItemSettings().openAtLogin;
    }
    case "win32": {
      // An app turned off in Task Manager or Windows' Startup settings keeps
      // its entry, which is all `openAtLogin` says.
      const { executableWillLaunchAtLogin, openAtLogin } =
        app.getLoginItemSettings({ args: [OPENED_AT_LOGIN_ARG] });
      return openAtLogin && executableWillLaunchAtLogin;
    }
    default: {
      return existsSync(autostartFile());
    }
  }
}

/** Has the system open the app when the person logs in, or stop doing so. */
export async function setOpensAtLogin(open: boolean) {
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- Node's platform list, and all but macOS and Windows go by the XDG autostart entry
  switch (process.platform) {
    case "darwin": {
      app.setLoginItemSettings({ openAtLogin: open });
      return;
    }
    case "win32": {
      app.setLoginItemSettings({
        args: [OPENED_AT_LOGIN_ARG],
        openAtLogin: open,
      });
      return;
    }
    default: {
      await (open
        ? writeAutostartEntry()
        : rm(autostartFile(), { force: true }));
    }
  }
}

/**
 * Brings a Linux autostart entry up to the program this launch runs from,
 * which an AppImage's update can move to a new name. Elsewhere the system
 * keeps the app's own place.
 */
export async function keepAutostartCurrent() {
  if (process.platform === "linux" && existsSync(autostartFile())) {
    await writeAutostartEntry();
  }
}

/** Whether the system opened this launch at login, rather than the person. */
export function wasOpenedAtLogin(): boolean {
  return process.platform === "darwin"
    ? app.getLoginItemSettings().wasOpenedAtLogin
    : process.argv.includes(OPENED_AT_LOGIN_ARG);
}
