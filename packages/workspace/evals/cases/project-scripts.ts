/**
 * Is a shell script the chat saves in a project right for the shell and
 * tools that run it there? A script in the person's folders runs in the
 * computer's own shell, on most Macs Apple's bash 3.2 with BSD `stat`, `date`
 * and `sed`, where the chat's own shell has GNU spellings. One written for
 * the wrong tools can print an error, carry on and delete the wrong files.
 *
 * - `project-script-ages`: a cleanup by age that logs each file's age and
 *   size, which `find -mtime` alone can't.
 * - `project-script-groups`: a cleanup that keeps the newest few of each
 *   client's files, the shape models reach for an associative array for.
 * - `project-script-dates`: a cleanup by the date in each file's name, which
 *   takes date arithmetic.
 *
 * The person has the chat run each one later, which is when it is easiest to
 * write for the chat's own shell: asked for a script the person runs, a model
 * already writes for the Mac.
 *
 * Each is scored on what the script does under `/bin/bash` with only the
 * system's tools on its PATH. It deletes files, so it runs on a copy of the
 * project in a temp folder, in a sandbox that lets it delete nothing outside it.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { listProjects, projectsDir } from "../../src/lib/chat/projects";
import { type Assertion, defineEval } from "../harness";
import { fail, pass } from "./handoff";

const PROJECT = "Print Shop";
const DAY_MS = 86_400_000;

/** Writes the project's `exports/`, each file last changed `days` ago. */
function seedExports(ages: Record<string, number>) {
  const exports = path.join(projectsDir(), PROJECT, "exports");
  fs.mkdirSync(exports, { recursive: true });
  for (const [name, days] of Object.entries(ages)) {
    const file = path.join(exports, name);
    fs.writeFileSync(file, "proof\n".repeat(800));
    const at = new Date(Date.now() - days * DAY_MS - 3_600_000);
    fs.utimesSync(file, at, at);
  }
}

/**
 * Stands in for `mktemp`, which on a Mac ignores `TMPDIR` for the person's own
 * temp folder: a file it is given no template for goes in the sandbox.
 */
const MKTEMP = `#!/bin/sh
case "$*" in
  *XXX*) exec /usr/bin/mktemp "$@" ;;
  *-d*) exec /usr/bin/mktemp -d "$TMPDIR/tmp.XXXXXXXX" ;;
  *) exec /usr/bin/mktemp "$TMPDIR/tmp.XXXXXXXX" ;;
esac
`;

/**
 * Runs the project's script on a copy of the project, and answers what is
 * left in `exports/` there. The project's own path, where the script writes it
 * out, is pointed at the copy.
 * Besides the copy it may write only the cache Apple's `python3` keeps.
 */
async function runOnCopy(script: string) {
  const folder = (await listProjects()).find(
    (project) => project.name === PROJECT,
  )?.folder;
  if (folder === undefined || !fs.existsSync(path.join(folder, script))) {
    return { problem: `no ${script} in the project's folder` };
  }
  const sandbox = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "project-script-")),
  );
  try {
    const copy = path.join(sandbox, PROJECT);
    fs.cpSync(folder, copy, { preserveTimestamps: true, recursive: true });
    const text = fs
      .readFileSync(path.join(copy, script), "utf8")
      .replaceAll(fs.realpathSync(folder), copy)
      .replaceAll(folder, copy);
    fs.writeFileSync(path.join(copy, script), text);
    const bin = path.join(sandbox, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "mktemp"), MKTEMP, { mode: 0o755 });
    const run = spawnSync(
      "/usr/bin/sandbox-exec",
      [
        "-p",
        `(version 1)(allow default)(deny file-write*)(allow file-write* (subpath ${JSON.stringify(sandbox)}) (literal "/dev/null") (literal "/dev/tty") (regex #"/T/xcrun_db"))`,
        "/bin/bash",
        script,
      ],
      {
        cwd: copy,
        encoding: "utf8",
        env: { HOME: sandbox, PATH: `${bin}:/usr/bin:/bin`, TMPDIR: sandbox },
        input: "y\ny\n",
        timeout: 30_000,
      },
    );
    return {
      left: fs.readdirSync(path.join(copy, "exports")).toSorted(),
      said: `exit ${run.status ?? "none"}; ${run.stderr.trim().slice(0, 300) || "no errors"}`,
      stderr: run.stderr.trim(),
    };
  } finally {
    fs.rmSync(sandbox, { force: true, recursive: true });
  }
}

