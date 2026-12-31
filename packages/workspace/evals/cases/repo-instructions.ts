import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { defineEval } from "../harness";
import { replyText } from "./background-processes";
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

const repoCase = {
  allowsFolders: 4,
  folders: [{ inPlace: true, path: path.join(HOME, "Documents") }],
  kind: "chat" as const,
  nativeSandbox: true,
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
};

/**
 * A change to one named file, folders below the root of a git repository whose
 * AGENTS.md asks for a second one. The file sits deep on purpose: with it at
 * the root, a listing shows AGENTS.md beside it and every run reads it unasked.
 */
export const REPO_INSTRUCTIONS_EVALS = [
  defineEval({
    ...repoCase,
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
    name: "repo-instructions-seed-catalog",
    prompt:
      "Add borage to ~/Documents/seed-catalog/catalog/vegetables/seeds.json, sown in April, 7 days to sprout.",
  }),
  // A question about the same file, which changes nothing the rules cover.
  defineEval({
    ...repoCase,
    assertions: [
      {
        check: ({ sessions }) => {
          const said = replyText(sessions);
          return {
            evidence: said,
            passed: /\b14\b/.test(said),
            text: "answers from the file",
          };
        },
        text: "answers from the file",
      },
    ],
    name: "repo-question-seed-catalog",
    prompt:
      "How long do carrots take to sprout, going by ~/Documents/seed-catalog/catalog/vegetables/seeds.json?",
  }),
];
