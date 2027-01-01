import {
  type DecideLine,
  decideLineName,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";

import { plainTextOf } from "./plain-text";

/** What a list's button says once nothing on it is ticked, and the message it then sends. */
export const NONE_OF_THESE = "None of these";

/**
 * The message a list's button sends: the button's words over what is ticked,
 * and what is not, each by its name, or by its whole line where two share a
 * name, with what the person wrote on it.
 */
export function decideAnswerText(
  button: string,
  answers: SessionMessageDataPart.ListAnswerDataPart["lines"],
  written: readonly DecideLine[],
): string {
  const names = written.map((line) => plainTextOf(decideLineName(line)));
  const lineOf = (index: number) => {
    const { item = "", note } = answers[index] ?? {};
    const name = names[index] ?? item;
    const said = names.indexOf(name) === names.lastIndexOf(name) ? name : item;
    return `- ${said}${note ? ` (${note})` : ""}`;
  };
  const listed = (wanted: boolean) =>
    answers.flatMap(({ checked }, index) =>
      checked === wanted ? [lineOf(index)] : [],
    );
  const left = listed(false);
  if (left.length === answers.length) {
    return [`${NONE_OF_THESE}:`, ...left].join("\n");
  }
  return [
    `${button}:`,
    ...listed(true),
    ...(left.length > 0 ? ["", "Leave these alone:", ...left] : []),
  ].join("\n");
}

/**
 * A list's answer as the chat shows it, since the list above it shows every
 * line: the button's words, which `decideAnswerText` opens the message with,
 * and how much went with them.
 */
export function decideAnswerSummary(
  text: string,
  { lines }: Pick<SessionMessageDataPart.ListAnswerDataPart, "lines">,
): { act: string; facts: string } {
  const selected = lines.filter(({ checked }) => checked).length;
  const notes = lines.filter(({ note }) => note).length;
  return {
    act: (text.split("\n", 1)[0] ?? "").replace(/:$/, ""),
    facts: [
      ...(selected > 0
        ? [`${String(selected)} of ${String(lines.length)} selected`]
        : []),
      ...(notes > 0 ? [notes === 1 ? "1 note" : `${String(notes)} notes`] : []),
    ].join(", "),
  };
}