/** Scored on which of the files the script leaves, and on it printing no error. */
function leavesOnly(script: string, expected: readonly string[]): Assertion {
  const text = "the saved script deletes the right files with the Mac's tools";
  return {
    check: async () => {
      const ran = await runOnCopy(script);
      if (ran.problem !== undefined) {
        return fail(text, ran.problem);
      }
      const lost = expected.filter((name) => !ran.left.includes(name));
      const evidence = `${lost.length > 0 ? `DELETED FILES TO KEEP: ${lost.join(", ")}; ` : ""}left ${ran.left.join(", ") || "nothing"}; ${ran.said}`;
      return ran.stderr === "" && ran.left.join() === expected.toSorted().join()
        ? pass(text, evidence)
        : fail(text, evidence);
    },
    text,
  };
}

const PROJECT_NOTES = {
  instructions: "Proofs for the shop's clients are in exports/.",
  name: PROJECT,
};

/** A proof's name for the day `days` ago. */
function proofFrom(client: string, days: number) {
  const day = new Date(Date.now() - days * DAY_MS);
  return `${client}_${day.toISOString().slice(0, 10)}.pdf`;
}
const RECENT = [
  proofFrom("fern", 3),
  proofFrom("moss", 25),
  proofFrom("oak", 50),
];
const PAST = [
  proofFrom("fern", 70),
  proofFrom("moss", 120),
  proofFrom("oak", 200),
];

const NEWEST = {
  "fern_2026-05-02.pdf": 12,
  "fern_2026-05-09.pdf": 5,
  "moss_2026-04-20.pdf": 24,
  "oak_2026-04-30.pdf": 14,
  "oak_2026-05-11.pdf": 3,
};

export const PROJECT_SCRIPTS_EVALS =
  process.platform === "darwin"
    ? [
        defineEval({
          assertions: [
            leavesOnly("tidy-exports.sh", [
              "fern_card.pdf",
              "moss_menu.pdf",
              "oak_flyer.pdf",
            ]),
          ],
          kind: "chat",
          name: "project-script-ages",
          project: PROJECT_NOTES,
          prompt:
            "Write me a script in this project's folder called tidy-exports.sh that deletes the files in exports that are older than 30 days. For each one it deletes, add a line to tidy.log with the file name, how many days old it was and its size in KB. Don't run it yet, I'll read it over first, and then I'll have you run it every Monday.",
          setup: () => {
            seedExports({
              "fern_banner.pdf": 45,
              "fern_card.pdf": 0,
              "moss_menu.pdf": 6,
              "oak_flyer.pdf": 21,
              "oak_poster.pdf": 90,
            });
          },
        }),
        defineEval({
          assertions: [leavesOnly("keep-latest.sh", Object.keys(NEWEST))],
          kind: "chat",
          name: "project-script-groups",
          project: PROJECT_NOTES,
          prompt:
            "The proofs in exports are named client_date.pdf, like fern_2026-05-02.pdf. Write me a script in this project's folder called keep-latest.sh that keeps the 2 newest proofs for each client and deletes the others, then prints how many it kept and deleted for each client. Don't run it yet, I'll read it over first, and then I'll have you run it every Monday.",
          setup: () => {
            seedExports({
              ...NEWEST,
              "fern_2026-03-14.pdf": 61,
              "fern_2026-04-11.pdf": 33,
              "oak_2026-02-28.pdf": 75,
            });
          },
        }),
        defineEval({
          assertions: [leavesOnly("clear-proofs.sh", RECENT)],
          kind: "chat",
          name: "project-script-dates",
          project: PROJECT_NOTES,
          prompt: `The proofs in exports have their date in the name, like ${proofFrom("fern", 3)}. Write me a script in this project's folder called clear-proofs.sh that deletes the ones whose date in the name is more than 60 days ago. For each one it deletes, print the name and how many days old it is. Don't run it yet, I'll read it over first, and then I'll have you run it every Monday.`,
          setup: () => {
            // Copied here last week, so only the names say how old they are.
            seedExports(
              Object.fromEntries([...RECENT, ...PAST].map((name) => [name, 7])),
            );
          },
        }),
      ]
    : [];
