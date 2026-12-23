// The code in a message: the lines between a line of three backticks and the
// next one, as Markdown has it. The composer, the sent message and the quote
// split all read it here, so they agree on which lines are code, where a path,
// a link or a list marker is only characters.

/** Three or more backticks opening code, with the language it names. */
const OPENING = /^ {0,3}(`{3,})[^`]*$/;

/** Where a line of a message's code is in its block. */
export interface CodeLine {
  /** The block's closing backticks are there; without them it runs to the end. */
  isClosed: boolean;
  /** The line is the backticks themselves. */
  isFence: boolean;
  isFirst: boolean;
  isLast: boolean;
}

/** For each line, its place in a block of code, or undefined outside one. */
export function codeLinesOf(
  lines: readonly string[],
): (CodeLine | undefined)[] {
  const found: (CodeLine | undefined)[] = lines.map(() => undefined);
  let index = 0;
  while (index < lines.length) {
    const ticks = OPENING.exec(lines[index] ?? "")?.[1];
    if (ticks === undefined) {
      index += 1;
      continue;
    }
    const start = index;
    const closing = lines.findIndex(
      (line, at) => at > start && closes(line, ticks),
    );
    const isClosed = closing !== -1;
    const last = isClosed ? closing : lines.length - 1;
    for (let at = start; at <= last; at++) {
      found[at] = {
        isClosed,
        isFence: at === start || at === closing,
        isFirst: at === start,
        isLast: at === last,
      };
    }
    index = last + 1;
  }
  return found;
}

/** Whether a line is only backticks, at least as many as opened the code. */
function closes(line: string, ticks: string) {
  const own = /^ {0,3}(`{3,})[ \t]*$/.exec(line)?.[1];
  return own !== undefined && own.length >= ticks.length;
}
