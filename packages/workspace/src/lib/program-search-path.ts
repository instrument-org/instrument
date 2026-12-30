// The PATH the programs the app starts run with, kept as a value rather than
// on this process's environment, so the app's own PATH stays as it was
// launched with and a process started from it inherits only that. The one
// place in the package that reads or writes `process.env.PATH`, beside the
// shell's worker setting its own from each command
// (`program-search-path.test.ts` holds the rest of the package to that).

let given: string | undefined;

/**
 * The PATH a program the app starts runs with: the runtime `bin/`, then the
 * login shell's PATH (or the saved copy or the fallback folders standing in
 * for it), then the PATH the app was launched with. `startLoginShellPath`
 * sets it; in a process that never calls it (a test, a script, the shell's
 * worker) it is this process's own PATH.
 */
export function programSearchPath(): string | undefined {
  return given ?? process.env.PATH;
}

export function setProgramSearchPath(value: string): void {
  given = value;
}

/**
 * The PATH this process was started with, which nothing in it rewrites
 * outside the shell's worker.
 */
export function launchPath(): string | undefined {
  return process.env.PATH;
}

/**
 * This process's environment with {@link programSearchPath} as its PATH,
 * under the name the environment already spells it with (`Path` on Windows).
 */
export function programEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const key =
    Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const value = programSearchPath();
  if (value === undefined) {
    delete env[key];
  } else {
    env[key] = value;
  }
  return env;
}
