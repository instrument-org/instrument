/** One thing on a list the user decides on line by line. */
export interface DecideLine {
  /** Whether the reply suggests it. */
  checked: boolean;
  /** The line after its box, as Markdown. */
  markdown: string;
}

/** A list of things the user answers with ticks and one button. */
export interface DecideList {
  /** What the button says. */
  button: string;
  lines: DecideLine[];
  /** Lines that are neither a setting nor a thing to tick, drawn as Markdown. */
  rest: string[];
  title?: string;
}

const SETTING = /^\s*(title|button|actions?)\s*:\s*(.*)$/i;
const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+)$/;
const BULLET = /^\s*[-*+]\s+(.+)$/;
const RULE = /^\s*-{3,}\s*$/;

const unquoted = (text: string) => text.trim().replace(/^(["'])(.*)\1$/, "$2");

/**
 * Reads a list to decide on: `title:` and `button:` lines, then a task list.
 * Tolerant of the shape a message's fence has, which models also write here:
 * the settings between rules, and the button as the first of an `actions`
 * list. A list still arriving reads as the lines it has.
 */
export function parseDecide(source: string): DecideList {
  const lines: DecideLine[] = [];
  const rest: string[] = [];
  let title: string | undefined;
  let button: string | undefined;
  let isInActions = false;
  for (const line of source.split("\n")) {
    const task = TASK.exec(line);
    if (task) {
      lines.push({
        checked: task[1] !== " ",
        markdown: (task[2] ?? "").trim(),
      });
      continue;
    }
    const setting = lines.length === 0 ? SETTING.exec(line) : null;
    if (setting) {
      const value = unquoted(setting[2] ?? "");
      isInActions = value === "";
      if (setting[1]?.toLowerCase() === "title") {
        title = value || undefined;
      } else {
        button ??= value || undefined;
      }
      continue;
    }
    const bullet = isInActions && lines.length === 0 ? BULLET.exec(line) : null;
    if (bullet) {
      button ??= unquoted(bullet[1] ?? "");
    } else if (line.trim() !== "" && !RULE.test(line)) {
      rest.push(line);
    }
  }
  return {
    button: button ?? "Send",
    lines,
    rest,
    ...(title !== undefined && { title }),
  };
}

/** What a line names: its bold lead, or all of it where it has none. */
export function decideLineName({ markdown }: DecideLine): string {
  return /^\*\*(.+?)\*\*/.exec(markdown)?.[1]?.replace(/:$/, "") ?? markdown;
}
