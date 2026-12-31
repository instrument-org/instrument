import { parseArgs, type ParseArgsConfig } from "node:util";

/**
 * `parseArgs` over what a script was run with. `--help` prints `usage` and
 * exits 0; an argument the script does not take prints which one, with
 * `usage`, and exits 1. The `--` a caller puts after a pnpm script's name
 * reaches the script, and is passed over so the options behind it still are
 * options.
 */
export function parseScriptArgs<T extends ParseArgsConfig>(
  usage: string,
  config: T,
): ReturnType<typeof parseArgs<T>> {
  const given = process.argv.slice(2);
  const args = given[0] === "--" ? given.slice(1) : given;
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(`${usage}\n`);
    process.exit(0);
  }
  try {
    return parseArgs<T>({ ...config, args });
  } catch (error) {
    refuseArgs(error instanceof Error ? error.message : String(error), usage);
  }
}

/** Ends a script that was run wrongly, with what was wrong and how to run it. */
export function refuseArgs(message: string, usage: string): never {
  process.stderr.write(`${message}\n\n${usage}\n`);
  process.exit(1);
}
