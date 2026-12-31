import {
  type DecideLine,
  decideLineName,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";

import { plainTextOf } from "./plain-text";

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
  return [
    `${button}:`,
    ...listed(true),
    ...(left.length > 0 ? ["", "Leave these alone:", ...left] : []),
  ].join("\n");
}
