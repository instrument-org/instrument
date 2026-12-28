/** sed's long options; the ones naming a letter take a value, as that letter does. */
const LONG: Record<string, string> = {
  "--binary": "",
  "--debug": "",
  "--expression": "e",
  "--file": "f",
  "--follow-symlinks": "",
  "--help": "",
  "--in-place": "i",
  "--line-length": "l",
  "--null-data": "",
  "--posix": "",
  "--quiet": "",
  "--regexp-extended": "",
  "--sandbox": "",
  "--separate": "",
  "--silent": "",
  "--unbuffered": "",
  "--version": "",
  "--zero-terminated": "",
};

/** The option an argument spells, which sed takes shortened too (`--expr`). */
function longOption(name: string): string {
  const starting = Object.keys(LONG).filter((each) => each.startsWith(name));
  const only = starting.length === 1 ? starting[0] : undefined;
  return LONG[name] ?? LONG[only ?? ""] ?? "";
}

interface SedCall {
  /** Where its input files are among the arguments. */
  files: number[];
  /** It edits its files where they are. */
  inPlace: boolean;
  /** Where each `-i` that ends its argument is, so the next one is no suffix to GNU sed. */
  bareInPlace: number[];
  /** The files its script is in (`-f`). */
  scripts: string[];
  /** What the copy it keeps of each file is named (`-i.bak`). */
  suffix: string;
}

/** Reads a sed command line as GNU sed does, its options anywhere before `--`. */
function sedCall(args: string[]): SedCall {
  const call: SedCall = {
    bareInPlace: [],
    files: [],
    inPlace: false,
    scripts: [],
    suffix: "",
  };
  const given = { script: false };
  const operands: number[] = [];
  const option = (letter: string, joined: string | undefined, at: number) => {
    if (letter === "i") {
      call.inPlace = true;
      call.suffix = joined ?? "";
      if (joined === undefined) {
        call.bareInPlace.push(at);
      }
      return at;
    }
    const value = joined ?? args[at + 1];
    given.script ||= letter !== "l";
    if (letter === "f" && value !== undefined) {
      call.scripts.push(value);
    }
    return joined === undefined ? at + 1 : at;
  };
  for (let at = 0; at < args.length; at++) {
    const arg = args[at] ?? "";
    if (arg === "--") {
      operands.push(...args.map((_, index) => index).slice(at + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const [, name = "", joined] = /^(--[^=]+)(?:=(.*))?$/s.exec(arg) ?? [];
      const letter = longOption(name);
      at = letter === "" ? at : option(letter, joined, at);
    } else if (/^-./.test(arg)) {
      const flag = arg.slice(1).search(/[efil]/) + 1;
      if (flag > 0) {
        at = option(arg.charAt(flag), arg.slice(flag + 1) || undefined, at);
      }
    } else {
      operands.push(at);
    }
  }
  call.files = operands.slice(given.script ? 0 : 1);
  return call;
}

/**
 * The arguments with macOS's `-i ''` and `-i .bak`, where the suffix is an
 * argument of its own, as GNU sed spells them. GNU sed would take the suffix
 * for its script, and no script is empty or starts with a dot.
 */
export function gnuSedArgs(args: string[]): string[] {
  const { bareInPlace } = sedCall(args);
  // One at a time: with the first joined, what follows reads differently.
  const at = bareInPlace.find((index) =>
    /^(?:\.\w+)?$/.test(args[index + 1] ?? "none"),
  );
  if (at === undefined) {
    return args;
  }
  const suffix = args[at + 1] ?? "";
  const joined = args[at]?.startsWith("--") && suffix ? `=${suffix}` : suffix;
  return args.toSpliced(at, 2, `${args[at] ?? ""}${joined}`);
}

const filesOf = (args: string[]) =>
  sedCall(args).files.map((at) => args[at] ?? "");

/**
 * The files a sed command line reads: its inputs and its script files. The
 * script itself is often what looks like a path (`/tmp/d`). What the script
 * opens for itself is the sandbox's to allow.
 */
export function sedReads(args: string[]): string[] {
  return [...sedCall(args).scripts, ...filesOf(args)];
}

/** The files `sed -i` writes. */
export function sedWrites(args: string[]): string[] {
  return sedCall(args).inPlace ? filesOf(args) : [];
}

/** Where the files `sed -i` edits are among its arguments, and the suffix of what it keeps of them. */
export function sedEdits(
  args: string[],
): { files: number[]; suffix: string } | undefined {
  const { files, inPlace, suffix } = sedCall(args);
  return inPlace ? { files, suffix } : undefined;
}

/**
 * sed's arguments as the program gets them. On Windows it would otherwise
 * drop the CR of each line it reads and add one to each it prints.
 */
export function sedProgramArgs(
  args: string[],
  platform: NodeJS.Platform = process.platform,
): string[] {
  return platform === "win32" ? ["-b", ...args] : args;
}

/** The file sed's script could not write (`w out.txt`), by its message. */
export function sedUnwritten(
  args: string[],
  stderr: string,
): string | undefined {
  // oxlint-disable-next-line studio/no-word-matching -- GNU sed's own message, in English whatever the locale since the build has no translations; its exit status is 4 for every failed read and write
  const file = /couldn't open file (.+): [^\n:]+$/ms.exec(stderr)?.[1];
  return file !== undefined && sedCall(args).scripts.includes(file)
    ? undefined
    : file;
}
