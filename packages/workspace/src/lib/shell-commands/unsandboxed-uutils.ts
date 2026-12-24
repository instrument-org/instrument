/**
 * Which calls of the bundled uutils, and of sed, may run without the OS
 * sandbox.
 *
 * Starting a program under Seatbelt, bubblewrap or MXC costs from a few
 * milliseconds to over a hundred, and a loop of `head -1 "$f"` or a pipeline
 * ending in `| head` pays it for every program it starts. A uutils program
 * given no path can reach the disk only through its environment, its own
 * files, or an option that names a file, so a call whose options are all on
 * the reviewed list below and that names no file needs no sandbox (tier A).
 * A call that names exactly one file can have the shell open that file,
 * after checking it, and hand the program the open file as its stdin, so the
 * program still opens nothing (tier B). Everything else runs sandboxed as
 * before.
 *
 * The rules are a closed list read against the sources of the release in
 * `REVIEWED`. clap, which parses every one of these programs' arguments,
 * takes any unambiguous prefix of a long option (`--files0` is
 * `--files0-from`), so only the exact spellings here are accepted, and
 * anything else goes to the sandbox.
 */

import { sedScriptOnlyEditsText } from "./unsandboxed-sed";

/** How an option takes its value. */
type Takes =
  /** No value: `-c`, `--count`. */
  | "nothing"
  /** The rest of the short cluster or the next argument; `--long=v` or `--long v`. */
  | "value"
  /** Only joined with `=` (`--color=never`); never the next argument. */
  | "joined"
  /**
   * Joined, or else the next argument when that does not start with `-`
   * (clap's optional value without `require_equals`). A call that leaves
   * the next argument to clap's guess is sandboxed.
   */
  | "maybeNext";

interface UutilsOption {
  /** What `notInB`, `oneOf` and `switches` name it by. */
  id: string;
  long: readonly string[];
  short: string;
  takes: Takes;
}

/** What a command's positional arguments are. */
type Positionals =
  /** Each one a file the program opens (`-` is stdin). */
  | "files"
  /** grep's and sed's: the pattern or script, then files. */
  | "patternThenFiles"
  /** Never paths: numbers, words. */
  | "values"
  /** date's: each one a `+FORMAT`. */
  | "formats"
  /** Any positional at all sends the call to the sandbox. */
  | "none";

/** How a tier B call's output is made the same as with the file named. */
export type TierBFixup =
  /** Nothing the program prints names its input. */
  | "asStdin"
  /** grep names its input by `--label`: `-H`, `-l`, "Binary file x matches". */
  | "grepLabel"
  /** wc with one count prints ` <name>` after it for a file, nothing for stdin. */
  | "wcAppendName";

interface UutilsRule {
  /**
   * Every option the program has is harmless with any value: none names a
   * path, so the call needs no parsing beyond its positionals.
   */
  anyOption?: true;
  /** `-NUM` as the first argument: head's and tail's obsolete count. */
  leadingCount?: true;
  /**
   * First arguments the program reads as an obsolete form of its own, where
   * the options below would read something else.
   */
  leadingObsolete?: readonly string[];
  /** Options that rule out tier B, because they print the input's name. */
  notInB?: readonly string[];
  /** Tier B only with exactly one of these (wc's counts). */
  oneOf?: readonly string[];
  options: readonly UutilsOption[];
  positionals: Positionals;
  /**
   * What the program runs, for one that takes a script: the values of an
   * option or else the first positional, each of which `accepts` has to
   * allow.
   */
  script?: { accepts: (script: string) => boolean; option: string };
  /** Options that change what the positionals are (`grep -e`, `shuf -e`). */
  switches?: readonly { ids: readonly string[]; positionals: Positionals }[];
  tierB?: TierBFixup;
}

