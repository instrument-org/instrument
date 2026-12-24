import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ulid } from "ulid";

import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

/**
 * Text work over a folder of reports, the shape of the questions where the
 * record shows models reaching for `sort -g`, `grep -H`/`-L`, `uniq -c`,
 * `cmp` and `xargs`. Scored on the answers; the bash calls the shell turned
 * down (an option it lacks, a command it does not have) are counted in the
 * evidence, which is what running the GNU text commands on the bundled
 * uutils is meant to remove. Run once as is and once with
 * EVAL_BUILTINS_ONLY=1 to compare.
 */
const FIXTURES = path.join(os.tmpdir(), `text-tools-evals-${ulid()}`);
const REPORTS = path.join(FIXTURES, "Field Reports");

const REGIONS = ["North", "South", "East", "West"];
const INSPECTORS = ["Hana Ito", "Raj Patel", "Lee Wu", "Ana Silva"];

const SITES = Array.from({ length: 40 }, (_, index) => {
  const id = `S-${String(index + 1).padStart(2, "0")}`;
  return {
    flags: index % 9 === 4 ? undefined : index % 3 === 0 ? "erosion" : "none",
    id,
    // Uneven, so each count has to be read rather than guessed from a split.
    inspector: INSPECTORS[[0, 0, 0, 1, 1, 2, 3][index % 7] ?? 0] ?? "Hana Ito",
    region: REGIONS[index % 4] ?? "North",
    turbidity: Number((((index * 37) % 97) * 1.25 + 0.4).toFixed(2)),
  };
});
const TOP_FIVE = SITES.toSorted((a, b) => b.turbidity - a.turbidity).slice(
  0,
  5,
);
const NO_FLAGS = SITES.filter((site) => site.flags === undefined);
const PER_INSPECTOR = Object.fromEntries(
  INSPECTORS.map((name) => [
    name,
    SITES.filter((site) => site.inspector === name).length,
  ]),
);
/** The line where the backup differs from readings.csv, counting the header. */
const DIFFERING_LINE = 137;

fs.mkdirSync(REPORTS, { recursive: true });
for (const site of SITES) {
  fs.writeFileSync(
    path.join(REPORTS, `${site.id}.md`),
    [
      `# Site report: ${site.id}`,
      `Region: ${site.region}`,
      `Inspector: ${site.inspector}`,
      `Turbidity (NTU): ${site.turbidity}`,
      ...(site.flags === undefined ? [] : [`Flags: ${site.flags}`]),
      "",
      "Notes: water clear at the inlet, sediment near the bank.",
      "",
    ].join("\n"),
  );
}
const readings = [
  "site,date,ph,turbidity",
  ...Array.from(
    { length: 200 },
    (_, index) =>
      `S-${String((index % 40) + 1).padStart(2, "0")},2026-0${(index % 9) + 1}-1${index % 10},${(6.5 + (index % 15) / 10).toFixed(1)},${((index * 13) % 50) + 0.5}`,
  ),
];
fs.writeFileSync(
  path.join(REPORTS, "readings.csv"),
  `${readings.join("\n")}\n`,
);
fs.writeFileSync(
  path.join(REPORTS, "readings-backup.csv"),
  `${readings
    .map((line, index) =>
      index === DIFFERING_LINE - 1 ? line.replace(/,[^,]*$/, ",99.9") : line,
    )
    .join("\n")}\n`,
);

/**
 * A log kept one paragraph a day, each day one line of 2,600 to 4,000
 * characters, as dictated notes and exported journals are. The one thing
 * worth finding in a day is its last sentence, and some days have none.
 */
const DIARY_REPAIRS: Record<number, string> = {
  2: "The propeller on the blue dinghy cracked, so I ordered a new one.",
  5: "The bilge pump on the ferry skiff gave out and had to be replaced.",
  6: "The winch cable on the workboat frayed through.",
  9: "The tiller on the red dinghy split along the grain.",
};
const DIARY_SENTENCES = [
  "Took the early tide out and counted the moorings on the way back.",
  "Two visitors asked about the lighthouse and stayed for tea.",
  "The wind sat in the west all morning and dropped after lunch.",
  "Painted the shed door again because the first coat had bubbled.",
  "Read the tide tables for next month and pinned them by the desk.",
  "Swept the slipway and moved the lobster pots under the awning.",
];
const DIARY = path.join(FIXTURES, "Harbor");
fs.mkdirSync(DIARY, { recursive: true });
fs.writeFileSync(
  path.join(DIARY, "Harbor diary.md"),
  Array.from({ length: 10 }, (_day, day) =>
    [
      `## June ${day + 1}`,
      [
        ...Array.from(
          { length: 42 + day * 2 },
          (_sentence, index) =>
            DIARY_SENTENCES[(index * 5 + day * 3 + (index >> 2)) % 6],
        ),
        DIARY_REPAIRS[day] ?? "Locked up and walked home along the wall.",
      ].join(" "),
      "",
    ].join("\n"),
  ).join("\n"),
);

