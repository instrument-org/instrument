/** How many arguments each of jq's options takes after itself. */
const VALUES: Record<string, number> = {
  "--arg": 2,
  "--argfile": 2,
  "--argjson": 2,
  "--indent": 1,
  "--library-path": 1,
  "--rawfile": 2,
  "--slurpfile": 2,
  "-L": 1,
};

/** Options whose second value is a file: `--slurpfile name file`. */
const FILE_VALUES = new Set(["--argfile", "--rawfile", "--slurpfile"]);

/**
 * The files a jq command line reads: its inputs, the files it binds to a
 * variable, and the one `-f` reads the filter from. The first operand is the
 * filter otherwise, which is often a path to look at (`..`, `.`), and what
 * follows `--args` or `--jsonargs` is values.
 */
export function jqReads(args: string[]): string[] {
  const files: string[] = [];
  const operands: string[] = [];
  let filterFromFile = false;
  let onlyOperands = false;
  let operandsAreValues = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (onlyOperands || !/^-./.test(arg)) {
      // The filter is read as one even after `--args`.
      if (!operandsAreValues || (operands.length === 0 && !filterFromFile)) {
        operands.push(arg);
      }
    } else if (arg === "--") {
      onlyOperands = true;
    } else if (arg === "--args" || arg === "--jsonargs") {
      operandsAreValues = true;
    } else {
      filterFromFile ||= arg === "--from-file" || /^-[A-Za-z]*f/.test(arg);
      if (FILE_VALUES.has(arg)) {
        const file = args[index + 2];
        if (file !== undefined) {
          files.push(file);
        }
      }
      index += VALUES[arg] ?? 0;
    }
  }
  return [...files, ...(filterFromFile ? operands : operands.slice(1))];
}