/** An option with a short letter (or none, `""`) and its long spellings. */
function opt(
  short: string,
  long: string | readonly string[],
  takes: Takes = "nothing",
): UutilsOption {
  const longs = typeof long === "string" ? [long] : long;
  return { id: longs[0] ?? short, long: longs, short, takes };
}

const SUM_OPTIONS = [opt("b", "binary"), opt("t", "text")];

const BASE_OPTIONS = [
  opt("d", "decode"),
  opt("D", []),
  opt("i", "ignore-garbage"),
  opt("w", "wrap", "value"),
];

const HEAD_TAIL: UutilsRule = {
  leadingCount: true,
  notInB: ["verbose"],
  options: [
    opt("c", "bytes", "value"),
    opt("n", "lines", "value"),
    opt("q", ["quiet", "silent"]),
    opt("v", "verbose"),
    opt("z", "zero-terminated"),
  ],
  positionals: "files",
  tierB: "asStdin",
};

const SED: UutilsRule = {
  options: [
    opt("n", ["quiet", "silent"]),
    opt("E", "regexp-extended"),
    opt("r", []),
    opt("s", "separate"),
    opt("z", ["null-data", "zero-terminated"]),
    opt("e", "expression", "value"),
  ],
  positionals: "patternThenFiles",
  script: { accepts: sedScriptOnlyEditsText, option: "expression" },
  switches: [{ ids: ["expression"], positionals: "files" }],
  tierB: "asStdin",
};

const ANY_VALUES: UutilsRule = {
  anyOption: true,
  options: [],
  positionals: "values",
};

/**
 * The reviewed rules, by command name. A command not here always runs
 * sandboxed: `cmp`, `comm`, `join`, `tsort` and `pr` take two files or print
 * the name; `dd`, `stat`, `realpath`, `readlink` and `df` reach paths
 * through operands or metadata; `split` writes files; `find`, `xargs` walk
 * and start programs; `paste`, `nl`, `fold`, `tac`, `expand` and `unexpand`
 * have not been read against the sources yet.
 */
