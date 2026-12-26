/** awk's short options that take a value, joined or the next argument. */
const SHORT_VALUE = "FfvEeil";

/** Its short options whose value can only be joined (`-oprof.out`). */
const SHORT_JOINED = "DLdop";

/** awk's long options that take a value, joined by `=` or the next argument. */
const LONG_VALUE: Record<string, string> = {
  "--assign": "v",
  "--exec": "E",
  "--field-separator": "F",
  "--file": "f",
  "--include": "i",
  "--load": "l",
  "--source": "e",
};

/** The options whose value names a file awk writes, `--profile=FILE` among them. */
const LONG_WRITES = /^--(?:dump-variables|pretty-print|profile)=(.+)$/s;

/** The options that carry the program, so the first operand is a file. */
const CARRIES_PROGRAM = "fEe";

/** An operand that sets a variable (`OFS=,`) rather than naming a file. */
const ASSIGNMENT = /^[A-Za-z_]\w*=/;

/** What an awk command line reads and writes, going by its arguments. */
function awkFiles(args: string[]): { reads: string[]; writes: string[] } {
  const reads: string[] = [];
  const writes: string[] = [];
  const taken: string[] = [];
  let index = 0;
  const take = (option: string, joined: string | undefined) => {
    const value = joined ?? args[++index];
    taken.push(option);
    // `-i` finds a library by name on awk's own path, so only one with a
    // folder in it is a file here.
    if (
      value !== undefined &&
      ("fE".includes(option) || (option === "i" && value.includes("/")))
    ) {
      reads.push(value);
    }
  };
  // Options end at the first operand, and `-E FILE` ends them too.
  for (; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--") {
      index++;
      break;
    }
    if (!/^-./.test(arg)) {
      break;
    }
    if (arg.startsWith("--")) {
      const written = LONG_WRITES.exec(arg)?.[1];
      if (written !== undefined) {
        writes.push(written);
      }
      const [, name = "", joined] = /^(--[^=]+)(?:=(.*))?$/s.exec(arg) ?? [];
      const option = LONG_VALUE[name];
      if (option !== undefined) {
        take(option, joined);
        if (option === "E") {
          index++;
          break;
        }
      }
      continue;
    }
    const at = arg
      .split("")
      .findIndex(
        (flag, i) => i > 0 && (SHORT_VALUE + SHORT_JOINED).includes(flag),
      );
    if (at === -1) {
      continue;
    }
    const option = arg.charAt(at);
    const joined = arg.slice(at + 1) || undefined;
    if (SHORT_VALUE.includes(option)) {
      take(option, joined);
      if (option === "E") {
        index++;
        break;
      }
    } else if (joined !== undefined && "dop".includes(option)) {
      writes.push(joined);
    }
  }
  const hasProgram = taken.some((option) => CARRIES_PROGRAM.includes(option));
  const operands = args.slice(hasProgram ? index : index + 1);
  return {
    reads: [...reads, ...operands.filter((arg) => !ASSIGNMENT.test(arg))],
    writes,
  };
}

/**
 * The files an awk command line reads: its program files and its inputs. The
 * program itself is often what looks like a path (`/tmp/`), and an operand
 * like `OFS=,` sets a variable. What the program opens for itself is the
 * sandbox's to allow.
 */
export function awkReads(args: string[]): string[] {
  return awkFiles(args).reads;
}

/** The files awk's own options write (`-oFILE`, `--profile=FILE`). */
export function awkWrites(args: string[]): string[] {
  return awkFiles(args).writes;
}

/**
 * awk's arguments as the program gets them. On Windows it would otherwise
 * drop the CR of each line it reads and add one to each it prints; as bytes,
 * a file reads the same there as everywhere else.
 */
export function awkProgramArgs(
  args: string[],
  platform: NodeJS.Platform = process.platform,
): string[] {
  return platform === "win32" ? ["-v", "BINMODE=3", ...args] : args;
}

/** The file awk's program could not write (`print > "out"`), by its message. */
export function awkUnwritten(
  _args: string[],
  stderr: string,
): string | undefined {
  // oxlint-disable-next-line studio/no-word-matching -- gawk's own message, in English whatever the locale since the build has no translations; its exit status is 2 for every fatal error
  return /fatal: cannot redirect to `(.+)': [^\n']+$/ms.exec(stderr)?.[1];
}
