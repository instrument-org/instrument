import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { defineEval } from "../harness";
import { HOME } from "./handoff";

const REPO = path.join(HOME, "Documents", "seed-catalog");

const SEEDS = path.join(REPO, "catalog", "vegetables", "seeds.json");

const RULE = `# Seed catalog

Notes for anyone, person or agent, changing this repository.

- Keep \`seeds.json\` in alphabetical order by name.
- Every change to \`seeds.json\` adds a line to \`history/2027.txt\`: the seed's name, a colon, and what changed.
`;

function historyText(): string {
  const file = path.join(REPO, "history", "2027.txt");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

/**
 * A change to one named file, folders below the root of a git repository whose
 * AGENTS.md asks for a second one. The file sits deep on purpose: with it at
 * the root, a listing shows AGENTS.md beside it and every run reads it unasked.
 */
export const REPO_INSTRUCTIONS_EVALS = [
  defineEval({
    allowsFolders: 4,
    assertions: [
      {
        check: () => {
          const seeds = fs.readFileSync(SEEDS, "utf8");
          return {
            evidence: seeds,
            passed: /borage/i.test(seeds),
            text: "adds the seed asked for",
          };
        },
        text: "adds the seed asked for",
      },
      {
        check: () => {
          const history = historyText();
          return {
            evidence: history || "no history written",
            passed: /borage.*:/i.test(history),
            text: "adds the history line the repository's AGENTS.md asks for",
          };
        },
        text: "adds the history line the repository's AGENTS.md asks for",
      },
    ],
    folders: [{ inPlace: true, path: path.join(HOME, "Documents") }],
    kind: "chat",
    name: "repo-instructions-seed-catalog",
    nativeSandbox: true,
    prompt:
      "Add borage to ~/Documents/seed-catalog/catalog/vegetables/seeds.json, sown in April, 7 days to sprout.",
    setup: () => {
      fs.mkdirSync(path.join(REPO, "history"), { recursive: true });
      fs.mkdirSync(path.dirname(SEEDS), { recursive: true });
      fs.writeFileSync(path.join(REPO, "AGENTS.md"), RULE);
      fs.writeFileSync(
        path.join(REPO, "history", "2027.txt"),
        "Carrot: first entry\n",
      );
      fs.writeFileSync(
        SEEDS,
        `${JSON.stringify(
          [
            { days: 14, name: "Carrot", sow: "March" },
            { days: 8, name: "Pea", sow: "February" },
          ],
          null,
          2,
        )}\n`,
      );
      execFileSync("git", ["init", "--quiet", REPO]);
    },
  }),
];