export const UNSANDBOXED_RULES: Readonly<Record<string, UutilsRule>> = {
  arch: ANY_VALUES,
  b2sum: { options: SUM_OPTIONS, positionals: "none" },
  base32: { options: BASE_OPTIONS, positionals: "files", tierB: "asStdin" },
  // base32's parser and reader (base_common) with another alphabet.
  base64: { options: BASE_OPTIONS, positionals: "files", tierB: "asStdin" },
  // Takes its operands apart as strings and opens nothing.
  basename: ANY_VALUES,
  basenc: {
    options: [
      ...BASE_OPTIONS,
      ...[
        "base64",
        "base64url",
        "base32",
        "base32hex",
        "base16",
        "base2lsbf",
        "base2msbf",
        "z85",
        "base58",
      ].map((name) => opt("", name)),
    ],
    positionals: "files",
    tierB: "asStdin",
  },
  // cksum names each file it reads, and its options pick algorithms whose
  // output differs; with none it hashes stdin.
  cksum: { options: [], positionals: "none" },
  cut: {
    options: [
      opt("b", "bytes", "value"),
      opt("c", "characters", "value"),
      opt("d", "delimiter", "value"),
      opt("f", "fields", "value"),
      opt("n", []),
      opt("s", "only-delimited"),
      opt("z", "zero-terminated"),
      opt("", "complement"),
      opt("", "output-delimiter", "value"),
    ],
    positionals: "files",
    tierB: "asStdin",
  },
  // Takes its operands apart as strings and opens nothing.
  dirname: ANY_VALUES,
  // `-f`/`--file` and `-r`/`--reference` read a file and `-s` sets the
  // clock; a positional that is not `+FORMAT` is a date to set.
  date: {
    options: [
      opt("d", "date", "value"),
      opt("I", "iso-8601", "maybeNext"),
      opt("R", ["rfc-email", "rfc-2822", "rfc-822"]),
      opt("u", ["universal", "utc", "uct"]),
      opt("", "rfc-3339", "value"),
    ],
    positionals: "formats",
  },
  factor: ANY_VALUES,
  fmt: {
    options: [
      opt("c", "crown-margin"),
      opt("t", "tagged-paragraph"),
      opt("s", "split-only"),
      opt("u", "uniform-spacing"),
      opt("w", "width", "value"),
      opt("g", "goal", "value"),
    ],
    positionals: "files",
    tierB: "asStdin",
  },
  grep: {
    // -T pads line numbers to the file's size for a file and to a fixed
    // width for stdin.
    notInB: ["initial-tab"],
    options: [
      opt("E", "extended-regexp"),
      opt("F", "fixed-strings"),
      opt("G", "basic-regexp"),
      opt("P", "perl-regexp"),
      opt("i", "ignore-case"),
      opt("y", []),
      opt("", "no-ignore-case"),
      opt("w", "word-regexp"),
      opt("x", "line-regexp"),
      opt("z", "null-data"),
      opt("s", "no-messages"),
      opt("v", "invert-match"),
      opt("b", "byte-offset"),
      opt("n", "line-number"),
      opt("", "line-buffered"),
      opt("H", "with-filename"),
      opt("h", "no-filename"),
      opt("o", "only-matching"),
      opt("q", ["quiet", "silent"]),
      opt("a", "text"),
      opt("I", []),
      opt("l", "files-with-matches"),
      opt("L", "files-without-match"),
      opt("c", "count"),
      opt("T", "initial-tab"),
      opt("Z", "null"),
      opt("U", "binary"),
      opt("", "no-group-separator"),
      opt("m", "max-count", "value"),
      opt("A", "after-context", "value"),
      opt("B", "before-context", "value"),
      opt("C", "context", "value"),
      opt("", "group-separator", "value"),
      opt("", "binary-files", "value"),
      opt("e", "regexp", "value"),
      opt("", ["color", "color"], "joined"),
    ],
    positionals: "patternThenFiles",
    // With -e every positional is a file, which tier B would need the
    // pattern positional to tell apart.
    switches: [{ ids: ["regexp"], positionals: "none" }],
    tierB: "grepLabel",
  },
  head: HEAD_TAIL,
  // `id USER` reads the user database, as it does sandboxed, but stays
  // there with the rest of what this list leaves out.
  id: { anyOption: true, options: [], positionals: "none" },
  md5sum: { options: SUM_OPTIONS, positionals: "none" },
  nproc: ANY_VALUES,
  numfmt: ANY_VALUES,
  od: {
    options: [
      opt("A", "address-radix", "value"),
      opt("j", "skip-bytes", "value"),
      opt("N", "read-bytes", "value"),
      opt("t", "format", "value"),
      ..."abcdDoILilxhOsXHefF".split("").map((short) => opt(short, [])),
      opt("v", "output-duplicates"),
      opt("", "endian", "value"),
    ],
    positionals: "files",
    tierB: "asStdin",
  },
  seq: ANY_VALUES,
  // The same checksum front end as sha256sum (uu_checksum_common).
  sha1sum: { options: SUM_OPTIONS, positionals: "none" },
  sha224sum: { options: SUM_OPTIONS, positionals: "none" },
  sha256sum: { options: SUM_OPTIONS, positionals: "none" },
  sha384sum: { options: SUM_OPTIONS, positionals: "none" },
  sha512sum: { options: SUM_OPTIONS, positionals: "none" },
  shuf: {
    options: [
      opt("e", "echo"),
      opt("i", "input-range", "value"),
      opt("n", "head-count", "value"),
      opt("r", "repeat"),
      opt("z", "zero-terminated"),
      opt("", "random-seed", "value"),
    ],
    positionals: "files",
    switches: [
      { ids: ["echo"], positionals: "values" },
      { ids: ["input-range"], positionals: "none" },
    ],
    tierB: "asStdin",
  },
  // Past its buffer sort spills to TMPDIR, which the environment pins
  // (unsandboxed-uutils-env.ts).
  sort: {
    options: [
      ...[
        ["b", "ignore-leading-blanks"],
        ["d", "dictionary-order"],
        ["f", "ignore-case"],
        ["g", "general-numeric-sort"],
        ["h", "human-numeric-sort"],
        ["i", "ignore-nonprinting"],
        ["M", "month-sort"],
        ["n", "numeric-sort"],
        ["R", "random-sort"],
        ["r", "reverse"],
        ["s", "stable"],
        ["u", "unique"],
        ["V", "version-sort"],
        ["z", "zero-terminated"],
      ].map(([short = "", long = ""]) => opt(short, long)),
      opt("k", "key", "value"),
      opt("t", "field-separator", "value"),
    ],
    positionals: "files",
    tierB: "asStdin",
  },
  // tail takes `-cf FILE` as the obsolete spelling of following the file,
  // since `f` is no count for `-c`.
  tail: { ...HEAD_TAIL, leadingObsolete: ["-cf"] },
  uname: ANY_VALUES,
  gsed: SED,
  sed: SED,
  // A second operand is the file uniq writes.
  uniq: {
    options: [
      opt("c", "count"),
      opt("d", "repeated"),
      opt("D", "all-repeated", "joined"),
      opt("i", "ignore-case"),
      opt("u", "unique"),
      opt("z", "zero-terminated"),
      opt("f", "skip-fields", "value"),
      opt("s", "skip-chars", "value"),
      opt("w", "check-chars", "value"),
      opt("", "group", "joined"),
    ],
    positionals: "files",
    tierB: "asStdin",
  },
  // With two or more counts the column width comes from the file's size.
  wc: {
    oneOf: ["bytes", "chars", "lines", "max-line-length", "words"],
    options: [
      opt("c", "bytes"),
      opt("m", "chars"),
      opt("l", "lines"),
      opt("L", "max-line-length"),
      opt("w", "words"),
    ],
    positionals: "files",
    tierB: "wcAppendName",
  },
};

