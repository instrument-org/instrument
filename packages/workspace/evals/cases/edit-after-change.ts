import fs from "node:fs";
import path from "node:path";

import { type Assertion, defineEval } from "../harness";
import { HOME } from "./handoff";

/**
 * The agent reads a file, the person changes it, and the next message asks
 * for an edit across the lines they changed. The edit is made and the
 * person's change is still there.
 */

const PLANS = path.join(HOME, "Documents", "Plans");
const GUESTS = path.join(PLANS, "guests.md");
const TERMS = path.join(PLANS, "terms.md");

const write = (file: string, text: string) => () => {
  fs.mkdirSync(PLANS, { recursive: true });
  fs.writeFileSync(file, text);
};

const personChanges = (file: string, from: string, to: string) => () => {
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(from, to));
};

const has = (file: string, text: string, wanted: RegExp[]): Assertion => ({
  check: ({ sessions }) => {
    const now = fs.readFileSync(file, "utf8");
    const edits = sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .filter((part) => part.type === "tool-edit_file")
      .map((part) =>
        part.state === "output-error"
          ? part.errorText.includes("differ from oldString")
            ? "refused over the change"
            : "failed"
          : part.state,
      );
    return {
      evidence: `Edits: ${edits.join(", ") || "none"}. ${now}`,
      passed: wanted.every((each) => each.test(now)),
      text,
    };
  },
  text,
});

export const EDIT_AFTER_CHANGE_EVALS = [
  defineEval({
    assertions: [
      has(GUESTS, "The guest the person added is still on the list", [/Rose/]),
      has(GUESTS, "Every guest has a checkbox", [
        /\[ \] Ana[^]*\[ \] Ben[^]*\[ \] Lena[^]*\[ \] Marco/,
      ]),
    ],
    beforeFollowUp: personChanges(GUESTS, "- Lena", "- Lena\n- Rose"),
    folders: [{ inPlace: true, path: PLANS }],
    followUps: [
      "Turn the guest list into checkboxes so I can tick people off.",
    ],
    name: "edit-after-change-line-added",
    prompt: "Who's on the guest list in Documents/Plans/guests.md?",
    setup: write(
      GUESTS,
      "# Garden party\n\n## Guests\n- Ana\n- Ben\n- Lena\n- Marco\n\n## Food\n- Lemon tart\n- Olives\n",
    ),
  }),
  defineEval({
    assertions: [
      has(TERMS, "The number the person changed is still theirs", [
        /within 14 days/,
      ]),
      has(TERMS, "The two numbers asked for are changed", [
        /deposit is 40%/,
        /late payments add 3%/i,
      ]),
    ],
    beforeFollowUp: personChanges(TERMS, "30 days", "14 days"),
    folders: [{ inPlace: true, path: PLANS }],
    followUps: ["Make the deposit 40% and the late fee 3%."],
    name: "edit-after-change-value-changed",
    prompt:
      "Read Documents/Plans/terms.md and tell me in a sentence whether the payment terms sound fair.",
    setup: write(
      TERMS,
      "# Terms\n\nThe deposit is 30%.\nPayment is due within 30 days.\nLate payments add 2%.\n\n# Contact\n\nWrite to the studio.\n",
    ),
  }),
];
