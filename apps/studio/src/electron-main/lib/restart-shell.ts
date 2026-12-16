import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

/**
 * On Linux, start the app again, with the arguments it was started with and
 * any `more`, once this process has exited.
 *
 * That is a shell of its own rather than `app.relaunch()`, which starts its
 * helper with no-new-privileges set, inherited by everything the helper
 * starts (electron/electron#41463). Under it a setuid program runs without
 * its privileges: a build whose Chromium sandbox is the setuid
 * `chrome-sandbox` (the tar.gz, and the rpm where unprivileged user
 * namespaces are off) dies at startup, and a Linux package loses the
 * `pkexec` its updates authenticate with. A process Node starts inherits
 * nothing of the kind.
 *
 * It does inherit every file this process holds open without close-on-exec,
 * which Chromium leaves on many (its caches, locks, sockets, the debug
 * port), and would hand them all to the app it starts, a generation more on
 * each restart. Where there is a bash, the shell closes everything above
 * standard error first; `sh` (dash) can only name a file below 10, so
 * without bash they pass through.
 */
export function startAgainWithShell(more: readonly string[] = []) {
  const { args, file } = restartCommand({
    argv: [...process.argv.slice(1), ...more],
    bash: existsSync("/bin/bash"),
    // An AppImage runs from a mount that goes away when it exits, so it
    // starts again from the image.
    executable: process.env.APPIMAGE ?? process.execPath,
    pid: process.pid,
  });
  spawn(file, args, { detached: true, stdio: "ignore" }).unref();
}

/**
 * The shell that waits for `pid` to exit and then becomes `executable` with
 * `argv`. Its one program found by name, `sleep`, is looked for on the
 * system's own PATH (`command -p`), not the app's, whose first folder is the
 * runtime folder's `bin/`; `kill` is the shell's own. The PATH it inherits
 * is left as it is, since the app it starts inherits it in turn.
 */
export function restartCommand({
  argv,
  bash,
  executable,
  pid,
}: {
  argv: readonly string[];
  /** Whether there is a `/bin/bash`, which can close every inherited file. */
  bash: boolean;
  executable: string;
  pid: number;
}): { args: string[]; file: string } {
  const closeInherited = bash
    ? 'for fd in /proc/$$/fd/*; do n=${fd##*/}; [ "$n" -gt 2 ] 2>/dev/null && eval "exec $n>&-" 2>/dev/null; done; '
    : "";
  return {
    args: [
      "-c",
      `${closeInherited}while kill -0 "$0" 2>/dev/null; do command -p sleep 0.1; done; exec "$@"`,
      String(pid),
      executable,
      ...argv,
    ],
    file: bash ? "/bin/bash" : "/bin/sh",
  };
}
