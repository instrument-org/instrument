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

/** Which of an option's values is a file or folder: `--slurpfile name file`. */
const FILE_VALUES: Record<string, number> = {
  "--argfile": 2,
  "--library-path": 1,
  "--rawfile": 2,
  "--slurpfile": 2,
  "-L": 1,
};

/**
 * The files a jq command line reads: its inputs, the files it binds to a
 * variable, the folder it finds modules in, and the one `-f` reads the filter from. The first operand is the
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
      const file = args[index + (FILE_VALUES[arg] ?? args.length)];
      if (file !== undefined) {
        files.push(file);
      }
      index += VALUES[arg] ?? 0;
    }
  }
  return [...files, ...(filterFromFile ? operands : operands.slice(1))];
}
