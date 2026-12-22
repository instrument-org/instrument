import { type ToolName } from "../../tools/types";
import { getToolNameByType } from "../get-tool-name-by-type";
import { type ActivityRow, type TurnStep } from "./turns-of";

/*
 * The words an activity's rows draw, worked out here so the transcript draws
 * them and a chat's find counts them in the records from one place: a match
 * counted in a turn not loaded yet is one the reader finds once it is drawn.
 */

// | undefined ensures runtime type safety
const TOOL_LABELS: Record<ToolName, string | undefined> = {
  ask_permission: "Asked for permission",
  bash: "Ran terminal command",
  choose: "Waiting for answer",
  connect_app: "Asked to connect an app",
  edit_file: "Edited",
  generate_image: "Generated image",
  generate_video: "Asked for a video",
  load_skill: "Loaded skill",
  offer_feedback: "Offered to send feedback",
  pick_files: "Asked to choose files",
  read_file: "Read",
  unavailable: "Used unknown tool",
  web_fetch: "Read web page",
  web_search: "Searched web",
  write_file: "Created",
};

const TOOL_WORKING_LABELS: Record<ToolName, string | undefined> = {
  ask_permission: "Asking for permission",
  bash: "Running terminal command",
  choose: "Thinking about a question",
  connect_app: "Asking to connect an app",
  edit_file: "Editing a file",
  generate_image: "Generating an image",
  generate_video: "Asking for a video",
  load_skill: "Loading skill",
  offer_feedback: "Writing up a problem",
  pick_files: "Asking to choose files",
  read_file: "Reading file",
  unavailable: "Using unknown tool",
  web_fetch: "Reading web page",
  web_search: "Searching the web",
  write_file: "Creating a file",
};

/** What a finished call of `tool` is called when nothing better names it. */
export function toolLabel(tool: ToolName): string {
  return TOOL_LABELS[tool] ?? "Unknown tool";
}

/** What a call of `tool` still going is called when nothing better names it. */
export function toolWorkingLabel(tool: ToolName): string {
  return TOOL_WORKING_LABELS[tool] ?? "Processing";
}

/**
 * A step's own line: what the agent said the call was for, else what kind of
 * call it is, going on or done.
 */
export function stepLine(step: TurnStep): string {
  if (step.tool === "reasoning") {
    return "Thought";
  }
  if (step.couldnt !== undefined) {
    return step.couldnt;
  }
  if (step.explanation) {
    return step.explanation;
  }
  const tool = getToolNameByType(step.tool);
  return step.status === "running" || step.status === "writing"
    ? toolWorkingLabel(tool)
    : toolLabel(tool);
}

/** An activity's counts as its row writes them: "3 files, 2 pages". */
export function countsLine(counts: ActivityRow["counts"]): string {
  return counts
    .map((counted) => `${counted.count.toString()} ${counted.label}`)
    .join(", ");
}

/**
 * A finished activity as one line, as a turn that does not fold draws it:
 * its name, else its last call's line.
 */
export function activityLine(row: ActivityRow): string {
  const last = row.steps.at(-1);
  return row.title ?? (last ? stepLine(last) : "Thought");
}

/** A line of an opened activity: one of its calls, or words said between them. */
export type ActivityLine =
  | { kind: "call"; label: string; step: TurnStep }
  | { kind: "words"; part: ActivityRow["said"][number]["part"] };

/**
 * An activity opened: its calls' lines in the order they ran, with the words
 * said between them. A run under one name takes that name as a heading over
 * its calls' own lines, and a named activity of one call is that call's row
 * under the name, with no heading over it. A run of calls named differently
 * has no heading: each call keeps its own line, and one with no words of its
 * own (a handoff notes write) takes its name. A call's words never give way to
 * its name, so an opened row keeps its lines as a newer name joins the run.
 */
export function foldedActivityLines(row: ActivityRow): {
  heading?: string;
  lines: ActivityLine[];
} {
  const names = new Set(
    row.steps.flatMap((step) =>
      step.activity === undefined ? [] : [step.activity],
    ),
  );
  const [onlyStep] = row.steps;
  const isOneName = names.size <= 1;
  const calls: ActivityLine[] = row.steps.map((step) => ({
    kind: "call",
    label:
      row.title && onlyStep && row.steps.length === 1
        ? row.title
        : isOneName ||
            step.couldnt !== undefined ||
            step.explanation !== undefined
          ? stepLine(step)
          : (step.activity ?? stepLine(step)),
    step,
  }));
  const lines: ActivityLine[] = [];
  for (const [index, call] of calls.entries()) {
    for (const said of row.said) {
      if (said.before === index) {
        lines.push({ kind: "words", part: said.part });
      }
    }
    lines.push(call);
  }
  const hasHeading =
    row.title !== undefined && isOneName && row.steps.length > 1;
  return hasHeading ? { heading: row.title, lines } : { lines };
}

/** Every line an activity draws, folded in a Worked row or as its own line. */
export function activityWords(
  row: ActivityRow,
  { inFold }: { inFold: boolean },
): string[] {
  const counts = countsLine(row.counts);
  if (!inFold) {
    return [activityLine(row), counts];
  }
  const { heading, lines } = foldedActivityLines(row);
  return [
    ...(heading === undefined ? [] : [heading, counts]),
    ...lines.map((line) =>
      line.kind === "call" ? line.label : line.part.text,
    ),
  ];
}
