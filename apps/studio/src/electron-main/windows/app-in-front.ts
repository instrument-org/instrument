import { logger } from "@/electron-main/lib/electron-logger";
import { runProgram } from "@instrument-org/workspace/program-runner";
import { BrowserWindow, powerMonitor } from "electron";

import { windowsPowerShell } from "../lib/windows-system-program";
import { foregroundProcessIdFromUser32 } from "./windows-foreground";

const LOOKUP_TIMEOUT_MS = 5000;

// The process owning the window Windows has in front. Compiling the two
// imports is most of PowerShell's ~350 ms here.
const FOREGROUND_PROCESS_SCRIPT = `
Add-Type -Namespace Instrument -Name Foreground -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);'
$owner = [uint32]0
[void][Instrument.Foreground]::GetWindowThreadProcessId([Instrument.Foreground]::GetForegroundWindow(), [ref]$owner)
$owner
`;

/**
 * Whether the app is in front of the person, from what Electron says and,
 * where it was asked, what the OS says.
 *
 * Electron's focus only ever errs toward focused: on Windows, a window that
 * asked to come forward while another app held the foreground is refused
 * the foreground but still made its thread's active window, so Electron,
 * and the page's `document.hasFocus()`, call it focused until it is brought
 * forward and left. An OS answer naming another process outranks it.
 * Without one (not asked, or the lookup failed), Electron's stands. A locked
 * screen hides every window, and Electron's focus outlasts the lock, so a
 * locked screen is never the app in front.
 */
export function readsAsInFront({
  electronFocused,
  foregroundProcessId,
  isLocked,
  ownProcessId,
}: {
  electronFocused: boolean;
  foregroundProcessId: number | undefined;
  isLocked: boolean;
  ownProcessId: number;
}) {
  if (!electronFocused || isLocked) {
    return false;
  }
  return (
    foregroundProcessId === undefined || foregroundProcessId === ownProcessId
  );
}

/**
 * Whether the person has one of the app's windows in front of them. On
 * Windows this asks the OS, through user32 (PowerShell where user32 could
 * not be loaded), but only when
 * Electron says a window has focus, since its "not focused" is right.
 * A window the main process puts up, the app's own and a native dialog
 * alike, belongs to this process.
 */
export async function isAppInFront(): Promise<boolean> {
  const isLocked = powerMonitor.getSystemIdleState(1) === "locked";
  const electronFocused =
    !isLocked && BrowserWindow.getFocusedWindow() !== null;
  const foregroundProcessId =
    electronFocused && process.platform === "win32"
      ? await windowsForegroundProcessId()
      : undefined;
  return readsAsInFront({
    electronFocused,
    foregroundProcessId,
    isLocked,
    ownProcessId: process.pid,
  });
}

// Why user32 could not be read, once it failed; PowerShell answers from then on.
let user32Failure: unknown;

async function windowsForegroundProcessId(): Promise<number | undefined> {
  if (user32Failure === undefined) {
    try {
      return foregroundProcessIdFromUser32();
    } catch (error) {
      user32Failure = error;
      logger.warn(
        "Could not read the foreground window from user32; asking PowerShell",
        error,
      );
    }
  }
  return foregroundProcessIdFromPowerShell();
}

// Started from the program runner's thread: starting PowerShell from main
// held it about a second, which froze typing as each chat finished.
async function foregroundProcessIdFromPowerShell(): Promise<
  number | undefined
> {
  const result = await runProgram({
    args: [
      "-NoProfile",
      "-NonInteractive",
      // Encoded, so the script's double quotes reach PowerShell intact.
      "-EncodedCommand",
      Buffer.from(FOREGROUND_PROCESS_SCRIPT, "utf16le").toString("base64"),
    ],
    env: process.env,
    file: windowsPowerShell(),
    timeoutMs: LOOKUP_TIMEOUT_MS,
  });
  if (result.exitCode !== 0) {
    logger.warn(
      "Could not ask Windows which app is in front",
      result.shortMessage ?? result.all,
    );
    return undefined;
  }
  const owner = Number.parseInt(result.stdout.trim(), 10);
  // 0, no window in front at all (a locked screen), is not this app.
  return Number.isInteger(owner) ? owner : undefined;
}
