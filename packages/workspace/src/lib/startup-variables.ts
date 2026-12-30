/**
 * The variables that change what a program does as it starts, before any code
 * of its own: the dynamic loader's (`LD_*` on Linux, `DYLD_*` on macOS), and
 * what a shell reads or runs from its environment.
 *
 * A program the sandbox holds may have them, set by the agent's shell. One
 * outside it may not: the sandbox's own launcher, which runs before there is
 * a sandbox, and `agent-browser`, which the folder rules do not hold.
 */
const PREFIXES = ["LD_", "DYLD_", "BASH_FUNC_"];
const NAMES = new Set(["BASH_ENV", "BASHOPTS", "ENV", "PS4", "SHELLOPTS"]);

type Env = Readonly<Record<string, string | undefined>>;

function isStartupVariable(name: string): boolean {
  return NAMES.has(name) || PREFIXES.some((prefix) => name.startsWith(prefix));
}

/** `env` in two: those variables, as `held`, and the rest. */
export function splitStartupVariables(env: Env): {
  held: Record<string, string>;
  rest: Record<string, string | undefined>;
} {
  const held: Record<string, string> = {};
  const rest: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && isStartupVariable(name)) {
      held[name] = value;
    } else {
      rest[name] = value;
    }
  }
  return { held, rest };
}

/**
 * `env` for `agent-browser`, less those variables and Node's own (`NODE_*`),
 * which the app's program reads as it runs the provider plugin. Names compare
 * without case, as Windows does.
 */
export function browserStartEnv(env: Env): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => {
      const spelled = process.platform === "win32" ? name.toUpperCase() : name;
      return !isStartupVariable(spelled) && !spelled.startsWith("NODE_");
    }),
  );
}