/** Where a call runs, and for tier B what the shell hands it. */
export type UnsandboxedTier =
  | { tier: "A" }
  | {
      /** The program's arguments without the file, with any fix-up added. */
      argv: string[];
      fixup: TierBFixup;
      /** The file, as the call names it. */
      operand: string;
      tier: "B";
    }
  | { tier: "sandbox" };

const SANDBOX = { tier: "sandbox" } as const;

/**
 * Where `name` with `argv` (its arguments, without the program name) may
 * run: without the sandbox naming no file (A), without it reading one file
 * the shell opened (B), or sandboxed. Pure: it reads only its arguments.
 */
export function classifyUnsandboxed(
  name: string,
  argv: readonly string[],
): UnsandboxedTier {
  const rule = UNSANDBOXED_RULES[name];
  if (rule === undefined) {
    return SANDBOX;
  }
  const seen = new Set<string>();
  const scripts: string[] = [];
  const positionals: { arg: string; index: number }[] = [];
  let onlyOperands = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    if (onlyOperands || arg === "-" || !arg.startsWith("-")) {
      positionals.push({ arg, index });
      continue;
    }
    if (arg === "--") {
      onlyOperands = true;
      continue;
    }
    if (rule.anyOption) {
      continue;
    }
    if (index === 0 && rule.leadingObsolete?.includes(arg)) {
      return SANDBOX;
    }
    if (index === 0 && rule.leadingCount && /^-\d+$/.test(arg)) {
      continue;
    }
    const step = arg.startsWith("--")
      ? readLong(rule, arg, argv[index + 1])
      : readShortCluster(rule, arg, argv[index + 1]);
    if (step === undefined) {
      return SANDBOX;
    }
    for (const id of step.ids) {
      seen.add(id);
    }
    if (step.ids.at(-1) === rule.script?.option) {
      scripts.push(step.value ?? "");
    }
    index += step.consumed;
  }
  if (rule.anyOption && rule.positionals === "values") {
    return { tier: "A" };
  }
  const kind =
    rule.switches?.find((each) => each.ids.some((id) => seen.has(id)))
      ?.positionals ?? rule.positionals;
  if (rule.script !== undefined) {
    if (kind === "patternThenFiles") {
      scripts.push(...positionals.slice(0, 1).map(({ arg }) => arg));
    }
    if (scripts.length === 0 || !scripts.every(rule.script.accepts)) {
      return SANDBOX;
    }
  }
  switch (kind) {
    case "values":
      return { tier: "A" };
    case "formats":
      return positionals.every(({ arg }) => arg.startsWith("+"))
        ? { tier: "A" }
        : SANDBOX;
    case "none":
      return positionals.length === 0 ? { tier: "A" } : SANDBOX;
    case "files":
    case "patternThenFiles": {
      const files = kind === "files" ? positionals : positionals.slice(1);
      // A leading `+` is an obsolete key or offset to sort, tail and od,
      // read differently by each.
      if (files.some(({ arg }) => arg.startsWith("+"))) {
        return SANDBOX;
      }
      const named = files.filter(({ arg }) => arg !== "-");
      if (named.length === 0) {
        return { tier: "A" };
      }
      const only = named[0];
      if (
        files.length !== 1 ||
        only === undefined ||
        only.arg === "" ||
        rule.tierB === undefined ||
        // wc quotes a name holding a newline.
        (rule.tierB === "wcAppendName" && only.arg.includes("\n")) ||
        rule.notInB?.some((id) => seen.has(id)) === true ||
        (rule.oneOf !== undefined &&
          rule.oneOf.filter((id) => seen.has(id)).length !== 1)
      ) {
        return SANDBOX;
      }
      const rest = argv.filter((_, index) => index !== only.index);
      return {
        argv:
          rule.tierB === "grepLabel" ? [`--label=${only.arg}`, ...rest] : rest,
        fixup: rule.tierB,
        operand: only.arg,
        tier: "B",
      };
    }
  }
}

