import { cutNote } from "../../lib/cut-note";
import { APP_COMMAND } from "../commands/app-command";

/** Past this many, a loop over an app's calls has shown the agent the pattern. */
const SHOWN = 10;

/**
 * What a call's result ends with when its apps sent more than the data its
 * commands printed, so a picture or a link beside a result is not lost.
 */
export function appBesideLines(lines: readonly string[]): string[] {
  return [
    "Besides the data above, the apps this call used sent:",
    ...lines.slice(0, SHOWN),
    ...(lines.length > SHOWN
      ? [
          cutNote({
            rest: "Files among the others are saved beside the ones named.",
            shown: SHOWN,
            total: lines.length,
            what: "of these",
          }),
        ]
      : []),
  ];
}

/** An app's guide beside the answer to a call made before the model had read it. */
export function unreadGuideLine(app: string, guide: string): string {
  return `The guide to "${app}", whole, as \`${APP_COMMAND.name} guide\` prints it: it now counts as read, so do not print it again. This call was made before you had it, so check the call against it, and follow it from here on:\n\n${guide}`;
}
