import { execFile } from "node:child_process";
import { promisify } from "node:util";

/** How long one ask of the session bus may take before it counts as no host. */
const ASK_TIMEOUT_MS = 1500;

const WATCHER = "org.kde.StatusNotifierWatcher";
const HOST_REGISTERED = "IsStatusNotifierHostRegistered";

/** Runs a program and answers what it printed; rejects as `execFile` does. */
type Run = (file: string, args: readonly string[]) => Promise<string>;

const run: Run = async (file, args) =>
  (await promisify(execFile)(file, args, { timeout: ASK_TIMEOUT_MS })).stdout;

/**
 * Whether the desktop has something to show a tray icon in. Always off
 * Linux. On Linux, whether a StatusNotifier host is registered with the
 * session's watcher: Electron asks that once, as its Tray is made, and with
 * none falls back to an icon GNOME and Wayland never show, without saying
 * so, so the app asks for itself. Asked with `gdbus`, or `dbus-send` where
 * that is missing; any other failure (no watcher, no bus, a timeout) is no
 * host.
 */
export async function trayHostPresent({
  platform = process.platform,
  runProgram = run,
}: {
  platform?: NodeJS.Platform;
  runProgram?: Run;
} = {}): Promise<boolean> {
  if (platform !== "linux") {
    return true;
  }
  try {
    const said = await runProgram("gdbus", [
      "call",
      "--session",
      "--dest",
      WATCHER,
      "--object-path",
      "/StatusNotifierWatcher",
      "--method",
      "org.freedesktop.DBus.Properties.Get",
      WATCHER,
      HOST_REGISTERED,
    ]);
    return said.includes("true");
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "ENOENT")
    ) {
      return false;
    }
  }
  try {
    const said = await runProgram("dbus-send", [
      "--session",
      "--print-reply",
      "--reply-timeout=1000",
      `--dest=${WATCHER}`,
      "/StatusNotifierWatcher",
      "org.freedesktop.DBus.Properties.Get",
      `string:${WATCHER}`,
      `string:${HOST_REGISTERED}`,
    ]);
    // oxlint-disable-next-line studio/no-word-matching -- dbus-send's --print-reply output, a fixed D-Bus value format with no exit code for the answer
    return said.includes("boolean true");
  } catch {
    return false;
  }
}

/** How often a desktop with no tray host is asked again while the icon waits for one. */
export const TRAY_HOST_POLL_MS = 15_000;

/**
 * Follows whether the desktop has a tray host, for a tray icon that must not
 * be made before there is one: Electron settles at creation on an icon
 * nobody sees and never tries again. Asks at once, and every
 * {@link TRAY_HOST_POLL_MS} while there is none; `onFound` makes the icon
 * each time one is found, so it is the icon's to do nothing when it is up.
 * `check` asks again now, as the last window closes. A host gone later
 * leaves the icon as it is: the system drops it under a lock screen, and
 * Electron takes it back by itself.
 */
export function watchTrayHost({
  isPresent,
  onFound,
  setShowing,
}: {
  isPresent: () => Promise<boolean>;
  onFound: () => void;
  /** Records whether a host was there at the last ask. */
  setShowing: (showing: boolean) => void;
}) {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const check = async (): Promise<boolean> => {
    const present = await isPresent();
    if (stopped) {
      return present;
    }
    setShowing(present);
    clearTimeout(timer);
    timer = undefined;
    if (present) {
      onFound();
    } else {
      timer = setTimeout(() => {
        timer = undefined;
        void check();
      }, TRAY_HOST_POLL_MS);
      timer.unref();
    }
    return present;
  };
  return {
    check,
    stop() {
      stopped = true;
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