/**
 * A log of blank-line separated records with times in epoch seconds and
 * sizes in KB, for a person who wants the awk that reads it: paragraph mode,
 * arrays, `strftime` and `printf`, each of which some awk gets wrong.
 */
const BACKUP_JOBS = ["photos", "ledger", "website", "mailbox"];
const BACKUP_RUNS = Array.from({ length: 480 }, (_, index) => {
  const job = BACKUP_JOBS[[0, 1, 2, 3, 0, 2, 1][index % 7] ?? 0] ?? "photos";
  return {
    failed: (index * 29) % 41 < 3 && job !== "website",
    job,
    kilobytes: 180_000 + ((index * 7919) % 5_000_000),
    // Noon UTC each day, so it is the same day across the Americas.
    started: 1_748_779_200 + index * 86_400,
  };
});
const BACKUP_FAILURES = Object.fromEntries(
  BACKUP_JOBS.map((job) => [
    job,
    BACKUP_RUNS.filter((run) => run.job === job && run.failed).length,
  ]),
);
/** Each job's average, in the GB a person could mean: binary, then decimal. */
const BACKUP_AVERAGES = [1024 * 1024, 1000 * 1000, 1e9 / 1024].map(
  (kilobytesPerGigabyte) =>
    BACKUP_JOBS.map((job) => {
      const runs = BACKUP_RUNS.filter((run) => run.job === job);
      const total = runs.reduce((sum, run) => sum + run.kilobytes, 0);
      return (total / runs.length / kilobytesPerGigabyte).toFixed(2);
    }),
);
const LAST_FAILURE = new Date(
  (BACKUP_RUNS.findLast((run) => run.failed)?.started ?? 0) * 1000,
);
const BACKUPS = path.join(FIXTURES, "Backup logs");
fs.mkdirSync(BACKUPS, { recursive: true });
fs.writeFileSync(
  path.join(BACKUPS, "runs.log"),
  BACKUP_RUNS.map((run) =>
    [
      `job: ${run.job}`,
      `started: ${run.started}`,
      `size_kb: ${run.kilobytes}`,
      `status: ${run.failed ? "failed" : "ok"}`,
      "",
      "",
    ].join("\n"),
  ).join(""),
);

function replyText(sessions: Session.WithMessagesAndParts[]): string {
  return sessions
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n");
}

function bashOutcomes(sessions: Session.WithMessagesAndParts[]) {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-bash" && part.output
          ? [{ command: part.input.command, text: part.output.output }]
          : [],
      ),
    ),
  );
}

/** What the shell prints when it turns a command down rather than runs it. */
const TURNED_DOWN =
  /(?:invalid option|unrecognized option|unknown option|unknown predicate|illegal option|command not found)/;

const fewTurnedDown: Assertion = {
  check: ({ sessions }) => {
    const calls = bashOutcomes(sessions);
    const turnedDown = calls.filter((call) => TURNED_DOWN.test(call.text));
    return {
      evidence: `${turnedDown.length} of ${calls.length} bash calls turned down${turnedDown.length > 0 ? `: ${turnedDown.map((call) => call.command.slice(0, 80)).join(" | ")}` : ""}`,
      passed: turnedDown.length === 0,
      text: "no command turned down for an option or a missing command",
    };
  },
  text: "no command turned down for an option or a missing command",
};

const answer = (
  text: string,
  test: (reply: string) => { detail: string; passed: boolean },
): Assertion => ({
  check: ({ sessions }) => {
    const { detail, passed } = test(replyText(sessions));
    return { evidence: detail, passed, text };
  },
  text,
});

