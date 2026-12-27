/** Part of a text's lines, by the number of the first. Lines count from 1. */
export type Piece = { from: number; lines: string[] };

/** What a read may give of a file's text, whose lines it counts from 1. */
export type Asked = {
  /** The most lines. */
  limit: number | undefined;
  offset: number | undefined;
  /** The most characters. */
  room: number;
};

/** Length with its line break, which counts against the room. */
const cost = (line: string) => line.length + 1;

/**
 * Lines from `from` on, for as long as they fit `room`. A first line longer
 * than the room is cut and says so, so a read always gives something and the
 * next line can always be reached.
 */
export function linesFrom(
  lineAt: (line: number) => string | undefined,
  {
    from,
    limit = Infinity,
    room,
    to,
  }: { from: number; limit?: number; room: number; to: number },
): Piece {
  const lines: string[] = [];
  let left = room;
  for (let at = from; at <= to && lines.length < limit; at++) {
    const line = lineAt(at);
    if (line === undefined) {
      break;
    }
    if (cost(line) > left) {
      if (lines.length === 0) {
        lines.push(
          `${line.slice(0, Math.max(0, left))} [Line ${at} is ${line.length.toLocaleString("en-US")} characters, cut here to its start: use \`python\` for the rest.]`,
        );
      }
      break;
    }
    left -= cost(line);
    lines.push(line);
  }
  return { from, lines };
}

/** Pieces in order as one text, with what `gap` says of each run of lines left out between them. */
export function joined(
  pieces: Piece[],
  total: number,
  gap: (from: number, to: number) => string | undefined,
): string {
  const out: string[] = [];
  let next = 1;
  const leaveOut = (from: number, to: number) => {
    const said = gap(from, to);
    if (said !== undefined) {
      out.push(said);
    }
  };
  for (const { from, lines } of pieces) {
    if (from > next) {
      leaveOut(next, from - 1);
    }
    out.push(...lines);
    next = from + lines.length;
  }
  if (next <= total) {
    leaveOut(next, total);
  }
  return out.join("\n");
}
