// The app's own program, which the workspace runs as Node (beside
// `ELECTRON_RUN_AS_NODE`) for the shell's `node`, pnpm, local app servers and
// the browser plugin, and names in the sandbox and permission rules. The one
// place in the package that reads `process.execPath`
// (`app-exec-path.test.ts` holds the rest of the package to that).

let given: string | undefined;

/**
 * The app's own program: what main passed in (`setAppExecPath`), else this
 * process's `process.execPath`. An Electron utility process runs Electron's
 * helper program, whose path is not the app's, so the workspace's host is
 * given main's at its start; in main, a test or a script, this process's own
 * is the app's.
 */
export function appExecPath(): string {
  return given ?? process.execPath;
}

export function setAppExecPath(value: string): void {
  given = value;
}