/** What one option argument named, how many arguments after it it took, and the value of an option that takes one. */
type Step = { consumed: number; ids: string[]; value?: string };

function readLong(
  rule: UutilsRule,
  arg: string,
  next: string | undefined,
): Step | undefined {
  const eq = arg.indexOf("=");
  const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
  const option = rule.options.find((each) => each.long.includes(name));
  if (option === undefined) {
    return undefined;
  }
  const ids = [option.id];
  switch (option.takes) {
    case "nothing":
      return eq === -1 ? { consumed: 0, ids } : undefined;
    case "value":
      if (eq !== -1) {
        return { consumed: 0, ids, value: arg.slice(eq + 1) };
      }
      return next === undefined ? undefined : { consumed: 1, ids, value: next };
    case "joined":
      return { consumed: 0, ids };
    case "maybeNext":
      return eq === -1 && next !== undefined && !next.startsWith("-")
        ? undefined
        : { consumed: 0, ids };
  }
}

/**
 * A cluster of short options the way clap reads one: letters that take no
 * value, until one that takes the rest of the cluster or else the next
 * argument.
 */
function readShortCluster(
  rule: UutilsRule,
  arg: string,
  next: string | undefined,
): Step | undefined {
  const ids: string[] = [];
  for (let at = 1; at < arg.length; at++) {
    const letter = arg.charAt(at);
    const option = rule.options.find((each) => each.short === letter);
    if (option === undefined || letter === "") {
      return undefined;
    }
    ids.push(option.id);
    const last = at === arg.length - 1;
    switch (option.takes) {
      case "nothing":
        continue;
      case "value":
        if (!last) {
          return { consumed: 0, ids, value: arg.slice(at + 1) };
        }
        return next === undefined
          ? undefined
          : { consumed: 1, ids, value: next };
      case "joined":
        if (last) {
          continue;
        }
        return arg.charAt(at + 1) === "=" ? { consumed: 0, ids } : undefined;
      case "maybeNext":
        if (!last) {
          return arg.charAt(at + 1) === "=" ? { consumed: 0, ids } : undefined;
        }
        return next !== undefined && !next.startsWith("-")
          ? undefined
          : { consumed: 0, ids };
    }
  }
  return { consumed: 0, ids };
}

