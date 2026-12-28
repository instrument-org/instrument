/** A palette line: one color, or a text color on a background. */
export interface PaletteEntry {
  /** The background a text color sits on, for a pair. */
  background?: string;
  color: string;
  label: string;
  /** The line as written, drawn as Markdown when its colors don't read. */
  line: string;
  note?: string;
}

const COLOR = String.raw`#[\da-fA-F]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)`;

// `Primary: #2563EB (buttons and links)` and `Labels: #94A3B8 on #FFFFFF`.
// The label may be bold and the line a bullet, a color may be in backticks,
// and a note may follow a dash instead of brackets.
const ENTRY = new RegExp(
  String.raw`^(?:[-*+]\s+|\d+[.)]\s+)?(\*\*|__)?(?<label>[^:*_]+?)(?::\1|\1:|:)\s+` +
    String.raw`\x60?(?<color>${COLOR})\x60?` +
    String.raw`(?:\s+on\s+\x60?(?<background>${COLOR})\x60?)?` +
    String.raw`(?:\s*\((?<note>[^()]+)\)|\s+[\u2014\u2013-]\s+(?<dash>.+))?$`,
  "iu",
);

/**
 * Reads a palette block: one color or pair per line. A line that is neither
 * is kept in order, to be drawn as Markdown under the palette.
 */
export function parsePalette(body: string): {
  entries: PaletteEntry[];
  rest: string[];
} {
  const entries: PaletteEntry[] = [];
  const rest: string[] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (line === "") {
      continue;
    }
    const groups = ENTRY.exec(line)?.groups;
    if (!groups?.label || !groups.color) {
      rest.push(line);
      continue;
    }
    const note = (groups.note ?? groups.dash)?.trim();
    entries.push({
      color: groups.color,
      label: groups.label.trim(),
      line,
      ...(groups.background ? { background: groups.background } : {}),
      ...(note ? { note } : {}),
    });
  }
  return { entries, rest };
}
