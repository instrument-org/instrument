/** `3 slides`, `1 slide`, with what is counted given as one of it. */
export const counted = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export const listed = (items: string[], type: "conjunction" | "disjunction") =>
  new Intl.ListFormat("en", { type }).format(items);

/**
 * What a whole file has and what it has none of, so an agent can tell "not
 * there" from "not shown": `In the whole file: 2 comments. No footnotes.`
 */
export function inventory(
  things: { count: number; detail?: string; many?: string; one: string }[],
): string {
  const there = things
    .filter(({ count }) => count > 0)
    .map(
      ({ count, detail, many, one }) =>
        `${counted(count, one, many)}${detail ? ` (${detail})` : ""}`,
    );
  const none = things
    .filter(({ count }) => count === 0)
    .map(({ many, one }) => many ?? `${one}s`);
  return [
    there.length > 0
      ? `In the whole file: ${listed(there, "conjunction")}.`
      : "",
    none.length > 0
      ? `${there.length > 0 ? "No" : "In the whole file there are no"} ${listed(none, "disjunction")}.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Numbers as runs: 1, 8-9, 12. */
export function runs(numbers: number[]): string {
  const out: [number, number][] = [];
  for (const number of numbers) {
    const last = out.at(-1);
    if (last && last[1] === number - 1) {
      last[1] = number;
    } else {
      out.push([number, number]);
    }
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(", ");
}

/** `slide 3`, `lines 4-9`: what is numbered, named with its numbers. */
export const numbered = (one: string, numbers: string) =>
  `${one}${/[-,]/.test(numbers) ? "s" : ""} ${numbers}`;

/** A path as one shell word. */
export const quoted = (file: string) => `'${file.replaceAll("'", `'\\''`)}'`;

/** Words on one line of a table: a break in them as a slash. */
export const cellText = (text: string) =>
  text
    .replaceAll("|", "\\|")
    .replaceAll(/\s*[\r\n]\s*/g, " / ")
    .trim();

/** Rows as a Markdown table, the first as its heading. */
export function table(rows: string[][]): string[] {
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
  return rows.flatMap((row, index) => {
    const line = `| ${Array.from({ length: width }, (_, i) => cellText(row[i] ?? "")).join(" | ")} |`;
    return index === 0 ? [line, `|${" --- |".repeat(width)}`] : [line];
  });
}