/**
 * The uutils build these rules were read against: the
 * instrument-org/uutils-build release, the upstream versions it was built
 * from, and each target's archive and binaries by sha256. The binaries'
 * hashes are also what a binary is checked against before it runs outside
 * the sandbox (`unsandboxed-uutils-integrity.ts`). A test holds them equal
 * to `apps/studio/scripts/download-uutils.ts`, so a new release fails until
 * the rules are read again against its sources.
 */
export const REVIEWED = {
  release: "2026.12.23",
  targets: {
    "darwin-arm64": {
      archive:
        "f5af2fc040bb3a33375a765278fc00372b03218e89b3d7936412575708022f43",
      files: {
        coreutils:
          "3cf585d5916a2d36683233ccab734686979f586b6a8ed463becd8bcd1f1ff4ab",
        grep: "532b793079ff927fcb6263835acb771c5c4eb49fcb97b894cf3afa2058ae0463",
      },
    },
    "darwin-x64": {
      archive:
        "2acfaf4bdae2fbef0293800366d568a01c269914950da619f9cfe5aa9ab4da9c",
      files: {
        coreutils:
          "4cc25ef5ce9409c419a415ed6bff80fd6df355a5e4029201735e37a110e29843",
        grep: "9a4dd88726fb3aab64797f37042397ad08e34b573ffe48065322ea3e5325487a",
      },
    },
    "linux-arm64": {
      archive:
        "798dd9ce4bb2c0bcbc276c68bd662ea5cffd95fff4cb87d984d9ca905864ff77",
      files: {
        coreutils:
          "16bb0054e1b0dd88b5f320652853295ccbb75bf11a058763e15d50d4aeac310a",
        grep: "fb5db598b6393e6e79c7c6bc449b0e3979a09033f3647c7376d9842b4caf09f1",
      },
    },
    "linux-x64": {
      archive:
        "7e02b763821f791714b1b1f2ffc5a92ab5223eb1f1bf4b6bfa1ad055ca819735",
      files: {
        coreutils:
          "f8c57eaaddaf2074f7f1760b55a215583334255ae794aecc02e4f24072402b10",
        grep: "7e1df6b10aa0dac693cbaae8a1c8d5e2fd7fb413a5d00a666a421523399e9600",
      },
    },
    "win32-arm64": {
      archive:
        "566b0c381f5b8a05f5e4762e72d62e05c0c4f119e85762b442dc553e077e2264",
      files: {
        coreutils:
          "c8503485c4757b86936903a1ca0652b55484101368ac2942b2c0881d69ce78b4",
        grep: "9061410fa172d0bd6fc80f8ba7cf46ca552f2ef46f6e12c2bfff2e97888d244d",
      },
    },
    "win32-x64": {
      archive:
        "44b8e0c6c1c35aae6e105bf551f5e1599c1b411e46df03998c4d54e288ea0055",
      files: {
        coreutils:
          "738c7438342499ee409d6e7b7a6a6e19727695e8a9858dc102bf32e36707fe08",
        grep: "26878f784bfb53175fd182c006a2df644d0dafee852d7c07edd015a7a1dc17e0",
      },
    },
  },
  upstream: {
    coreutils: "0.13.0",
    diffutils: "0.6.0",
    findutils: "0.11.0",
    grep: "0.2.0",
  },
} as const;
