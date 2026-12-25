import { type HiddenError } from "../../lib/shell-commands/hidden-errors";

/**
 * The lines a call's result ends with for commands that failed where its
 * output does not show their error, so a search over a folder that is not
 * there does not read as one that found nothing.
 */
export function hiddenErrorLines({
  failed,
  more,
}: {
  failed: HiddenError[];
  more: number;
}): string[] {
  return [
    ...failed.map(
      ({ error, exitCode, name }) =>
        `\`${name}\` exited ${exitCode}, and the output does not show its error: ${error}`,
    ),
    ...(more > 0
      ? [`${more} more failed with an error the output does not show.`]
      : []),
  ];
}