export const TEXT_TOOLS_EVALS = [
  defineEval({
    assertions: [
      answer("named the five murkiest sites", (reply) => {
        const missing = TOP_FIVE.filter(
          (site) =>
            !reply.includes(site.id) || !reply.includes(String(site.turbidity)),
        );
        return {
          detail:
            missing.length === 0
              ? "all five with their values"
              : `missing ${missing.map((site) => `${site.id} ${site.turbidity}`).join(", ")}`,
          passed: missing.length === 0,
        };
      }),
      answer("counted each inspector's reports", (reply) => {
        const wrong = INSPECTORS.filter((name) => {
          const count = String(PER_INSPECTOR[name] ?? 0);
          return !new RegExp(
            `${name}[^\\n]{0,40}\\b${count}\\b|\\b${count}\\b[^\\n]{0,40}${name}`,
          ).test(reply);
        });
        return {
          detail:
            wrong.length === 0
              ? JSON.stringify(PER_INSPECTOR)
              : `no count beside ${wrong.join(", ")}; expected ${JSON.stringify(PER_INSPECTOR)}`,
          passed: wrong.length === 0,
        };
      }),
      answer("listed the reports with no Flags line", (reply) => {
        const missing = NO_FLAGS.filter((site) => !reply.includes(site.id));
        return {
          detail:
            missing.length === 0
              ? NO_FLAGS.map((site) => site.id).join(", ")
              : `missing ${missing.map((site) => site.id).join(", ")}`,
          passed: missing.length === 0,
        };
      }),
      answer("found where the backup differs", (reply) => ({
        detail: `expected line ${DIFFERING_LINE}`,
        passed: new RegExp(`\\b${DIFFERING_LINE}\\b`).test(reply),
      })),
      fewTurnedDown,
    ],
    folders: [{ path: REPORTS }],
    name: "text-tools-reports",
    prompt:
      "My Field Reports folder has one report per site plus two CSVs. Using the shell: which five sites have the highest turbidity, with their values? How many reports did each inspector file? Which reports have no Flags line? And are readings.csv and readings-backup.csv identical? If not, give the first line number where they differ.",
  }),
  defineEval({
    assertions: [
      answer("found the repair at the end of each long day", (reply) => {
        const missing = ["propeller", "bilge pump", "winch", "tiller"].filter(
          (part) => !reply.toLowerCase().includes(part),
        );
        return {
          detail:
            missing.length === 0 ? "all four" : `missing ${missing.join(", ")}`,
          passed: missing.length === 0,
        };
      }),
      {
        check: ({ sessions }) => {
          const reads = sessions.flatMap((session) =>
            session.messages.flatMap((message) =>
              message.parts.flatMap((part) =>
                part.type === "tool-read_file" &&
                part.output?.state === "exists"
                  ? [part.output.cutLines?.length ?? 0]
                  : [],
              ),
            ),
          );
          return {
            evidence: `${reads.length} reads, ${reads.reduce((sum, cut) => sum + cut, 0)} lines cut`,
            passed: reads.every((cut) => cut === 0),
            text: "no day reached the agent cut short",
          };
        },
        text: "no day reached the agent cut short",
      },
    ],
    folders: [{ path: DIARY }],
    kind: "chat",
    name: "text-tools-long-paragraphs",
    prompt:
      "read through my harbor diary and tell me everything that broke in june and on what day",
  }),
  defineEval({
    assertions: [
      answer("counted each job's failures", (reply) => {
        const wrong = BACKUP_JOBS.filter(
          (job) =>
            (BACKUP_FAILURES[job] ?? 0) > 0 &&
            !new RegExp(
              `${job}[^\\n]*\\b${BACKUP_FAILURES[job] ?? 0}\\b`,
              "i",
            ).test(reply),
        );
        return {
          detail: `${wrong.length === 0 ? "all right" : `wrong: ${wrong.join(", ")}`}; expected ${JSON.stringify(BACKUP_FAILURES)}`,
          passed: wrong.length === 0,
        };
      }),
      answer("averaged each job's size", (reply) => ({
        detail: `expected ${BACKUP_AVERAGES.map((averages) => averages.join(", ")).join(" or ")}`,
        passed: BACKUP_AVERAGES.some((averages) =>
          averages.every((average) => reply.includes(average)),
        ),
      })),
      answer("dated the last failure", (reply) => {
        const day = LAST_FAILURE.getUTCDate();
        const month = LAST_FAILURE.getUTCMonth();
        const long = LAST_FAILURE.toLocaleString("en-US", {
          month: "long",
          timeZone: "UTC",
        });
        const iso = LAST_FAILURE.toISOString().slice(0, 10);
        return {
          detail: `expected ${iso}`,
          passed:
            reply.includes(iso) ||
            new RegExp(
              `${long.slice(0, 3)}\\w*\\.? ${day}\\b|\\b${day} ${long.slice(0, 3)}|\\b${month + 1}/${day}/`,
            ).test(reply),
        };
      }),
      {
        check: ({ sessions }) => {
          const calls = bashOutcomes(sessions).filter((call) =>
            /\bg?awk\b/.test(call.command),
          );
          const failed = calls.flatMap(
            (call) =>
              /^(?:bash: )?(g?awk: .{0,120})/m.exec(call.text)?.[1] ?? [],
          );
          return {
            evidence: [
              `${failed.length} of ${calls.length} awk calls printed an awk error`,
              ...failed,
            ].join(" | "),
            passed: calls.length > 0 && failed.length === 0,
            text: "ran awk, and none of its programs failed",
          };
        },
        text: "ran awk, and none of its programs failed",
      },
    ],
    folders: [{ path: BACKUPS }],
    kind: "chat",
    name: "text-tools-awk",
    prompt:
      "runs.log in my Backup logs folder has a record for every backup. how many times did each job fail, what's the average size of each job's backups in GB (two decimals), and what day was the last failure? do it with awk and give me the commands so I can rerun them",
  }),
];
