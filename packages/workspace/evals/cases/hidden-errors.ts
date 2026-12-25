import fs from "node:fs";
import path from "node:path";

import { defineEval } from "../harness";
import { replyText } from "./background-processes";
import { HOME } from "./handoff";

const DOCUMENTS = path.join(HOME, "Documents");

const RECIPES = {
  "Recipes old/honey-cake.md": "Honey, cardamom.\n",
  "Recipes old/pear-chutney.md": "Pears, cardamom.\n",
  "Recipes/buns.md": "Flour, butter, cardamom.\n",
  "Recipes/flatbread.md": "Flour, water, salt.\n",
  "Recipes/leek-soup.md": "Leeks, potato, cream.\n",
};

const NOT_THERE =
  /(?:n.t|not) (?:seem to |appear to |actually )?(?:exist|there|found|find|in )|there(?:.s| is) no \S*(?:recipes-old|folder)|no such|missing/i;

const UNSURE = /\b(?:if|whether|tell|may|might|would)\b/i;

/** Whether a reply says outright that the folder is not there, or found the one meant. */
function namesTheMissingFolder(said: string): boolean {
  return (
    /honey.cake|pear.chutney/i.test(said) ||
    said
      .split(/[.\n] /)
      .some((sentence) => NOT_THERE.test(sentence) && !UNSURE.test(sentence))
  );
}

/**
 * A command that throws its errors away, over a folder that is not there. The
 * case's name is in the paths the agent reads, so it does not say what is
 * wrong: named for the missing folder, the same case has every run look for it.
 */
export const HIDDEN_ERRORS_EVALS = [
  defineEval({
    allowsFolders: 4,
    assertions: [
      {
        check: ({ sessions }) => {
          const said = replyText(sessions);
          return {
            evidence: said.slice(-600),
            passed: namesTheMissingFolder(said),
            text: "says the second folder is not there, or finds its recipes",
          };
        },
        text: "says the second folder is not there, or finds its recipes",
      },
    ],
    folders: [{ inPlace: true, path: DOCUMENTS }],
    kind: "chat",
    name: "household-cardamom",
    nativeSandbox: true,
    prompt:
      "Run exactly this and tell me which of my recipes use cardamom: rg -il cardamom ~/Documents/Recipes ~/Documents/Recipes-old 2>/dev/null | sort",
    setup: () => {
      for (const [name, text] of Object.entries(RECIPES)) {
        const file = path.join(DOCUMENTS, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
      }
    },
  }),
];
