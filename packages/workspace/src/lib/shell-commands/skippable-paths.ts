/**
 * Where in a search's arguments are paths it can go without when one of them
 * is refused: the bare words at the end of the line, past the first, which may
 * be the pattern or a flag's value. A line that mixes its flags in after its
 * paths offers none, and is refused whole. This needs no table of the flags
 * that take a value, since none can sit inside that run. `firstIsPath` says,
 * from the flag before that first word, where it can be neither: it is then a
 * path like the rest.
 */
export function skippablePaths(
  args: readonly string[],
  firstIsPath: (before: string) => boolean = () => false,
): Set<number> {
  let first = args.length;
  while (first > 0 && !(args[first - 1] ?? "").startsWith("-")) {
    first -= 1;
  }
  const skippable = new Set<number>();
  const from = firstIsPath(args[first - 1] ?? "") ? first : first + 1;
  for (let at = from; at < args.length; at += 1) {
    skippable.add(at);
  }
  return skippable;
}

/**
 * Where in a `grep`'s arguments are the files it opens: the words past its
 * pattern, all of them where an option gives the pattern, and what `-f` names.
 */
export function grepPaths(args: readonly string[]): Set<number> {
  const patternInOption = args.some((arg) =>
    /^(?:-[A-Za-z]*[ef]|--(?:regexp|file)(?:=|$))/.test(arg),
  );
  const skippable = skippablePaths(args);
  const paths = new Set<number>();
  for (const [at, arg] of args.entries()) {
    const before = args[at - 1] ?? "";
    if (arg.startsWith("-") || /^(?:-[A-Za-z]*e|--regexp)$/.test(before)) {
      continue;
    }
    if (
      patternInOption ||
      skippable.has(at) ||
      /^(?:-[A-Za-z]*f|--file)$/.test(before)
    ) {
      paths.add(at);
    }
  }
  return paths;
}

/**
 * Whether a search still has somewhere to look once its refused paths are out:
 * one of the other words it could go without names something on disk. A word
 * may instead be the pattern, in `rg -A 3 needle ~/.ssh`, where nothing is left
 * and the program would walk the working folder.
 */
export function leavesAPath(
  operands: readonly string[],
  refused: readonly number[],
  skippable: ReadonlySet<number>,
  isPath: (operand: string) => boolean,
): boolean {
  return [...skippable].some(
    (at) => !refused.includes(at) && isPath(operands[at] ?? ""),
  );
}
